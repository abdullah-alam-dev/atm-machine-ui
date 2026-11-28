/**
 * Currency, date and banknote helpers.
 * Pure functions: no DOM access, safe to use from the domain layer.
 */

export const CURRENCY = 'PKR';
export const LOCALE = 'en-PK';

const moneyFormatter = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: CURRENCY,
  maximumFractionDigits: 0,
});

const plainNumberFormatter = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });

const shortDateFormatter = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const fullDateFormatter = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

const timeFormatter = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const clockFormatter = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** "Rs 25,000" */
export const formatMoney = (amount: number): string => moneyFormatter.format(amount);

/** "25,000" (no currency symbol) */
export const formatNumber = (amount: number): string => plainNumberFormatter.format(amount);

/** "28 Nov, 14:05" */
export const formatShortDate = (date: Date): string => shortDateFormatter.format(date);

/** "28 Nov 2026" */
export const formatFullDate = (date: Date): string => fullDateFormatter.format(date);

/** "14:05:09" */
export const formatTime = (date: Date): string => timeFormatter.format(date);

/** "14:05" */
export const formatClock = (date: Date): string => clockFormatter.format(date);

/** Local calendar day key, e.g. "2026-11-28". Used for the daily withdrawal limit. */
export function dayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface NoteBundle {
  readonly denomination: number;
  readonly count: number;
}

/**
 * Splits an amount into banknotes using the largest denominations first.
 * Returns null if the amount cannot be paid exactly with the given notes.
 */
export function breakIntoNotes(
  amount: number,
  denominations: readonly number[],
): NoteBundle[] | null {
  const sorted = [...denominations].sort((a, b) => b - a);
  let remaining = amount;
  const bundles: NoteBundle[] = [];
  for (const denomination of sorted) {
    const count = Math.floor(remaining / denomination);
    if (count > 0) {
      bundles.push({ denomination, count });
      remaining -= count * denomination;
    }
  }
  return remaining === 0 ? bundles : null;
}

/** "2 × 5,000 + 1 × 500" */
export function describeNotes(bundles: readonly NoteBundle[]): string {
  return bundles.map((b) => `${b.count} × ${formatNumber(b.denomination)}`).join(' + ');
}
