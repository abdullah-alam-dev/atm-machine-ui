/**
 * ATM user interface: a small screen state machine that renders into the
 * fixed screen layout (header + 4 soft-key rows) and drives the physical
 * devices (card reader, cash dispenser, receipt printer).
 *
 * All money rules live in `Atm`; this module only orchestrates and renders.
 */

import { ATM_RULES, DEMO_PAYEES, type Atm, type Payee } from './atm.js';
import { byId, h, wait } from './dom.js';
import { breakIntoNotes, describeNotes, formatClock, formatMoney, formatShortDate, type NoteBundle } from './money.js';
import { buildReceipt, type Receipt, type ReceiptRequest } from './receipt.js';
import type { SoundBoard } from './sound.js';

// ------------------------------------------------------------------ types

type Slot = 'L1' | 'L2' | 'L3' | 'L4' | 'R1' | 'R2' | 'R3' | 'R4';
const SLOTS: readonly Slot[] = ['L1', 'L2', 'L3', 'L4', 'R1', 'R2', 'R3', 'R4'];

type Key = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'enter' | 'clear' | 'cancel' | 'backspace';
const isDigit = (k: string): k is Exclude<Key, 'enter' | 'clear' | 'cancel' | 'backspace'> => /^[0-9]$/.test(k);

interface SoftOption {
  readonly slot: Slot;
  readonly label: string;
  readonly hint?: string;
  readonly tone?: 'primary' | 'danger';
  readonly disabled?: boolean;
  readonly action: () => void;
}

interface ScreenView {
  readonly title: string;
  readonly subtitle?: string;
  readonly body?: HTMLElement;
  /** CSS grid-row for the body. Row 1 is the header; rows 2-5 align with soft keys 1-4. */
  readonly bodyRows?: string;
  readonly options?: readonly SoftOption[];
  readonly entry?: 'pin' | 'amount';
  readonly onEnter?: () => void;
  readonly onCancel?: () => void;
  readonly tone?: 'success' | 'error';
}

type ScreenId =
  | 'welcome'
  | 'reading'
  | 'pin'
  | 'locked'
  | 'menu'
  | 'fastcash'
  | 'amount'
  | 'payee'
  | 'transfer-confirm'
  | 'processing'
  | 'result'
  | 'balance'
  | 'statement'
  | 'pin-new'
  | 'pin-confirm'
  | 'timeout'
  | 'eject'
  | 'goodbye';

/** Screens on which the inactivity timer runs. */
const IDLE_SCREENS: ReadonlySet<ScreenId> = new Set<ScreenId>([
  'pin',
  'menu',
  'fastcash',
  'amount',
  'payee',
  'transfer-confirm',
  'result',
  'balance',
  'statement',
  'pin-new',
  'pin-confirm',
]);

type Flow = 'withdraw' | 'deposit' | 'transfer';
type CardState = 'idle' | 'inserted' | 'ejected';
type ReceiptStatus = 'none' | 'printing' | 'ready';
type EjectReason = 'finish' | 'cancel' | 'timeout';

interface ResultInfo {
  readonly title: string;
  readonly subtitle: string;
  readonly rows: ReadonlyArray<readonly [string, string]>;
  readonly receipt?: ReceiptRequest;
  readonly hint?: string;
}

export interface UiOptions {
  /** Inactivity before the "Do you need more time?" prompt. */
  readonly idleMs?: number;
  /** Countdown length of that prompt. */
  readonly promptMs?: number;
  /** Shortens every delay (used by the screenshot demo mode). */
  readonly fast?: boolean;
  readonly onReset?: () => void;
}

const MAX_AMOUNT_DIGITS = 6;

// ------------------------------------------------------------------ UI

export class AtmUi {
  private readonly el = {
    screen: byId('atm-screen', HTMLDivElement),
    title: byId('screen-title', HTMLHeadingElement),
    subtitle: byId('screen-subtitle', HTMLParagraphElement),
    clock: byId('screen-clock', HTMLTimeElement),
    body: byId('screen-body', HTMLDivElement),
    options: byId('screen-options', HTMLDivElement),
    card: byId('bank-card', HTMLButtonElement),
    cash: byId('cash-stack', HTMLButtonElement),
    paper: byId('receipt-paper', HTMLButtonElement),
    dialog: byId('receipt-dialog', HTMLDialogElement),
    receiptText: byId('receipt-text', HTMLPreElement),
    receiptDownload: byId('receipt-download', HTMLButtonElement),
    receiptClose: byId('receipt-close', HTMLButtonElement),
    live: byId('sr-live', HTMLDivElement),
    alert: byId('sr-alert', HTMLDivElement),
  };
  private readonly softkeys = new Map<Slot, HTMLButtonElement>();
  private readonly keys = new Map<string, HTMLButtonElement>();

  private screen: ScreenId = 'welcome';
  private view: ScreenView | null = null;
  private entry = '';
  private message: { text: string; tone: 'error' | 'info' } | null = null;

  private flow: Flow | null = null;
  private payee: Payee | null = null;
  private pendingAmount = 0;
  private newPin = '';
  private result: ResultInfo | null = null;
  private processingText = '';
  private ejectReason: EjectReason = 'finish';
  private receiptStatus: ReceiptStatus = 'none';
  private printedReceipt: Receipt | null = null;

  private cardState: CardState = 'idle';
  /** Incremented whenever a session ends so pending async flows can bail out. */
  private session = 0;
  private busy = false;
  private lastActivity = Date.now();
  private timeoutReturn: { screen: ScreenId; entry: string } | null = null;
  private timeoutDeadline = 0;

