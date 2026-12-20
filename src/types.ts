// src/types.ts
export type UserRole = 'maker' | 'editor' | 'super_admin' | 'sub_super_admin';

export const DENOMINATIONS = [1000, 500, 200, 100, 50, 20, 10, 5, 2, 1] as const;
export type Denomination = (typeof DENOMINATIONS)[number];
export type NoteCounts = Record<Denomination, number>;

export type CashReceiveTag =
  | 'Regular Cash Deposit'
  | 'Utility Bill Collection'
  | 'Branch Cash Lift'
  | 'Others';

export type CashPaymentTag =
  | 'Regular Cash Withdrawal'
  | 'Foreign Remittance Payout'
  | 'Branch Vault Deposit'
  | 'Others';

export const TODO_SERVICE_TYPES = [
  'Clearing Cheque',
  'Debit/ATM Card Request',
  'Signcard Update',
  'Nominee Change',
  'KYC Update',
  'Mobile Number Change',
  'Biometric Change',
  'Standing Instructions',
  'Account Title/Address Change',
  'Activate Irregular/Dormant Account',
  'Close Deceased Account',
  'New Account Open',
  'Others',
] as const;

export type TodoServiceType = (typeof TODO_SERVICE_TYPES)[number];

export interface OutletProfile {
  outlet_id: string;
  outlet_name: string;
  bank_name: string;
  email_address: string;
  controlling_branch: string;
  district: string;
  phone: string;
  address: string;
  status: 'active' | 'suspended';
  trial_ends_at: string;
  subscription_plan: 'trial' | 'monthly' | 'yearly' | 'expired';
  subscription_expires_at: string;
  initial_cash: number;
  initial_notes: NoteCounts;
  low_cash_threshold: number;
  low_note_thresholds: Record<100 | 50 | 20 | 10, number>;
}

export interface SessionUser {
  user_id: string;
  login_code: string;
  full_name: string;
  role: UserRole;
  outlet_id: string | null;
}

export interface CashTxRow {
  id: string;
  outlet_id: string;
  tx_date: string;
  quick_tag: string;
  customer_ref: string | null;
  notes: NoteCounts;
  total_notes: number;
  total_amount: number;
  description: string | null;
  created_at: string;
  edit_reason: string | null;
}

export interface TodoTaskRow {
  id: string;
  outlet_id: string;
  task_date: string;
  service_type: TodoServiceType;
  customer_name: string;
  mobile_number: string;
  description: string | null;
  cheque_amount: number | null;
  cheque_bank_name: string | null;
  cheque_no: string | null;
  cheque_date: string | null;
  initial_deposit: number | null;
  status: 'pending' | 'done';
  reopen_reason: string | null;
  created_at: string;
}

export interface PnlRow {
  id: string;
  outlet_id: string;
  entry_date: string;
  category: string;
  amount: number;
  description: string | null;
  edit_reason: string | null;
}

export interface LargeWithdrawalRow {
  id: string;
  customer_name: string;
  mobile_number: string;
  expected_date: string;
  amount: number;
  status: 'pending' | 'arranged' | 'fulfilled';
}