// src/constants.ts
import { Denomination, DENOMINATIONS, NoteCounts } from './types';

export const CASH_RECEIVE_TAGS: string[] = [
  'Regular Cash Deposit',
  'Utility Bill Collection',
  'Branch Cash Lift',
  'Others',
];

export const CASH_PAYMENT_TAGS: string[] = [
  'Regular Cash Withdrawal',
  'Foreign Remittance Payout',
  'Branch Vault Deposit',
  'Others',
];

export function emptyNotes(): NoteCounts {
  return {
    1000: 0,
    500: 0,
    200: 0,
    100: 0,
    50: 0,
    20: 0,
    10: 0,
    5: 0,
    2: 0,
    1: 0,
  };
}

export function sumNotesCount(notes: NoteCounts): number {
  return DENOMINATIONS.reduce((acc, d) => acc + (Number(notes[d]) || 0), 0);
}

export function sumNotesAmount(notes: NoteCounts): number {
  return DENOMINATIONS.reduce((acc, d) => acc + d * (Number(notes[d]) || 0), 0);
}

export function extractNotesFromDb(row: Record<string, unknown>, prefix = 'notes_'): NoteCounts {
  const out = emptyNotes();
  for (const d of DENOMINATIONS) {
    out[d as Denomination] = Number(row[`${prefix}${d}`] ?? 0);
  }
  return out;
}

export function toDbNotesPayload(notes: NoteCounts, prefix = 'notes_'): Record<string, number> {
  const payload: Record<string, number> = {};
  for (const d of DENOMINATIONS) {
    payload[`${prefix}${d}`] = Math.max(0, Math.floor(Number(notes[d]) || 0));
  }
  return payload;
}

export function formatBDT(value: number): string {
  return `৳${Number(value || 0).toLocaleString('en-BD', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}