  private readonly idleMs: number;
  private readonly promptMs: number;
  private readonly fast: boolean;
  private readonly onReset: (() => void) | undefined;

  constructor(
    private readonly atm: Atm,
    private readonly sound: SoundBoard,
    options: UiOptions = {},
  ) {
    this.idleMs = options.idleMs ?? 30_000;
    this.promptMs = options.promptMs ?? 15_000;
    this.fast = options.fast ?? false;
    this.onReset = options.onReset;
  }

  // ================================================================ setup

  start(): void {
    document.querySelectorAll<HTMLButtonElement>('.softkey').forEach((btn) => {
      const slot = btn.dataset.slot as Slot;
      this.softkeys.set(slot, btn);
      btn.addEventListener('click', () => this.activateSlot(slot));
    });

    document.querySelectorAll<HTMLButtonElement>('.key[data-key]').forEach((btn) => {
      const key = btn.dataset.key as Key;
      this.keys.set(key, btn);
      btn.addEventListener('click', () => this.press(key));
    });

    // Mouse clicks on hardware buttons should not steal focus (so a physical
    // Enter press is never swallowed by a focused digit key).
    document.querySelectorAll<HTMLElement>('.key, .softkey').forEach((btn) =>
      btn.addEventListener('mousedown', (e) => e.preventDefault()),
    );

    document.addEventListener('keydown', (e) => this.onKeyDown(e));
    for (const type of ['pointerdown', 'keydown'] as const) {
      document.addEventListener(type, () => (this.lastActivity = Date.now()), { passive: true });
    }

    this.el.card.addEventListener('click', () => {
      if (this.cardState === 'idle') void this.insertCard();
      else if (this.cardState === 'ejected') void this.takeCard();
    });
    this.el.cash.addEventListener('click', () => this.takeCash());
    this.el.paper.addEventListener('click', () => this.openReceipt());
    this.el.receiptClose.addEventListener('click', () => this.el.dialog.close());
    this.el.receiptDownload.addEventListener('click', () => this.downloadReceipt());
    this.el.dialog.addEventListener('close', () => this.takeReceipt());
    this.el.dialog.addEventListener('click', (e) => {
      if (e.target === this.el.dialog) this.el.dialog.close(); // backdrop click
    });

    this.setCard('idle');
    this.go('welcome');
    this.tick();
    window.setInterval(() => this.tick(), 500);
  }

  // ================================================================ input

