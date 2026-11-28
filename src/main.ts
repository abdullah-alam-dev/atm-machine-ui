/**
 * Composition root: wires the pure domain (`Atm`) to persistence, sound and
 * the DOM user interface.
 */

import { ATM_RULES, Atm } from './atm.js';
import { byId, h } from './dom.js';
import { formatMoney } from './money.js';
import { SoundBoard } from './sound.js';
import { createAccountStore, createPrefsStore } from './storage.js';
import { AtmUi } from './ui.js';

/** `#demo=menu|pin|withdraw|receipt|statement` runs a scripted walkthrough (used for screenshots). */
const demoTarget = new URLSearchParams(window.location.hash.slice(1)).get('demo');
const isDemo = demoTarget !== null;
if (isDemo) document.documentElement.classList.add('is-demo');

// Demo walkthroughs never touch the visitor's saved data.
const accountStore = createAccountStore(!isDemo);
const prefsStore = createPrefsStore();

const atm = new Atm(accountStore.load());
atm.subscribe((state) => accountStore.save(state));

const prefs = prefsStore.load();
const sound = new SoundBoard(prefs.sound, isDemo);

const ui = new AtmUi(atm, sound, {
  fast: isDemo,
  onReset: () => accountStore.clear(),
});

// ------------------------------------------------------------ side panel

function renderRules(): void {
  const list = byId('rules-list', HTMLUListElement);
  const rules: Array<[string, string]> = [
    ['Starting balance', formatMoney(75_000)],
    ['Per withdrawal', `up to ${formatMoney(ATM_RULES.maxPerWithdrawal)}`],
    ['Daily cash limit', formatMoney(ATM_RULES.dailyWithdrawalLimit)],
    ['Notes', ATM_RULES.noteDenominations.map((d) => formatMoney(d)).join(' · ')],
    ['Wrong PIN tries', `${ATM_RULES.maxPinAttempts}, then card retained`],
  ];
  list.replaceChildren(...rules.map(([k, v]) => h('li', {}, h('span', { text: k }), h('strong', { text: v }))));
}

function wireSoundToggle(): void {
  const btn = byId('sound-toggle', HTMLButtonElement);
  const label = btn.querySelector('.pill-text');
  const sync = (): void => {
    btn.setAttribute('aria-pressed', String(sound.enabled));
    if (label) label.textContent = sound.enabled ? 'Sound on' : 'Sound off';
  };
  btn.addEventListener('click', () => {
    sound.enabled = !sound.enabled;
    prefsStore.save({ sound: sound.enabled });
    sync();
    sound.play('notice');
  });
  sync();
}

function wireReset(): void {
  byId('reset-demo', HTMLButtonElement).addEventListener('click', () => ui.resetDemo());
}

renderRules();
wireSoundToggle();
wireReset();
ui.start();

if (demoTarget) void ui.runDemo(demoTarget);
