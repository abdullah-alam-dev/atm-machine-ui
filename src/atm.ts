/**
 * ATM domain logic.
 *
 * Pure TypeScript: no DOM, no storage, no timers. The clock is injected so
 * the rules (daily limit, statement dates) are deterministic and testable.
 * All operations return discriminated-union results instead of throwing.
 */

import { breakIntoNotes, dayKey, formatMoney, type NoteBundle } from './money.js';

export const ATM_RULES = {
  pinLength: 4,
  maxPinAttempts: 3,
  noteDenominations: [5000, 1000, 500] as readonly number[],
  /** Smallest note the machine handles; withdrawals and deposits must be multiples of it. */
  noteMultiple: 500,
  maxPerWithdrawal: 25_000,
  dailyWithdrawalLimit: 50_000,
  maxDeposit: 100_000,
  minTransfer: 100,
  maxTransfer: 100_000,
  historySize: 50,
  fastCash: [1000, 2000, 5000, 10_000, 20_000, 25_000] as readonly number[],
} as const;

export type TransactionType = 'WITHDRAWAL' | 'DEPOSIT' | 'TRANSFER';

export interface Transaction {
  /** Six-digit trace number printed on receipts. */
  readonly id: string;
  readonly type: TransactionType;
  readonly amount: number;
  readonly balanceAfter: number;
  /** ISO 8601 timestamp (kept as a string so state is JSON-serialisable). */
  readonly timestamp: string;
  readonly description: string;
}

export interface Payee {
  readonly accountNumber: string;
  readonly name: string;
  readonly bank: string;
}

export const DEMO_PAYEES: readonly Payee[] = [
  { accountNumber: 'GB-1023-4567', name: 'Ayesha Khan', bank: 'G-Bank' },
  { accountNumber: 'GB-2048-1199', name: 'Bilal Ahmed', bank: 'G-Bank' },
  { accountNumber: 'GB-3301-7720', name: 'Fatima Noor', bank: 'G-Bank' },
  { accountNumber: 'GB-5150-0042', name: 'Saylani Welfare (demo)', bank: 'G-Bank' },
];

export interface AccountState {
  readonly holder: string;
  readonly accountNumber: string;
  readonly cardLast4: string;
  readonly pin: string;
  readonly balance: number;
  readonly failedAttempts: number;
  readonly locked: boolean;
  /** Newest first. */
  readonly transactions: readonly Transaction[];
  readonly withdrawnToday: { readonly day: string; readonly amount: number };
  readonly traceCounter: number;
}

export const DEFAULT_PIN = '1234';

export function createDefaultAccount(): AccountState {
  return {
    holder: 'Abdullah Alam',
    accountNumber: 'GB-0427-8821',
    cardLast4: '4821',
    pin: DEFAULT_PIN,
    balance: 75_000,
    failedAttempts: 0,
    locked: false,
    transactions: [],
    withdrawnToday: { day: '', amount: 0 },
    traceCounter: 1040,
  };
}

export type AtmErrorCode =
  | 'INVALID_AMOUNT'
  | 'NOT_NOTE_MULTIPLE'
  | 'ABOVE_TRANSACTION_LIMIT'
  | 'DAILY_LIMIT_EXCEEDED'
  | 'INSUFFICIENT_FUNDS'
  | 'BELOW_MINIMUM'
  | 'UNKNOWN_PAYEE'
  | 'INVALID_PIN_FORMAT'
  | 'PIN_UNCHANGED'
  | 'PIN_TOO_WEAK'
  | 'PIN_MISMATCH'
  | 'CARD_LOCKED';

export interface AtmError {
  readonly code: AtmErrorCode;
  readonly message: string;
}

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: AtmError };

export type PinCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'WRONG_PIN'; readonly attemptsLeft: number }
  | { readonly ok: false; readonly reason: 'LOCKED' }
  | { readonly ok: false; readonly reason: 'INVALID_FORMAT' };

export interface Withdrawal {
  readonly transaction: Transaction;
  readonly notes: readonly NoteBundle[];
}

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = <T = never>(code: AtmErrorCode, message: string): Result<T> => ({
  ok: false,
  error: { code, message },
});

export const isValidPinFormat = (pin: string): boolean =>
  new RegExp(`^\\d{${ATM_RULES.pinLength}}$`).test(pin);

/** Rejects PINs such as 0000, 1111, 1234 or 9876. */
export function isWeakPin(pin: string): boolean {
  if (/^(\d)\1+$/.test(pin)) return true;
  const digits = [...pin].map(Number);
  const steps = digits.slice(1).map((d, i) => d - (digits[i] ?? 0));
  return steps.every((s) => s === 1) || steps.every((s) => s === -1);
}

export class Atm {
  private state: AccountState;
  private readonly now: () => Date;
  private readonly listeners = new Set<(state: AccountState) => void>();

  constructor(initial: AccountState = createDefaultAccount(), now: () => Date = () => new Date()) {
    this.state = initial;
    this.now = now;
  }