  private onKeyDown(e: KeyboardEvent): void {
    if (this.el.dialog.open || e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;

    let key: Key | null = null;
    if (isDigit(e.key)) key = e.key;
    else if (e.key === 'Enter') {
      // Let a focused button handle its own activation.
      if (target instanceof HTMLButtonElement) return;
      key = 'enter';
    } else if (e.key === 'Backspace') key = 'backspace';
    else if (e.key === 'Delete') key = 'clear';
    else if (e.key === 'Escape') key = 'cancel';

    if (!key) return;
    e.preventDefault();
    this.flashKey(key === 'backspace' ? 'clear' : key);
    this.press(key);
  }

  private flashKey(key: Key): void {
    const btn = this.keys.get(key);
    if (!btn) return;
    btn.classList.add('is-pressed');
    window.setTimeout(() => btn.classList.remove('is-pressed'), 140);
  }

  private press(key: Key): void {
    this.lastActivity = Date.now();
    const view = this.view;
    if (!view || this.busy) return;
    this.sound.play('key');

    if (isDigit(key)) {
      if (!view.entry) return;
      const max = view.entry === 'pin' ? ATM_RULES.pinLength : MAX_AMOUNT_DIGITS;
      if (this.entry.length >= max) return;
      if (view.entry === 'amount' && this.entry === '' && key === '0') return;
      this.entry += key;
      this.refreshEntry();
      return;
    }

    switch (key) {
      case 'backspace':
        if (view.entry && this.entry) {
          this.entry = this.entry.slice(0, -1);
          this.refreshEntry();
        }
        return;
      case 'clear':
        if (view.entry) {
          this.entry = '';
          this.refreshEntry();
        }
        return;
      case 'enter':
        view.onEnter?.();
        return;
      case 'cancel':
        view.onCancel?.();
        return;
    }
  }

  private activateSlot(slot: Slot): void {
    const option = this.view?.options?.find((o) => o.slot === slot);
    if (!option || option.disabled || this.busy) return;
    this.sound.play('key');
    option.action();
  }

  // ================================================================ rendering

  private go(screen: ScreenId, opts: { message?: string; tone?: 'error' | 'info'; keepEntry?: boolean } = {}): void {
    if (screen !== this.screen) this.receiptStatus = 'none';
    this.screen = screen;
    if (!opts.keepEntry) this.entry = '';
    this.message = opts.message ? { text: opts.message, tone: opts.tone ?? 'info' } : null;
    this.lastActivity = Date.now();
    this.render();
  }

  private render(): void {
    const focusWasInScreen = this.el.screen.contains(document.activeElement);
    const view = this.buildView(this.screen);
    this.view = view;

    this.el.screen.dataset.screen = this.screen;
    this.el.screen.dataset.tone = view.tone ?? '';
    this.el.title.textContent = view.title;

    const sub = this.message?.text ?? view.subtitle ?? '';
    this.el.subtitle.textContent = sub;
    this.el.subtitle.dataset.tone = this.message?.tone ?? '';

    // Body
    this.el.body.replaceChildren();
    if (view.body) {
      this.el.body.append(view.body);
      this.el.body.style.gridRow = view.bodyRows ?? '2 / 6';
      this.el.body.hidden = false;
    } else {
      this.el.body.hidden = true;
    }

    // On-screen options + matching physical soft keys
    this.el.options.replaceChildren();
    for (const slot of SLOTS) {
      const option = view.options?.find((o) => o.slot === slot);
      const key = this.softkeys.get(slot);
      if (key) {
        key.disabled = !option || !!option.disabled;
        key.dataset.tone = option?.tone ?? '';
      }
      if (!option) continue;
      const side = slot.startsWith('L') ? 'left' : 'right';
      const btn = h(
        'button',
        {
          class: `soft-option soft-option--${side}${option.tone ? ` soft-option--${option.tone}` : ''}`,
          attrs: { type: 'button', 'data-slot': slot },
        },
        h('span', { class: 'soft-option-label', text: option.label }),
        option.hint ? h('span', { class: 'soft-option-hint', text: option.hint }) : null,
      );
      btn.style.gridRow = String(Number(slot[1]) + 1);
      btn.style.gridColumn = side === 'left' ? '1' : '2';
      btn.disabled = !!option.disabled;
      btn.addEventListener('click', () => this.activateSlot(slot));
      this.el.options.append(btn);
    }

    this.refreshEntry();
    this.announce(`${view.title}. ${sub}`);

    // Keep keyboard users inside the screen without pre-selecting an option:
    // focusing the container means a physical Enter still means "keypad Enter".
    if (focusWasInScreen) {
      this.el.screen.focus({ preventScroll: true });
    }
  }

  private refreshEntry(): void {
    const target = this.el.body.querySelector<HTMLElement>('[data-entry]');
    if (!target) return;
    if (target.dataset.entry === 'pin') {
      target.querySelectorAll('.pin-dot').forEach((dot, i) => dot.classList.toggle('is-filled', i < this.entry.length));
      target.setAttribute('aria-label', `${this.entry.length} of ${ATM_RULES.pinLength} digits entered`);
    } else {
      const amount = Number(this.entry || '0');
      target.textContent = formatMoney(amount);
      target.classList.toggle('is-empty', this.entry === '');
    }
  }

  private announce(text: string, assertive = false): void {
    const region = assertive ? this.el.alert : this.el.live;
    region.textContent = '';
    // A fresh text node after a frame makes screen readers re-announce identical text.
    window.requestAnimationFrame(() => (region.textContent = text));
  }

  private showError(message: string, screen: ScreenId): void {
    this.go(screen, { message, tone: 'error' });
    this.sound.play('error');
    this.announce(message, true);
    this.el.screen.classList.remove('is-shaking');
    void this.el.screen.offsetWidth; // restart the animation
    this.el.screen.classList.add('is-shaking');
  }

  // ================================================================ screens

  private buildView(screen: ScreenId): ScreenView {
    const atm = this.atm;
    const back = (slot: Slot = 'L4', label = 'Back'): SoftOption => ({ slot, label, action: () => this.go('menu') });

    switch (screen) {
      case 'welcome':
        return {
          title: 'Welcome to G-Bank',
          subtitle: 'Please insert your card to begin',
          body: h(
            'div',
            { class: 'welcome' },
            h('div', { class: 'welcome-card', attrs: { 'aria-hidden': 'true' } }, h('span', { class: 'welcome-chip' })),
            h('p', { class: 'welcome-hint', text: 'Tap the card below or press Enter' }),
          ),
          bodyRows: '2 / 5',
          options: [{ slot: 'R4', label: 'Insert card', tone: 'primary', action: () => void this.insertCard() }],
          onEnter: () => void this.insertCard(),
        };

      case 'reading':
        return { title: 'Reading card…', subtitle: 'Please wait', body: this.spinner('Verifying chip') };

      case 'pin':
        return {
          title: 'Enter your PIN',
          subtitle: 'Shield the keypad as you type',
          body: this.pinBody(atm.attemptsLeft < ATM_RULES.maxPinAttempts ? `${atm.attemptsLeft} attempt${atm.attemptsLeft === 1 ? '' : 's'} remaining` : 'Demo PIN: 1234'),
          bodyRows: '2 / 4',
          entry: 'pin',
          options: [
            { slot: 'L4', label: 'Cancel', tone: 'danger', action: () => void this.eject('cancel') },
            { slot: 'R3', label: 'Clear', action: () => this.press('clear') },
            { slot: 'R4', label: 'Enter', tone: 'primary', action: () => void this.submitPin() },
          ],
          onEnter: () => void this.submitPin(),
          onCancel: () => void this.eject('cancel'),
        };

      case 'locked':
        return {
          title: 'Card retained',
          subtitle: 'Too many incorrect PIN attempts',
          tone: 'error',
          body: h(
            'div',
            { class: 'notice' },
            h('div', { class: 'notice-icon notice-icon--lock', attrs: { 'aria-hidden': 'true' } }),
            h('p', {
              text: `For your security this card has been blocked after ${ATM_RULES.maxPinAttempts} wrong PINs. Please contact your branch — or reset the demo.`,
            }),
          ),
          bodyRows: '2 / 5',
          options: [{ slot: 'R4', label: 'Reset demo', hint: 'Unblock & return card', tone: 'primary', action: () => this.resetDemo() }],
          onEnter: () => this.resetDemo(),
        };

      case 'menu':
        return {
          title: `Hello, ${atm.snapshot.holder.split(' ')[0] ?? 'there'}`,
          subtitle: 'Please select a transaction',
          options: [
            { slot: 'L1', label: 'Withdraw cash', action: () => this.startFlow('withdraw') },
            { slot: 'L2', label: 'Deposit cash', action: () => this.startFlow('deposit') },
            { slot: 'L3', label: 'Funds transfer', action: () => this.startFlow('transfer') },
            { slot: 'L4', label: 'Eject card', tone: 'danger', action: () => void this.eject('finish') },
            { slot: 'R1', label: 'Balance inquiry', action: () => void this.showBalance() },
            { slot: 'R2', label: 'Mini statement', action: () => this.go('statement') },
            { slot: 'R3', label: 'Change PIN', action: () => this.go('pin-new') },
            {
              slot: 'R4',
              label: `Fast cash ${formatMoney(5000)}`,
              tone: 'primary',
              action: () => void this.withdraw(5000, 'menu'),
            },
          ],
          onCancel: () => void this.eject('finish'),
        };

      case 'fastcash': {
        const presets = ATM_RULES.fastCash;
        const slots: Slot[] = ['L1', 'L2', 'L3', 'R1', 'R2', 'R3'];
        return {
          title: 'Withdraw cash',
          subtitle: `Available today: ${formatMoney(Math.min(atm.remainingDailyLimit, atm.balance))}`,
          options: [
            ...presets.slice(0, slots.length).map(
              (amount, i): SoftOption => ({
                slot: slots[i] ?? 'L1',
                label: formatMoney(amount),
                action: () => void this.withdraw(amount, 'fastcash'),
              }),
            ),
            back(),
            { slot: 'R4', label: 'Other amount', tone: 'primary', action: () => this.go('amount') },
          ],
          onCancel: () => this.go('menu'),
        };
      }

      case 'amount': {
        const flow = this.flow ?? 'withdraw';
        const titles: Record<Flow, string> = {
          withdraw: 'Enter amount',
          deposit: 'Deposit cash',
          transfer: `Transfer to ${this.payee?.name ?? ''}`,
        };
        const hints: Record<Flow, string> = {
          withdraw: `Multiples of ${formatMoney(ATM_RULES.noteMultiple)} · max ${formatMoney(ATM_RULES.maxPerWithdrawal)}`,
          deposit: `Notes of ${formatMoney(500)}, ${formatMoney(1000)} & ${formatMoney(5000)} · max ${formatMoney(ATM_RULES.maxDeposit)}`,
          transfer: `${formatMoney(ATM_RULES.minTransfer)} – ${formatMoney(ATM_RULES.maxTransfer)} · ${this.payee?.accountNumber ?? ''}`,
        };
        return {
          title: titles[flow],
          subtitle: hints[flow],
          body: h(
            'div',
            { class: 'amount-entry' },
            h('span', { class: 'amount-label', text: 'Amount' }),
            h('output', { class: 'amount-value', attrs: { 'data-entry': 'amount', 'aria-live': 'polite' } }),
            h('span', {
              class: 'amount-meta',
              text: flow === 'withdraw' ? `Remaining daily limit ${formatMoney(atm.remainingDailyLimit)}` : `Balance ${formatMoney(atm.balance)}`,
            }),
          ),
          bodyRows: '2 / 4',
          entry: 'amount',
          options: [
            {
              slot: 'L4',
              label: 'Back',
              action: () => this.backFromAmount(),
            },
            { slot: 'R3', label: 'Clear', action: () => this.press('clear') },
            { slot: 'R4', label: 'Continue', tone: 'primary', action: () => this.submitAmount() },
          ],
          onEnter: () => this.submitAmount(),
          onCancel: () => this.backFromAmount(),
        };
      }

      case 'payee': {
        const slots: Slot[] = ['L1', 'L2', 'R1', 'R2'];
        return {
          title: 'Funds transfer',
          subtitle: 'Select a saved beneficiary',
          options: [
            ...DEMO_PAYEES.slice(0, slots.length).map(
              (payee, i): SoftOption => ({
                slot: slots[i] ?? 'L1',
                label: payee.name,
                hint: payee.accountNumber,
                action: () => {
                  this.payee = payee;
                  this.go('amount');
                },
              }),
            ),
            back(),
          ],
          onCancel: () => this.go('menu'),
        };
      }

      case 'transfer-confirm': {
        const payee = this.payee;
        return {
          title: 'Confirm transfer',
          subtitle: 'Please review the details',
          body: this.summary([
            ['To', payee?.name ?? '—'],
            ['Account', payee?.accountNumber ?? '—'],
            ['Amount', formatMoney(this.pendingAmount)],
            ['Fee', formatMoney(0)],
          ]),
          bodyRows: '2 / 5',
          options: [
            { slot: 'L4', label: 'Cancel', tone: 'danger', action: () => this.go('menu') },
            { slot: 'R4', label: 'Confirm', tone: 'primary', action: () => void this.transfer() },
          ],
          onEnter: () => void this.transfer(),
          onCancel: () => this.go('menu'),
        };
      }

      case 'processing':
        return { title: 'Processing', subtitle: 'Please wait…', body: this.spinner(this.processingText) };

      case 'result': {
        const r = this.result;
        return {
          title: r?.title ?? 'Done',
          subtitle: r?.subtitle ?? '',
          tone: 'success',
          body: h(
            'div',
            { class: 'result' },
            this.summary(r?.rows ?? []),
            r?.hint ? h('p', { class: 'result-hint', text: r.hint }) : null,
          ),
          bodyRows: '2 / 4',
          options: [
            { slot: 'L4', label: 'Finish', hint: 'Eject card', tone: 'danger', action: () => void this.eject('finish') },
            { slot: 'R3', label: 'Another transaction', action: () => this.go('menu') },
            ...(r?.receipt ? [this.receiptOption(r.receipt)] : []),
          ],
          onEnter: () => this.go('menu'),
          onCancel: () => void this.eject('finish'),
        };
      }

      case 'balance':
        return {
          title: 'Balance inquiry',
          subtitle: atm.snapshot.accountNumber,
          body: h(
            'div',
            { class: 'balance' },
            h('span', { class: 'balance-label', text: 'Available balance' }),
            h('strong', { class: 'balance-value', text: formatMoney(atm.balance) }),
            h('span', { class: 'balance-meta', text: `Cash available today ${formatMoney(Math.min(atm.remainingDailyLimit, atm.balance))}` }),
          ),
          bodyRows: '2 / 5',
          options: [back(), this.receiptOption({ kind: 'balance' })],
          onEnter: () => this.go('menu'),
          onCancel: () => this.go('menu'),
        };

      case 'statement': {
        const txs = atm.miniStatement(6);
        const list =
          txs.length === 0
            ? h('p', { class: 'statement-empty', text: 'No transactions yet. Try a withdrawal or deposit.' })
            : h(
                'ol',
                { class: 'statement', attrs: { 'aria-label': 'Recent transactions, newest first' } },
                ...txs.map((tx) => {
                  const credit = tx.type === 'DEPOSIT';
                  return h(
                    'li',
                    { class: 'statement-row' },
                    h('span', { class: 'statement-date', text: formatShortDate(new Date(tx.timestamp)) }),
                    h('span', { class: 'statement-desc', text: tx.description }),
                    h('span', {
                      class: `statement-amount ${credit ? 'is-credit' : 'is-debit'}`,
                      text: `${credit ? '+' : '−'}${formatMoney(tx.amount)}`,
                    }),
                  );
                }),
              );
        return {
          title: 'Mini statement',
          subtitle: `Balance ${formatMoney(atm.balance)} · last ${Math.max(txs.length, 0)} transaction${txs.length === 1 ? '' : 's'}`,
          body: list,
          bodyRows: '2 / 5',
          options: [back(), this.receiptOption({ kind: 'statement', transactions: txs })],
          onEnter: () => this.go('menu'),
          onCancel: () => this.go('menu'),
        };
      }

      case 'pin-new':
      case 'pin-confirm': {
        const confirming = screen === 'pin-confirm';
        return {
          title: confirming ? 'Re-enter new PIN' : 'Choose a new PIN',
          subtitle: confirming ? 'Type the same 4 digits again' : 'Avoid birthdays and sequences like 1234',
          body: this.pinBody(confirming ? 'Confirm' : 'New PIN'),
          bodyRows: '2 / 4',
          entry: 'pin',
          options: [
            { slot: 'L4', label: 'Cancel', tone: 'danger', action: () => this.go('menu') },
            { slot: 'R3', label: 'Clear', action: () => this.press('clear') },
            { slot: 'R4', label: 'Enter', tone: 'primary', action: () => this.submitNewPin() },
          ],
          onEnter: () => this.submitNewPin(),
          onCancel: () => this.go('menu'),
        };
      }

      case 'timeout':
        return {
          title: 'Do you need more time?',
          subtitle: 'Your card will be returned automatically',
          body: h(
            'div',
            { class: 'countdown' },
            h('span', { class: 'countdown-value', attrs: { 'data-countdown': '' }, text: String(Math.ceil(this.promptMs / 1000)) }),
            h('span', { class: 'countdown-label', text: 'seconds' }),
          ),
          bodyRows: '2 / 5',
          options: [
            { slot: 'L4', label: 'No, eject card', tone: 'danger', action: () => void this.eject('timeout') },
            { slot: 'R4', label: 'Yes, continue', tone: 'primary', action: () => this.resumeFromTimeout() },
          ],
          onEnter: () => this.resumeFromTimeout(),
          onCancel: () => void this.eject('timeout'),
        };

      case 'eject': {
        const extras = [
          this.el.cash.dataset.state === 'ready' ? 'cash' : null,
          this.receiptStatus !== 'none' || this.el.paper.dataset.state === 'ready' ? 'receipt' : null,
        ].filter(Boolean);
        const reasonText: Record<EjectReason, string> = {
          finish: 'Thank you for banking with G-Bank',
          cancel: 'Transaction cancelled',
          timeout: 'Your session timed out for security',
        };
        return {
          title: 'Please take your card',
          subtitle: reasonText[this.ejectReason],
          body: h(
            'div',
            { class: 'notice' },
            h('div', { class: 'notice-icon notice-icon--card', attrs: { 'aria-hidden': 'true' } }),
            h('p', {
              text: extras.length ? `Don't forget your ${extras.join(' and ')}.` : 'Tap the card or press Enter.',
            }),
          ),
          bodyRows: '2 / 6',
          onEnter: () => void this.takeCard(),
        };
      }

      case 'goodbye':
        return {
          title: 'Thank you!',
          subtitle: 'Have a great day',
          tone: 'success',
          body: h(
            'div',
            { class: 'notice' },
            h('div', { class: 'notice-icon notice-icon--check', attrs: { 'aria-hidden': 'true' } }),
            h('p', { text: 'Your session has ended securely.' }),
          ),
          bodyRows: '2 / 6',
        };
    }
  }

  private spinner(text: string): HTMLElement {
    return h(
      'div',
      { class: 'processing' },
      h('span', { class: 'spinner', attrs: { 'aria-hidden': 'true' } }),
      h('p', { class: 'processing-text', text }),
    );
  }

  private pinBody(caption: string): HTMLElement {
    const dots = Array.from({ length: ATM_RULES.pinLength }, () => h('span', { class: 'pin-dot' }));
    return h(
      'div',
      { class: 'pin-entry' },
      h('div', { class: 'pin-dots', attrs: { 'data-entry': 'pin', role: 'img' } }, ...dots),
      h('p', { class: 'pin-caption', text: caption }),
    );
  }

  private summary(rows: ReadonlyArray<readonly [string, string]>): HTMLElement {
    return h(
      'dl',
      { class: 'summary' },
      ...rows.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })]),
    );
  }

  private receiptOption(request: ReceiptRequest): SoftOption {
    const status = this.receiptStatus;
    if (status === 'printing') return { slot: 'R4', label: 'Printing…', disabled: true, action: () => undefined };
    if (status === 'ready') return { slot: 'R4', label: 'View receipt', tone: 'primary', action: () => this.openReceipt() };
    return { slot: 'R4', label: 'Print receipt', tone: 'primary', action: () => void this.printReceipt(request) };
  }

  // ================================================================ flows

  private delay(ms: number): Promise<void> {
    return wait(this.fast ? Math.min(ms, 80) : ms);
  }

  /** Runs `fn` after `ms` only if the session that started it is still active. */
  private async step(ms: number): Promise<boolean> {
    const session = this.session;
    this.busy = true;
    await this.delay(ms);
    this.busy = false;
    return session === this.session;
  }

  private processing(text: string): void {
    this.processingText = text;
    this.go('processing');
  }

  private async insertCard(): Promise<void> {
    if (this.cardState !== 'idle' || this.screen !== 'welcome') return;
    this.setCard('inserted');
    this.sound.play('motor');
    this.go('reading');
    if (!(await this.step(1300))) return;
    this.flow = null;
    this.payee = null;
    if (this.atm.isLocked) {
      this.sound.play('error');
      this.go('locked');
    } else {
      this.sound.play('notice');
      this.go('pin');
    }
  }

  private async submitPin(): Promise<void> {
    if (this.entry.length !== ATM_RULES.pinLength) {
      this.showError(`Please enter all ${ATM_RULES.pinLength} digits`, 'pin');
      return;
    }
    const pin = this.entry;
    this.processing('Verifying PIN');
    if (!(await this.step(700))) return;

    const check = this.atm.verifyPin(pin);
    if (check.ok) {
      this.sound.play('success');
      this.go('menu');
    } else if (check.reason === 'LOCKED') {
      this.showError('Card blocked after too many attempts', 'locked');
    } else if (check.reason === 'WRONG_PIN') {
      this.showError(`Incorrect PIN — ${check.attemptsLeft} attempt${check.attemptsLeft === 1 ? '' : 's'} left`, 'pin');
    } else {
      this.showError('Invalid PIN format', 'pin');
    }
  }

  private startFlow(flow: Flow): void {
    this.flow = flow;
    this.payee = null;
    this.go(flow === 'withdraw' ? 'fastcash' : flow === 'deposit' ? 'amount' : 'payee');
  }

  private backFromAmount(): void {
    if (this.flow === 'withdraw') this.go('fastcash');
    else if (this.flow === 'transfer') this.go('payee');
    else this.go('menu');
  }

  private submitAmount(): void {
    const amount = Number(this.entry || '0');
    switch (this.flow ?? 'withdraw') {
      case 'withdraw':
        void this.withdraw(amount, 'amount');
        return;
      case 'deposit':
        void this.deposit(amount);
        return;
      case 'transfer': {
        const error = this.atm.validateTransfer(this.payee?.accountNumber ?? '', amount);
        if (error) {
          this.showError(error.message, 'amount');
          return;
        }
        this.pendingAmount = amount;
        this.go('transfer-confirm');
        return;
      }
    }
  }

  private async withdraw(amount: number, from: ScreenId): Promise<void> {
    this.flow = 'withdraw';
    const error = this.atm.validateWithdrawal(amount);
    if (error) {
      this.showError(error.message, from);
      return;
    }
    this.collectCash(); // clear any forgotten notes first
    this.processing('Counting your notes');
    this.sound.play('motor');
    if (!(await this.step(1500))) return;

    const res = this.atm.withdraw(amount);
    if (!res.ok) {
      this.showError(res.error.message, from);
      return;
    }
    const { transaction, notes } = res.value;
    this.dispenseCash(notes);
    this.sound.play('success');
    this.result = {
      title: 'Please take your cash',
      subtitle: `${formatMoney(amount)} dispensed · tap the notes to collect`,
      rows: [
        ['Notes', describeNotes(notes)],
        ['Balance', formatMoney(transaction.balanceAfter)],
        ['Trace no.', transaction.id],
      ],
      receipt: { kind: 'transaction', transaction },
    };
    this.go('result');
  }

  private async deposit(amount: number): Promise<void> {
    const error = this.atm.validateDeposit(amount);
    if (error) {
      this.showError(error.message, 'amount');
      return;
    }
    this.collectCash();
    this.processing('Place your notes in the cash slot');
    if (!(await this.step(250))) return;
    this.presentDeposit(amount);
    if (!(await this.step(1100))) return;
    this.el.cash.dataset.state = 'accepting';
    this.sound.play('motor');
    this.processing('Counting notes');
    if (!(await this.step(1200))) return;
    this.el.cash.dataset.state = 'empty';
    this.el.cash.replaceChildren();

    const res = this.atm.deposit(amount);
    if (!res.ok) {
      this.showError(res.error.message, 'amount');
      return;
    }
    this.sound.play('success');
    this.result = {
      title: 'Deposit successful',
      subtitle: `${formatMoney(amount)} credited to your account`,
      rows: [
        ['Amount', formatMoney(amount)],
        ['Balance', formatMoney(res.value.balanceAfter)],
        ['Trace no.', res.value.id],
      ],
      receipt: { kind: 'transaction', transaction: res.value },
    };
    this.go('result');
  }

  private async transfer(): Promise<void> {
    const payee = this.payee;
    if (!payee) {
      this.go('payee');
      return;
    }
    this.processing('Transferring funds');
    if (!(await this.step(1400))) return;
    const res = this.atm.transfer(payee.accountNumber, this.pendingAmount);
    if (!res.ok) {
      this.showError(res.error.message, 'amount');
      return;
    }
    this.sound.play('success');
    this.result = {
      title: 'Transfer complete',
      subtitle: `${formatMoney(res.value.amount)} sent to ${payee.name}`,
      rows: [
        ['To', `${payee.name} · ${payee.accountNumber}`],
        ['Balance', formatMoney(res.value.balanceAfter)],
        ['Trace no.', res.value.id],
      ],
      receipt: { kind: 'transaction', transaction: res.value, payee },
    };
    this.go('result');
  }

  private async showBalance(): Promise<void> {
    this.processing('Retrieving balance');
    if (!(await this.step(700))) return;
    this.go('balance');
  }

  private submitNewPin(): void {
    if (this.screen === 'pin-new') {
      const error = this.atm.validateNewPin(this.entry);
      if (error) {
        this.showError(error.message, 'pin-new');
        return;
      }
      this.newPin = this.entry;
      this.go('pin-confirm');
      return;
    }
    const res = this.atm.changePin(this.newPin, this.entry);
    this.newPin = '';
    if (!res.ok) {
      this.showError(res.error.message, 'pin-new');
      return;
    }
    this.sound.play('success');
    this.result = {
      title: 'PIN changed',
      subtitle: 'Use your new PIN next time',
      rows: [['Status', 'Updated successfully']],
      hint: 'Forgot it? “Reset demo data” restores PIN 1234.',
    };
    this.go('result');
  }

  // ================================================================ session / timeout

  private tick(): void {
    const now = new Date();
    this.el.clock.textContent = formatClock(now);
    this.el.clock.dateTime = now.toISOString();

    if (this.screen === 'timeout') {
      const remaining = Math.max(0, Math.ceil((this.timeoutDeadline - now.getTime()) / 1000));
      const counter = this.el.body.querySelector<HTMLElement>('[data-countdown]');
      if (counter) counter.textContent = String(remaining);
      this.el.body.style.setProperty('--progress', String(remaining / (this.promptMs / 1000)));
      if (remaining <= 0) void this.eject('timeout');
      return;
    }

    if (
      this.cardState === 'inserted' &&
      !this.busy &&
      !this.el.dialog.open &&
      IDLE_SCREENS.has(this.screen) &&
      now.getTime() - this.lastActivity > this.idleMs
    ) {
      this.timeoutReturn = { screen: this.screen, entry: this.entry };
      this.timeoutDeadline = now.getTime() + this.promptMs;
      this.sound.play('notice');
      this.go('timeout');
      this.announce('Do you need more time? Press Enter to continue.', true);
    }
  }

  private resumeFromTimeout(): void {
    const back = this.timeoutReturn ?? { screen: 'menu' as ScreenId, entry: '' };
    this.timeoutReturn = null;
    this.entry = back.entry;
    this.go(back.screen, { keepEntry: true });
  }

  private async eject(reason: EjectReason): Promise<void> {
    if (this.cardState !== 'inserted') return;
    this.session++;
    this.busy = false;
    this.flow = null;
    this.payee = null;
    this.newPin = '';
    this.timeoutReturn = null;
    this.ejectReason = reason;
    this.sound.play('motor');
    this.setCard('ejected');
    this.go('eject');
    if (reason === 'timeout') this.announce('Session timed out. Please take your card.', true);
  }

  private async takeCard(): Promise<void> {
    if (this.cardState !== 'ejected') return;
    this.setCard('idle');
    this.sound.play('success');
    this.go('goodbye');
    const session = ++this.session;
    await this.delay(2200);
    if (session === this.session && this.screen === 'goodbye') this.go('welcome');
  }

  resetDemo(): void {
    this.session++;
    this.busy = false;
    this.atm.reset();
    this.onReset?.();
    this.collectCash();
    this.takeReceipt();
    if (this.el.dialog.open) this.el.dialog.close();
    this.flow = null;
    this.payee = null;
    this.result = null;
    this.setCard('idle');
    this.go('welcome', { message: 'Demo data reset — PIN is 1234 again' });
  }

  // ================================================================ devices

  private setCard(state: CardState): void {
    this.cardState = state;
    this.el.card.dataset.state = state;
    const reader = this.el.card.closest<HTMLElement>('.card-reader');
    if (reader) reader.dataset.state = state;
    this.el.card.disabled = state === 'inserted';
    this.el.card.setAttribute('aria-label', state === 'ejected' ? 'Take your card' : 'Insert your G-Bank card');
  }

  private noteElements(notes: readonly NoteBundle[]): HTMLElement[] {
    // Smallest notes at the back, largest drawn last so it sits on top of the stack.
    const flat = notes.flatMap((b) => Array.from({ length: b.count }, () => b.denomination)).reverse();
    const shown = flat.slice(-7);
    return shown.map((denomination, i) =>
      h(
        'span',
        {
          class: `note note-${denomination}`,
          attrs: { 'aria-hidden': 'true', style: `--i:${i}; --n:${shown.length}` },
        },
        h('span', { class: 'note-value', text: (denomination >= 1000 ? `${denomination / 1000}K` : String(denomination)) }),
        h('span', { class: 'note-bank', text: 'G-BANK · DEMO' }),
      ),
    );
  }

  private dispenseCash(notes: readonly NoteBundle[]): void {
    const total = notes.reduce((s, b) => s + b.denomination * b.count, 0);
    this.el.cash.replaceChildren(...this.noteElements(notes));
    this.el.cash.dataset.state = 'ready';
    this.el.cash.disabled = false;
    this.el.cash.setAttribute('aria-label', `Take your cash: ${formatMoney(total)}`);
  }

  private presentDeposit(amount: number): void {
    const notes = breakIntoNotes(amount, ATM_RULES.noteDenominations) ?? [];
    this.el.cash.replaceChildren(...this.noteElements(notes));
    this.el.cash.dataset.state = 'deposit';
    this.el.cash.disabled = true;
  }

  private takeCash(): void {
    if (this.el.cash.dataset.state !== 'ready') return;
    this.sound.play('key');
    this.el.cash.dataset.state = 'taken';
    this.el.cash.disabled = true;
    this.announce('Cash collected');
    window.setTimeout(() => {
      if (this.el.cash.dataset.state === 'taken') this.collectCash();
    }, 450);
    if (this.result && this.screen === 'result' && this.result.subtitle.includes('tap the notes')) {
      this.result = { ...this.result, subtitle: this.result.subtitle.replace('tap the notes to collect', 'cash collected') };
      this.render();
    }
  }

  private collectCash(): void {
    this.el.cash.dataset.state = 'empty';
    this.el.cash.disabled = true;
    this.el.cash.replaceChildren();
  }

  private async printReceipt(request: ReceiptRequest): Promise<void> {
    if (this.receiptStatus !== 'none') return;
    const screen = this.screen;
    const receipt = buildReceipt(this.atm.snapshot, request, new Date());
    this.receiptStatus = 'printing';
    this.render();
    this.printedReceipt = receipt;
    this.el.paper.dataset.state = 'empty';
    void this.el.paper.offsetWidth;
    this.el.paper.dataset.state = 'printing';
    this.el.paper.disabled = true;
    this.sound.play('print');

    await this.delay(1600);
    this.el.paper.dataset.state = 'ready';
    this.el.paper.disabled = false;
    if (this.screen === screen && this.receiptStatus === 'printing') {
      this.receiptStatus = 'ready';
      this.render();
    }
    this.announce('Receipt printed. Select the receipt to view or download it.');
  }

  openReceipt(): void {
    const receipt = this.printedReceipt;
    if (!receipt || this.el.paper.dataset.state !== 'ready') return;
    this.el.receiptText.textContent = receipt.text;
    this.el.dialog.showModal();
    this.el.receiptDownload.focus();
  }

  private takeReceipt(): void {
    if (this.el.paper.dataset.state === 'empty') return;
    this.el.paper.dataset.state = 'empty';
    this.el.paper.disabled = true;
    if (this.receiptStatus === 'ready') {
      this.receiptStatus = 'none';
      if (this.screen !== 'eject') this.render();
    }
  }

  private downloadReceipt(): void {
    const receipt = this.printedReceipt;
    if (!receipt) return;
    const url = URL.createObjectURL(new Blob([receipt.text], { type: 'text/plain;charset=utf-8' }));
    const a = h('a', { attrs: { href: url, download: receipt.fileName } });
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ================================================================ demo (screenshots)

  /**
   * Scripted walkthroughs used for README screenshots: `index.html#demo=menu`.
   * Runs through the real UI paths, just faster.
   */
  async runDemo(target: string): Promise<void> {
    const typePin = (pin: string): void => [...pin].forEach((d) => this.press(d as Key));
    await this.insertCard();
    if (target === 'pin') {
      typePin('12');
      return;
    }
    typePin('1234');
    await this.submitPin();
    if (target === 'menu') return;
    if (target === 'statement') {
      await this.deposit(12_000);
      this.go('menu');
      this.startFlow('transfer');
      this.payee = DEMO_PAYEES[0] ?? null;
      this.pendingAmount = 3_500;
      await this.transfer();
      await this.withdraw(7_500, 'menu');
      this.collectCash();
      this.go('statement');
      return;
    }
    this.startFlow('withdraw');
    await this.withdraw(7_500, 'fastcash');
    await this.printReceipt(this.result?.receipt ?? { kind: 'balance' });
    if (target === 'receipt') this.openReceipt();
  }
}
