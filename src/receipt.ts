/**
 * Receipt builder. Turns account data into a fixed-width, thermal-printer
 * style text block. Pure: no DOM.
 */

import type { AccountState, Payee, Transaction } from './atm.js';
import { formatFullDate, formatMoney, formatShortDate, formatTime } from './money.js';

export const RECEIPT_WIDTH = 34;
export const ATM_ID = 'GB-KHI-0427';
export const ATM_LOCATION = 'Demo Branch, Karachi';

export type ReceiptRequest =
  | { readonly kind: 'transaction'; readonly transaction: Transaction; readonly payee?: Payee }
  | { readonly kind: 'balance' }
  | { readonly kind: 'statement'; readonly transactions: readonly Transaction[] };

export interface Receipt {
  readonly title: string;
  readonly fileName: string;
  readonly text: string;
}

const center = (s: string): string => {
  const pad = Math.max(0, Math.floor((RECEIPT_WIDTH - s.length) / 2));
  return ' '.repeat(pad) + s;
};

/** Left label, right-aligned value on one line (wraps the value if needed). */
const row = (label: string, value: string): string => {
  const space = RECEIPT_WIDTH - label.length - value.length;
  return space >= 1 ? label + ' '.repeat(space) + value : `${label}\n${' '.repeat(Math.max(0, RECEIPT_WIDTH - value.length))}${value}`;
};

const rule = (ch = '-'): string => ch.repeat(RECEIPT_WIDTH);

const TYPE_LABEL: Record<Transaction['type'], string> = {
  WITHDRAWAL: 'CASH WITHDRAWAL',
  DEPOSIT: 'CASH DEPOSIT',
  TRANSFER: 'FUNDS TRANSFER',
};

/** "GB-0427-8821" -> "GB-****-8821" (all digits except the last four). */
const maskAccount = (acc: string): string => {
  let digitsLeft = acc.replace(/\D/g, '').length;
  return acc.replace(/\d/g, (d) => (digitsLeft-- > 4 ? '*' : d));
};

export function buildReceipt(account: AccountState, request: ReceiptRequest, now: Date = new Date()): Receipt {
  const lines: string[] = [
    center('G - B A N K'),
    center('Banking made simple'),
    rule('='),
    row('DATE', formatFullDate(now)),
    row('TIME', formatTime(now)),
    row('ATM ID', ATM_ID),
    row('LOCATION', ATM_LOCATION),
    row('CARD', `**** **** **** ${account.cardLast4}`),
    row('ACCOUNT', maskAccount(account.accountNumber)),
    rule(),
  ];

  let title: string;
  let suffix: string;

  switch (request.kind) {
    case 'transaction': {
      const tx = request.transaction;
      title = TYPE_LABEL[tx.type];
      suffix = tx.id;
      lines.push(center(title), '', row('TRACE NO.', tx.id));
      if (request.payee) {
        lines.push(row('TO', request.payee.name), row('TO ACCOUNT', request.payee.accountNumber));
      }
      lines.push(row('AMOUNT', formatMoney(tx.amount)), row('FEE', formatMoney(0)), '', row('AVAILABLE BAL.', formatMoney(tx.balanceAfter)));
      break;
    }
    case 'balance': {
      title = 'BALANCE INQUIRY';
      suffix = 'balance';
      lines.push(center(title), '', row('AVAILABLE BAL.', formatMoney(account.balance)));
      break;
    }
    case 'statement': {
      title = 'MINI STATEMENT';
      suffix = 'statement';
      lines.push(center(title), '');
      if (request.transactions.length === 0) {
        lines.push(center('No transactions yet'));
      } else {
        for (const tx of request.transactions) {
          const sign = tx.type === 'DEPOSIT' ? '+' : '-';
          lines.push(row(formatShortDate(new Date(tx.timestamp)), `${sign}${formatMoney(tx.amount)}`));
          lines.push(`  ${tx.description}`.slice(0, RECEIPT_WIDTH));
        }
      }
      lines.push('', row('AVAILABLE BAL.', formatMoney(account.balance)));
      break;
    }
  }

  lines.push(
    rule(),
    center('Thank you for banking with us'),
    center('DEMO RECEIPT - NO REAL MONEY'),
    center('abdullah-alam-dev.github.io'),
  );

  return {
    title,
    fileName: `g-bank-receipt-${suffix}.txt`,
    text: lines.join('\n'),
  };
}