  // ---------------------------------------------------------------- queries

  get snapshot(): AccountState {
    return this.state;
  }

  get balance(): number {
    return this.state.balance;
  }

  get isLocked(): boolean {
    return this.state.locked;
  }

  get attemptsLeft(): number {
    return Math.max(0, ATM_RULES.maxPinAttempts - this.state.failedAttempts);
  }

  /** Amount already withdrawn on the current calendar day. */
  get withdrawnToday(): number {
    const today = dayKey(this.now());
    return this.state.withdrawnToday.day === today ? this.state.withdrawnToday.amount : 0;
  }

  get remainingDailyLimit(): number {
    return Math.max(0, ATM_RULES.dailyWithdrawalLimit - this.withdrawnToday);
  }

  /** Most recent transactions, newest first. */
  miniStatement(count = 6): readonly Transaction[] {
    return this.state.transactions.slice(0, count);
  }

  findPayee(accountNumber: string): Payee | undefined {
    return DEMO_PAYEES.find((p) => p.accountNumber === accountNumber);
  }

  // ---------------------------------------------------------------- events

  subscribe(listener: (state: AccountState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private commit(next: AccountState): void {
    this.state = next;
    this.listeners.forEach((l) => l(next));
  }

  // ---------------------------------------------------------------- authentication

  verifyPin(pin: string): PinCheck {
    if (this.state.locked) return { ok: false, reason: 'LOCKED' };
    if (!isValidPinFormat(pin)) return { ok: false, reason: 'INVALID_FORMAT' };

    if (pin === this.state.pin) {
      if (this.state.failedAttempts !== 0) this.commit({ ...this.state, failedAttempts: 0 });
      return { ok: true };
    }

    const failedAttempts = this.state.failedAttempts + 1;
    const locked = failedAttempts >= ATM_RULES.maxPinAttempts;
    this.commit({ ...this.state, failedAttempts, locked });
    return locked
      ? { ok: false, reason: 'LOCKED' }
      : { ok: false, reason: 'WRONG_PIN', attemptsLeft: ATM_RULES.maxPinAttempts - failedAttempts };
  }

  /** Checks a candidate PIN before asking the customer to re-enter it. */
  validateNewPin(newPin: string): AtmError | null {
    if (!isValidPinFormat(newPin)) {
      return { code: 'INVALID_PIN_FORMAT', message: `Your PIN must be exactly ${ATM_RULES.pinLength} digits.` };
    }
    if (newPin === this.state.pin) {
      return { code: 'PIN_UNCHANGED', message: 'New PIN must be different from your current PIN.' };
    }
    if (isWeakPin(newPin)) {
      return { code: 'PIN_TOO_WEAK', message: 'Avoid repeated or sequential digits like 1111 or 1234.' };
    }
    return null;
  }

  changePin(newPin: string, confirmPin: string): Result<true> {
    if (this.state.locked) return fail('CARD_LOCKED', 'This card is blocked.');
    const error = this.validateNewPin(newPin);
    if (error) return { ok: false, error };
    if (newPin !== confirmPin) return fail('PIN_MISMATCH', 'The PINs you entered do not match.');
    this.commit({ ...this.state, pin: newPin });
    return ok(true);
  }

  /** Restores factory demo data (unblocks the card, resets PIN and balance). */
  reset(state: AccountState = createDefaultAccount()): void {
    this.commit(state);
  }

  // ---------------------------------------------------------------- validation

  validateWithdrawal(amount: number): AtmError | null {
    if (!Number.isInteger(amount) || amount <= 0) {
      return { code: 'INVALID_AMOUNT', message: 'Please enter a valid amount.' };
    }
    if (amount % ATM_RULES.noteMultiple !== 0) {
      return {
        code: 'NOT_NOTE_MULTIPLE',
        message: `Amount must be a multiple of ${formatMoney(ATM_RULES.noteMultiple)}.`,
      };
    }
    if (amount > ATM_RULES.maxPerWithdrawal) {
      return {
        code: 'ABOVE_TRANSACTION_LIMIT',
        message: `Maximum ${formatMoney(ATM_RULES.maxPerWithdrawal)} per withdrawal.`,
      };
    }
    if (amount > this.remainingDailyLimit) {
      return {
        code: 'DAILY_LIMIT_EXCEEDED',
        message:
          this.remainingDailyLimit === 0
            ? 'Daily withdrawal limit reached. Try again tomorrow.'
            : `Daily limit: only ${formatMoney(this.remainingDailyLimit)} left today.`,
      };
    }
    if (amount > this.state.balance) {
      return { code: 'INSUFFICIENT_FUNDS', message: 'Insufficient funds in your account.' };
    }
    return null;
  }

  validateDeposit(amount: number): AtmError | null {
    if (!Number.isInteger(amount) || amount <= 0) {
      return { code: 'INVALID_AMOUNT', message: 'Please enter a valid amount.' };
    }
    if (amount % ATM_RULES.noteMultiple !== 0) {
      return {
        code: 'NOT_NOTE_MULTIPLE',
        message: `Only notes of ${formatMoney(ATM_RULES.noteMultiple)} and above are accepted.`,
      };
    }
    if (amount > ATM_RULES.maxDeposit) {
      return {
        code: 'ABOVE_TRANSACTION_LIMIT',
        message: `Maximum ${formatMoney(ATM_RULES.maxDeposit)} per deposit.`,
      };
    }
    return null;
  }

  validateTransfer(accountNumber: string, amount: number): AtmError | null {
    if (!this.findPayee(accountNumber) || accountNumber === this.state.accountNumber) {
      return { code: 'UNKNOWN_PAYEE', message: 'Beneficiary account not found.' };
    }
    if (!Number.isInteger(amount) || amount <= 0) {
      return { code: 'INVALID_AMOUNT', message: 'Please enter a valid amount.' };
    }
    if (amount < ATM_RULES.minTransfer) {
      return { code: 'BELOW_MINIMUM', message: `Minimum transfer is ${formatMoney(ATM_RULES.minTransfer)}.` };
    }
    if (amount > ATM_RULES.maxTransfer) {
      return {
        code: 'ABOVE_TRANSACTION_LIMIT',
        message: `Maximum ${formatMoney(ATM_RULES.maxTransfer)} per transfer.`,
      };
    }
    if (amount > this.state.balance) {
      return { code: 'INSUFFICIENT_FUNDS', message: 'Insufficient funds in your account.' };
    }
    return null;
  }

  // ---------------------------------------------------------------- transactions

  withdraw(amount: number): Result<Withdrawal> {
    if (this.state.locked) return fail('CARD_LOCKED', 'This card is blocked.');
    const error = this.validateWithdrawal(amount);
    if (error) return { ok: false, error };

    const notes = breakIntoNotes(amount, ATM_RULES.noteDenominations);
    if (!notes) return fail('NOT_NOTE_MULTIPLE', 'This amount cannot be dispensed.');

    const today = dayKey(this.now());
    const transaction = this.record('WITHDRAWAL', amount, -amount, 'Cash withdrawal', {
      withdrawnToday: { day: today, amount: this.withdrawnToday + amount },
    });
    return ok({ transaction, notes });
  }

  deposit(amount: number): Result<Transaction> {
    if (this.state.locked) return fail('CARD_LOCKED', 'This card is blocked.');
    const error = this.validateDeposit(amount);
    if (error) return { ok: false, error };
    return ok(this.record('DEPOSIT', amount, amount, 'Cash deposit'));
  }

  transfer(accountNumber: string, amount: number): Result<Transaction> {
    if (this.state.locked) return fail('CARD_LOCKED', 'This card is blocked.');
    const error = this.validateTransfer(accountNumber, amount);
    if (error) return { ok: false, error };
    const payee = this.findPayee(accountNumber);
    return ok(this.record('TRANSFER', amount, -amount, `Transfer to ${payee?.name ?? accountNumber}`));
  }

  private record(
    type: TransactionType,
    amount: number,
    delta: number,
    description: string,
    extra: Partial<AccountState> = {},
  ): Transaction {
    const traceCounter = this.state.traceCounter + 1;
    const balanceAfter = this.state.balance + delta;
    const transaction: Transaction = {
      id: String(traceCounter).padStart(6, '0'),
      type,
      amount,
      balanceAfter,
      timestamp: this.now().toISOString(),
      description,
    };
    this.commit({
      ...this.state,
      ...extra,
      balance: balanceAfter,
      traceCounter,
      transactions: [transaction, ...this.state.transactions].slice(0, ATM_RULES.historySize),
    });
    return transaction;
  }
}

// ---------------------------------------------------------------- persistence guard

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function isTransaction(v: unknown): v is Transaction {
  return (
    isRecord(v) &&
    typeof v.id === 'string' &&
    (v.type === 'WITHDRAWAL' || v.type === 'DEPOSIT' || v.type === 'TRANSFER') &&
    typeof v.amount === 'number' &&
    typeof v.balanceAfter === 'number' &&
    typeof v.timestamp === 'string' &&
    typeof v.description === 'string'
  );
}

/** Runtime check for state loaded from untrusted storage. */
export function isAccountState(v: unknown): v is AccountState {
  return (
    isRecord(v) &&
    typeof v.holder === 'string' &&
    typeof v.accountNumber === 'string' &&
    typeof v.cardLast4 === 'string' &&
    typeof v.pin === 'string' &&
    isValidPinFormat(v.pin) &&
    typeof v.balance === 'number' &&
    Number.isFinite(v.balance) &&
    typeof v.failedAttempts === 'number' &&
    typeof v.locked === 'boolean' &&
    Array.isArray(v.transactions) &&
    v.transactions.every(isTransaction) &&
    isRecord(v.withdrawnToday) &&
    typeof v.withdrawnToday.day === 'string' &&
    typeof v.withdrawnToday.amount === 'number' &&
    typeof v.traceCounter === 'number'
  );
}
