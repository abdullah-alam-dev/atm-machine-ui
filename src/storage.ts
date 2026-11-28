/**
 * Persistence adapters. The domain never touches storage directly; the app
 * wires an adapter to `Atm.subscribe` instead.
 */

import { createDefaultAccount, isAccountState, type AccountState } from './atm.js';

export interface Store<T> {
  load(): T;
  save(value: T): void;
  clear(): void;
}

const ACCOUNT_KEY = 'g-bank-atm/account/v2';
const PREFS_KEY = 'g-bank-atm/prefs/v1';

function safeStorage(): Storage | null {
  try {
    const s = window.localStorage;
    const probe = '__g-bank-probe__';
    s.setItem(probe, probe);
    s.removeItem(probe);
    return s;
  } catch {
    return null; // private mode / disabled storage: fall back to memory only
  }
}

function readJson(storage: Storage | null, key: string): unknown {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

export function createAccountStore(persist: boolean): Store<AccountState> {
  const storage = persist ? safeStorage() : null;
  return {
    load() {
      const data = readJson(storage, ACCOUNT_KEY);
      return isAccountState(data) ? data : createDefaultAccount();
    },
    save(value) {
      storage?.setItem(ACCOUNT_KEY, JSON.stringify(value));
    },
    clear() {
      storage?.removeItem(ACCOUNT_KEY);
    },
  };
}

export interface Preferences {
  readonly sound: boolean;
}

const DEFAULT_PREFS: Preferences = { sound: true };

export function createPrefsStore(): Store<Preferences> {
  const storage = safeStorage();
  return {
    load() {
      const data = readJson(storage, PREFS_KEY);
      if (typeof data === 'object' && data !== null && typeof (data as { sound?: unknown }).sound === 'boolean') {
        return { sound: (data as { sound: boolean }).sound };
      }
      return DEFAULT_PREFS;
    },
    save(value) {
      storage?.setItem(PREFS_KEY, JSON.stringify(value));
    },
    clear() {
      storage?.removeItem(PREFS_KEY);
    },
  };
}
