import React, { useMemo, useState } from 'react';
import { formatGmt6DateTime, getGmt6TimeInputValue } from '../utils/gmt6Time';
import { supabase } from '../lib/supabase';
import {
  CASH_PAYMENT_TAGS,
  CASH_RECEIVE_TAGS,
  emptyNotes,
  formatBDT,
  sumNotesAmount,
  sumNotesCount,
  toDbNotesPayload,
  todayISO,
} from '../constants';
import {
  CashTxRow,
  DENOMINATIONS,
  LargeWithdrawalRow,
  NoteCounts,
  OutletProfile,
  PnlRow,
  SessionUser,
  TODO_SERVICE_TYPES,
  TodoServiceType,
  TodoTaskRow,
} from '../types';
import { DenominationGrid } from '../components/DenominationGrid';
import { triggerPrint } from '../lib/printRunner';

export type PageKey =
  | 'cash_receive'
  | 'cash_payment'
  | 'eod_drawer'
  | 'todo_task'
  | 'calculators'
  | 'commissions'
  | 'expenses'
  | 'monthly_pnl'
  | 'profile'
  | 'user_guide'
  | 'super_admin';

interface AllPagesProps {
  page: PageKey;
  user: SessionUser;
  outlet: OutletProfile;
  isWritable: boolean;
  receives: CashTxRow[];
  payments: CashTxRow[];
  tasks: TodoTaskRow[];
  commissions: PnlRow[];
  expenses: PnlRow[];
  bookings: LargeWithdrawalRow[];
  allOutlets?: OutletProfile[];
  allUsers?: SessionUser[];
  onRefresh: () => Promise<void>;
}

interface A4Section {
  heading?: string;
  headers: string[];
  rows: string[][];
}

const FDR_TENURES: Array<{ key: string; label: string; months: number }> = [
  { key: '3m', label: '3 Months', months: 3 },
  { key: '6m', label: '6 Months', months: 6 },
  { key: '1y', label: '1 Year', months: 12 },
  { key: '2y', label: '2 Years', months: 24 },
  { key: '3y', label: '3 Years', months: 36 },
  { key: '5y', label: '5 Years', months: 60 },
];

export const AllPages: React.FC<AllPagesProps> = ({
  page,
  user,
  outlet,
  isWritable,
  receives,
  payments,
  tasks,
  commissions,
  expenses,
  bookings,
  allOutlets = [],
  allUsers = [],
  onRefresh,
}) => {
const getDhakaTodayStr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
const normalizeExpiryISO = (outlet: any): string => {
  const raw = outlet?.subscription_expires_at || outlet?.subscription_end_date || outlet?.expiry_date || outlet?.expires_at || '';
  if (!raw) return '';
  const s = String(raw).trim();
  const iso = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (us) return `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
  return s.slice(0, 10);
};
const getOutletEffectiveStatus = (outlet: any): 'ACTIVE' | 'EXPIRED' | 'SUSPENDED' => {
  const rawStatus = String(outlet?.status || outlet?.subscription_status || '').toUpperCase();
  if (rawStatus === 'SUSPENDED' || outlet?.is_suspended) return 'SUSPENDED';
  const exp = normalizeExpiryISO(outlet);
  if (exp && /^\d{4}-\d{2}-\d{2}$/.test(exp) && exp < getDhakaTodayStr()) return 'EXPIRED';
  return 'ACTIVE';
};

  const today = todayISO();
  const isEditor = user.role === 'editor';
  const isSuperAdmin = user.role === 'super_admin';

  const [a5SlipData, setA5SlipData] = useState<{
    title: string;
    refNo: string;
    dateStr: string;
    lines: Array<{ label: string; value: string }>;
  } | null>(null);

  const [a4ReportData, setA4ReportData] = useState<{
    title: string;
    subtitle: string;
    summaryRows: Array<{ label: string; value: string }>;
    sections: A4Section[];
    showSignatures?: boolean;
  } | null>(null);

  const openA5Slip = (
    title: string,
    refNo: string,
    dateStr: string,
    lines: Array<{ label: string; value: string }>
  ) => {
    setA5SlipData({ title, refNo, dateStr, lines });
    triggerPrint('a5');
  };

  const openA4Report = (
    title: string,
    subtitle: string,
    summaryRows: Array<{ label: string; value: string }>,
    sections: A4Section[],
    showSignatures = false
  ) => {
    setA4ReportData({
      title,
      subtitle,
      summaryRows,
      sections,
      showSignatures,
    });
    triggerPrint('a4');
  };

  // True day-by-day chained balances so opening cash is always previous day's ending balance
  const dailyBalanceMap = useMemo(() => {
    const dateSet = new Set<string>([today]);
    receives.forEach((r) => r.tx_date && dateSet.add(r.tx_date));
    payments.forEach((p) => p.tx_date && dateSet.add(p.tx_date));

    const sortedDates = Array.from(dateSet).sort((a, b) => a.localeCompare(b));
    const recByDate = new Map<string, number>();
    const payByDate = new Map<string, number>();

    receives.forEach((r) => {
      recByDate.set(r.tx_date, (recByDate.get(r.tx_date) || 0) + Number(r.total_amount || 0));
    });
    payments.forEach((p) => {
      payByDate.set(p.tx_date, (payByDate.get(p.tx_date) || 0) + Number(p.total_amount || 0));
    });

    const map = new Map<string, { opening: number; receive: number; payment: number; closing: number }>();
    let runningOpening = Number(outlet.initial_cash || 0);

    for (const d of sortedDates) {
      const rec = recByDate.get(d) || 0;
      const pay = payByDate.get(d) || 0;
      const closing = runningOpening + rec - pay;
      map.set(d, { opening: runningOpening, receive: rec, payment: pay, closing });
      runningOpening = closing;
    }
    return map;
  }, [outlet.initial_cash, receives, payments, today]);

  const todaySummary = dailyBalanceMap.get(today) || {
    opening: Number(outlet.initial_cash || 0),
    receive: 0,
    payment: 0,
    closing: Number(outlet.initial_cash || 0),
  };

  const todayReceives = useMemo(() => receives.filter((r) => r.tx_date === today), [receives, today]);
  const todayPayments = useMemo(() => payments.filter((p) => p.tx_date === today), [payments, today]);

  const currentDrawerCash = todaySummary.closing;
  const todayNetCashFlow = todaySummary.receive - todaySummary.payment;
  const pendingTaskCount = useMemo(() => tasks.filter((t) => t.status === 'pending').length, [tasks]);

  // Large Withdrawal Booking entry state
  const [bookingName, setBookingName] = useState('');
  const [bookingMobile, setBookingMobile] = useState('');
  const [bookingDate, setBookingDate] = useState(today);
  const [bookingAmount, setBookingAmount] = useState('');
  const [editingBookingId, setEditingBookingId] = useState<string | null>(null);
  const [showBookingForm, setShowBookingForm] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const isSubSuperAdmin = user.role === 'sub_super_admin';
  const [subAdminAssignedOutlets, setSubAdminAssignedOutlets] = useState<OutletProfile[]>([]);
  const [activeSubOutletId, setActiveSubOutletId] = useState<string>(outlet.outlet_id);

  const loadSubAdminOutlets = async () => {
    if (!isSubSuperAdmin) return;
    const { data: mappings } = await supabase
      .from('sub_admin_outlets')
      .select('outlet_id')
      .eq('user_id', user.user_id);

    const ids = (mappings || []).map((m: { outlet_id: string }) => m.outlet_id);
    if (ids.length === 0) {
      setSubAdminAssignedOutlets([]);
      return;
    }
    const { data: outletRows } = await supabase
      .from('outlets')
      .select('*')
      .in('outlet_id', ids);

    if (outletRows && outletRows.length > 0) {
      setSubAdminAssignedOutlets(outletRows as OutletProfile[]);
      if (!ids.includes(activeSubOutletId)) {
        setActiveSubOutletId(outletRows[0].outlet_id);
      }
    }
  };

  const startAddOrEditBooking = (row?: LargeWithdrawalRow) => {
    if (row) {
      setEditingBookingId(row.id);
      setBookingName(row.customer_name);
      setBookingMobile(row.mobile_number);
      setBookingDate(row.expected_date);
      setBookingAmount(String(row.amount));
      setShowBookingForm(true);
    } else {
      setEditingBookingId(null);
      setBookingName('');
      setBookingMobile('');
      setBookingDate(today);
      setBookingAmount('');
      setShowBookingForm((v) => !v);
    }
  };

  const saveLargeBooking = async () => {
    setStatusMsg(null);
    if (!isWritable) {
      setStatusMsg('Outlet subscription is expired or suspended.');
      return;
    }
    const amt = Number(bookingAmount);
    if (!bookingName.trim() || !bookingMobile.trim() || !(amt > 0)) {
      setStatusMsg('Enter customer name, mobile number, and positive booking amount.');
      return;
    }

    const payload = {
      customer_name: bookingName.trim(),
      mobile_number: bookingMobile.trim(),
      expected_date: bookingDate || today,
      amount: amt,
    };

    const query = editingBookingId
      ? supabase.from('large_withdrawal_bookings').update(payload).eq('id', editingBookingId)
      : supabase.from('large_withdrawal_bookings').insert({
          outlet_id: outlet.outlet_id,
          ...payload,
          status: 'pending',
          created_by: user.user_id,
        });

    const { error } = await query;
    if (error) {
      setStatusMsg(error.message);
      return;
    }
    setEditingBookingId(null);
    setBookingName('');
    setBookingMobile('');
    setBookingAmount('');
    setShowBookingForm(false);
    setStatusMsg('Large withdrawal booking saved.');
    await onRefresh();
  };

  const completeAndDeleteBooking = async (bookingId: string) => {
    setStatusMsg(null);
    if (!isWritable) {
      setStatusMsg('Outlet subscription is expired or suspended.');
      return;
    }
    const { error } = await supabase
      .from('large_withdrawal_bookings')
      .delete()
      .eq('id', bookingId);
    if (error) {
      setStatusMsg(error.message);
      return;
    }
    if (editingBookingId === bookingId) {
      setEditingBookingId(null);
      setShowBookingForm(false);
    }
    setStatusMsg('Large withdrawal booking marked DONE and removed.');
    await onRefresh();
  };

  // EOD date selector
  const [eodDate, setEodDate] = useState<string>(today);
  const isEodToday = eodDate === today;

  const availableEodDates = useMemo(() => {
    return Array.from(dailyBalanceMap.keys()).sort((a, b) => b.localeCompare(a));
  }, [dailyBalanceMap]);

  const eodReceives = useMemo(() => receives.filter((r) => r.tx_date === eodDate), [receives, eodDate]);
  const eodPayments = useMemo(() => payments.filter((p) => p.tx_date === eodDate), [payments, eodDate]);

  const eodSummary = useMemo(() => {
    if (dailyBalanceMap.has(eodDate)) {
      return dailyBalanceMap.get(eodDate)!;
    }
    // If user picks a date earlier than any recorded transaction, chain up to eodDate
    const priorDates = Array.from(dailyBalanceMap.keys())
      .filter((d) => d < eodDate)
      .sort((a, b) => a.localeCompare(b));
    const lastPrior = priorDates.length > 0 ? dailyBalanceMap.get(priorDates[priorDates.length - 1])! : null;
    const opening = lastPrior ? lastPrior.closing : Number(outlet.initial_cash || 0);
    return { opening, receive: 0, payment: 0, closing: opening };
  }, [dailyBalanceMap, eodDate, outlet.initial_cash]);

  const formatNoteBreakdown = (notes?: NoteCounts) => {
    if (!notes) return '-';
    const parts = DENOMINATIONS.filter((d) => Number(notes[d] || 0) > 0).map(
      (d) => `${d}x${notes[d]} (${formatBDT(Number(notes[d]) * d)})`
    );
    return parts.length > 0 ? parts.join(' | ') : '-';
  };

  const [cashTag, setCashTag] = useState<string>(
    page === 'cash_payment' ? CASH_PAYMENT_TAGS[0] : CASH_RECEIVE_TAGS[0]
  );
  const [customerRef, setCustomerRef] = useState('');
  const [cashDesc, setCashDesc] = useState('');
  const [cashNotes, setCashNotes] = useState<NoteCounts>(emptyNotes());
  const [cashEntryTime, setCashEntryTime] = useState<string>(() => getGmt6TimeInputValue());
  const [dupWarning, setDupWarning] = useState<string | null>(null);
  const [editingCashId, setEditingCashId] = useState<string | null>(null);
  const [editReason, setEditReason] = useState('');

  const submitCashTx = async (kind: 'receive' | 'payment', bypassDup = false) => {
    setStatusMsg(null);
    if (!isWritable) {
      setStatusMsg('Outlet subscription is expired or suspended. Read-only mode active.');
      return;
    }
    const totalNotes = sumNotesCount(cashNotes);
    const totalAmount = sumNotesAmount(cashNotes);
    if (totalAmount <= 0) {
      setStatusMsg('Enter at least one BDT note denomination greater than 0.');
      return;
    }

    const pool = kind === 'receive' ? receives : payments;
    const recentMatch = pool.find(
      (r) =>
        r.tx_date === today &&
        Number(r.total_amount) === totalAmount &&
        (!customerRef.trim() || (r.customer_ref || '').toLowerCase() === customerRef.trim().toLowerCase())
    );
    if (recentMatch && !bypassDup) {
      setDupWarning(
        `Possible duplicate ${kind === 'receive' ? 'Cash Receive' : 'Cash Payment'} today for ${formatBDT(
          totalAmount
        )}${customerRef ? ` (${customerRef})` : ''}. Click "Confirm Save Anyway" to proceed.`
      );
      return;
    }

    const table = kind === 'receive' ? 'cash_receives' : 'cash_payments';
    const payload = {
      outlet_id: outlet.outlet_id,
      tx_date: today,
      quick_tag:
        kind === 'receive'
          ? CASH_RECEIVE_TAGS.includes(cashTag)
            ? cashTag
            : CASH_RECEIVE_TAGS[0]
          : CASH_PAYMENT_TAGS.includes(cashTag)
          ? cashTag
          : CASH_PAYMENT_TAGS[0],
      customer_ref: customerRef.trim() || null,
      ...toDbNotesPayload(cashNotes, 'notes_'),
      total_notes: totalNotes,
      total_amount: totalAmount,
      description: cashDesc.trim() || null,
      created_by: user.user_id,
    };

    const { error } = await supabase.from(table).insert(payload).select().single();
    if (error) {
      setStatusMsg(error.message);
      return;
    }

    setDupWarning(null);
    setCustomerRef('');
    setCashDesc('');
    setCashNotes(emptyNotes());
    setStatusMsg(
      `Saved ${kind === 'receive' ? 'Cash Receive' : 'Cash Payment'} (${formatBDT(totalAmount)}). Use "Print A5" on the row to print.`
    );
    await onRefresh();
  };

  const saveSameDayCashEdit = async (kind: 'receive' | 'payment', row: CashTxRow) => {
    if (!isEditor) return;
    if (row.tx_date !== today) {
      setStatusMsg('Prior-day cash entries are locked and cannot be edited.');
      return;
    }
    if (!editReason.trim()) {
      setStatusMsg('Edit Reason is mandatory.');
      return;
    }
    const totalNotes = sumNotesCount(cashNotes);
    const totalAmount = sumNotesAmount(cashNotes);
    const table = kind === 'receive' ? 'cash_receives' : 'cash_payments';
    const { error } = await supabase
      .from(table)
      .update({
        ...toDbNotesPayload(cashNotes, 'notes_'),
        total_notes: totalNotes,
        total_amount: totalAmount,
        description: cashDesc.trim() || null,
        edit_reason: editReason.trim(),
      })
      .eq('id', row.id);

    if (error) {
      setStatusMsg(error.message);
      return;
    }
    setEditingCashId(null);
    setEditReason('');
    setCashNotes(emptyNotes());
    setCashDesc('');
    setStatusMsg('Same-day cash entry updated with audit reason.');
    await onRefresh();
  };

  const [actualPhysicalCash, setActualPhysicalCash] = useState<string>('');
  const parsedActual = actualPhysicalCash.trim() === '' ? null : Number(actualPhysicalCash);
  const varianceAmount =
    !isEodToday || parsedActual === null || Number.isNaN(parsedActual)
      ? null
      : parsedActual - eodSummary.closing;

  const varianceLabel = useMemo(() => {
    if (!isEodToday) return 'Historical Day-End Archive';
    if (varianceAmount === null) return 'Not Counted';
    if (Math.abs(varianceAmount) < 0.01) return 'Balanced';
    return varianceAmount > 0
      ? `Excess (+${formatBDT(varianceAmount)})`
      : `Shortage (${formatBDT(varianceAmount)})`;
  }, [isEodToday, varianceAmount]);

  const [selectedServiceTab, setSelectedServiceTab] = useState<TodoServiceType>('Clearing Cheque');
  const [customerName, setCustomerName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [chequeAmount, setChequeAmount] = useState('');
  const [chequeBankName, setChequeBankName] = useState('');
  const [chequeNo, setChequeNo] = useState('');
  const [chequeDate, setChequeDate] = useState('');
  const [initialDeposit, setInitialDeposit] = useState('');
  const [taskStatusChip, setTaskStatusChip] = useState<'all' | 'pending' | 'done'>('all');
  const [taskSearch, setTaskSearch] = useState('');
  const [expandedTaskIds, setExpandedTaskIds] = useState<Record<string, boolean>>({});

  const submitTodoTask = async (bypassDup = false) => {
    setStatusMsg(null);
    if (!isWritable) {
      setStatusMsg('Outlet subscription is expired or suspended.');
      return;
    }
    if (!customerName.trim() || !mobileNumber.trim()) {
      setStatusMsg('Customer Name and Mobile Number are required.');
      return;
    }

    const match = tasks.find(
      (t) =>
        t.mobile_number.trim() === mobileNumber.trim() &&
        ((selectedServiceTab === 'Clearing Cheque' &&
          chequeNo.trim() &&
          (t.cheque_no || '').trim() === chequeNo.trim()) ||
          t.service_type === selectedServiceTab)
    );
    if (match && !bypassDup) {
      setDupWarning(
        `Similar To Do Task exists for ${mobileNumber.trim()} (${match.service_type}${
          match.cheque_no ? `, Cheque #${match.cheque_no}` : ''
        }). Click "Confirm Save Anyway" to proceed.`
      );
      return;
    }

    const payload = {
      outlet_id: outlet.outlet_id,
      task_date: today,
      service_type: selectedServiceTab,
      customer_name: customerName.trim(),
      mobile_number: mobileNumber.trim(),
      description: taskDesc.trim() || null,
      cheque_amount:
        selectedServiceTab === 'Clearing Cheque' && chequeAmount ? Number(chequeAmount) : null,
      cheque_bank_name:
        selectedServiceTab === 'Clearing Cheque' && chequeBankName.trim()
          ? chequeBankName.trim()
          : null,
      cheque_no:
        selectedServiceTab === 'Clearing Cheque' && chequeNo.trim() ? chequeNo.trim() : null,
      cheque_date:
        selectedServiceTab === 'Clearing Cheque' && chequeDate ? chequeDate : null,
      initial_deposit:
        selectedServiceTab === 'New Account Open' && initialDeposit
          ? Number(initialDeposit)
          : null,
      status: 'pending',
      created_by: user.user_id,
    };

    const { error } = await supabase.from('todo_tasks').insert(payload).select().single();
    if (error) {
      setStatusMsg(error.message);
      return;
    }

    setDupWarning(null);
    setCustomerName('');
    setMobileNumber('');
    setTaskDesc('');
    setChequeAmount('');
    setChequeBankName('');
    setChequeNo('');
    setChequeDate('');
    setInitialDeposit('');
    setStatusMsg('To Do Task saved as PENDING. Use "Print Token" on the row to print.');
    await onRefresh();
  };

  const toggleTaskDone = async (task: TodoTaskRow) => {
    if (!isEditor) return;
    const nextStatus = task.status === 'pending' ? 'done' : 'pending';
    let reopenReason: string | null = null;
    if (nextStatus === 'pending') {
      reopenReason = window.prompt('Enter reason for re-opening a DONE task:') || '';
      if (!reopenReason.trim()) return;
    }
    const { error } = await supabase
      .from('todo_tasks')
      .update({
        status: nextStatus,
        reopen_reason: reopenReason,
        checked_by: user.user_id,
        checked_at: new Date().toISOString(),
      })
      .eq('id', task.id);

    if (error) {
      setStatusMsg(error.message);
      return;
    }
    await onRefresh();
  };

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (taskStatusChip !== 'all' && t.status !== taskStatusChip) return false;
      if (taskSearch.trim()) {
        const q = taskSearch.toLowerCase();
        const hay = `${t.customer_name} ${t.mobile_number} ${t.service_type} ${t.cheque_no || ''} ${
          t.cheque_bank_name || ''
        }`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tasks, taskStatusChip, taskSearch]);

  // Calculators state
  const [calcTab, setCalcTab] = useState<'dps' | 'fdr' | 'monthly'>('dps');
  const [dpsInstallment, setDpsInstallment] = useState('5000');
  const [dpsYears, setDpsYears] = useState('5');
  const [dpsGrossRate, setDpsGrossRate] = useState('10');
  const [dpsAitRate, setDpsAitRate] = useState('10');

  // Month-weighted DPS: 1st installment = 12/12 months, 2nd = 11/12, ..., 12th = 1/12
  const dpsSchedule = useMemo(() => {
    const monthlyP = Math.max(0, Number(dpsInstallment) || 0);
    const years = Math.max(1, Math.min(30, Math.floor(Number(dpsYears) || 1)));
    const grossR = Math.max(0, Number(dpsGrossRate) || 0) / 100;
    const aitR = Math.max(0, Number(dpsAitRate) || 0) / 100;

    const yearWeightSum = (12 * 13) / 2 / 12; // 6.5 years-equivalent per 12 installments
    let cumulativeBalance = 0;
    let totalGrossProfit = 0;
    let totalAitDeducted = 0;
    let totalNetProfit = 0;

    const rows: Array<{
      year: number;
      principalAdded: number;
      principalSoFar: number;
      grossProfit: number;
      aitDeducted: number;
      netProfit: number;
      endingBalance: number;
    }> = [];

    for (let y = 1; y <= years; y++) {
      const yearPrincipal = monthlyP * 12;
      const grossProfit = cumulativeBalance * grossR + monthlyP * grossR * yearWeightSum;
      const aitDeducted = grossProfit * aitR;
      const netProfit = grossProfit - aitDeducted;
      cumulativeBalance += yearPrincipal + netProfit;

      totalGrossProfit += grossProfit;
      totalAitDeducted += aitDeducted;
      totalNetProfit += netProfit;

      rows.push({
        year: y,
        principalAdded: yearPrincipal,
        principalSoFar: yearPrincipal * y,
        grossProfit,
        aitDeducted,
        netProfit,
        endingBalance: cumulativeBalance,
      });
    }

    return {
      totalPrincipal: monthlyP * 12 * years,
      totalGrossProfit,
      totalAitDeducted,
      totalNetProfit,
      maturityAmount: cumulativeBalance,
      rows,
    };
  }, [dpsInstallment, dpsYears, dpsGrossRate, dpsAitRate]);

  // FDR (one-time deposit, tenure 3m/6m/1y/2y/3y/5y)
  const [fdrDeposit, setFdrDeposit] = useState('100000');
  const [fdrTenure, setFdrTenure] = useState<string>('1y');
  const [fdrRate, setFdrRate] = useState('10');
  const [fdrAit, setFdrAit] = useState('10');

  const fdrResult = useMemo(() => {
    const principal = Math.max(0, Number(fdrDeposit) || 0);
    const tenureObj = FDR_TENURES.find((t) => t.key === fdrTenure) || FDR_TENURES[2];
    const years = tenureObj.months / 12;
    const grossProfit = principal * (Math.max(0, Number(fdrRate) || 0) / 100) * years;
    const aitDeducted = grossProfit * (Math.max(0, Number(fdrAit) || 0) / 100);
    const netProfit = grossProfit - aitDeducted;
    return {
      tenureLabel: tenureObj.label,
      principal,
      grossProfit,
      aitDeducted,
      netProfit,
      maturity: principal + netProfit,
    };
  }, [fdrDeposit, fdrTenure, fdrRate, fdrAit]);

  // Monthly Profit Scheme (one-time deposit, no tenure, monthly payout)
  const [monthlyDeposit, setMonthlyDeposit] = useState('100000');
  const [monthlyRate, setMonthlyRate] = useState('10');
  const [monthlyAit, setMonthlyAit] = useState('10');

  const monthlyResult = useMemo(() => {
    const principal = Math.max(0, Number(monthlyDeposit) || 0);
    const annualGross = principal * (Math.max(0, Number(monthlyRate) || 0) / 100);
    const grossMonthly = annualGross / 12;
    const aitMonthly = grossMonthly * (Math.max(0, Number(monthlyAit) || 0) / 100);
    const netMonthly = grossMonthly - aitMonthly;
    return { principal, grossMonthly, aitMonthly, netMonthly };
  }, [monthlyDeposit, monthlyRate, monthlyAit]);

  const [pnlCategory, setPnlCategory] = useState('');
  const [pnlAmount, setPnlAmount] = useState('');
  const [pnlDesc, setPnlDesc] = useState('');

  const submitPnl = async (kind: 'commission' | 'expense') => {
    setStatusMsg(null);
    if (!isWritable) {
      setStatusMsg('Outlet subscription is expired or suspended.');
      return;
    }
    const amt = Number(pnlAmount);
    if (!pnlCategory.trim() || !(amt > 0)) {
      setStatusMsg('Category and positive amount are required.');
      return;
    }
    const table = kind === 'commission' ? 'commissions' : 'expenses';
    const col = kind === 'commission' ? 'source_category' : 'expense_category';
    const { error } = await supabase.from(table).insert({
      outlet_id: outlet.outlet_id,
      entry_date: today,
      [col]: pnlCategory.trim(),
      amount: amt,
      description: pnlDesc.trim() || null,
      created_by: user.user_id,
    });
    if (error) {
      setStatusMsg(error.message);
      return;
    }
    setPnlCategory('');
    setPnlAmount('');
    setPnlDesc('');
    await onRefresh();
  };

  const totalCommission = useMemo(
    () => commissions.reduce((s, c) => s + Number(c.amount || 0), 0),
    [commissions]
  );
  const totalExpenses = useMemo(
    () => expenses.reduce((s, e) => s + Number(e.amount || 0), 0),
    [expenses]
  );
  const netProfit = totalCommission - totalExpenses;

  const [profBankName, setProfBankName] = useState(outlet.bank_name);
  const [profEmail, setProfEmail] = useState(outlet.email_address);
  const [profBranch, setProfBranch] = useState(outlet.controlling_branch);
  const [profInitialCash, setProfInitialCash] = useState(String(outlet.initial_cash));
  const [profLowCash, setProfLowCash] = useState(String(outlet.low_cash_threshold));

  const saveOutletProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isEditor) {
      setStatusMsg('Only Editor can update outlet settings.');
      return;
    }
    const { error } = await supabase
      .from('outlets')
      .update({
        bank_name: profBankName.trim(),
        email_address: profEmail.trim(),
        controlling_branch: profBranch.trim(),
        initial_cash: Number(profInitialCash) || 0,
        low_cash_threshold: 300000,
      })
      .eq('outlet_id', outlet.outlet_id);
    if (error) {
      setStatusMsg(error.message);
      return;
    }
    setStatusMsg('Outlet profile saved.');
    await onRefresh();
  };

  const [saOutletId, setSaOutletId] = useState('');
  const [saOutletName, setSaOutletName] = useState('');
  const [saBankName, setSaBankName] = useState('');
  const [saEmail, setSaEmail] = useState('');
  const [saBranch, setSaBranch] = useState('');
  const [saDistrict, setSaDistrict] = useState('');
  const [saPhone, setSaPhone] = useState('');
  const [saAddress, setSaAddress] = useState('');
  const [saMakerCode, setSaMakerCode] = useState('');
  const [saMakerEmail, setSaMakerEmail] = useState('');
  const [saMakerPass, setSaMakerPass] = useState('');
  const [saEditorCode, setSaEditorCode] = useState('');
  const [saEditorEmail, setSaEditorEmail] = useState('');
  const [saEditorPass, setSaEditorPass] = useState('');
  const [saDeleteTarget, setSaDeleteTarget] = useState('');
  const [saDeleteConfirm, setSaDeleteConfirm] = useState('');
  const [selectedSaOutlet, setSelectedSaOutlet] = useState<OutletProfile | null>(null);
  const [selectedPlan, setSelectedPlan] = useState<'monthly' | 'yearly'>('monthly');
  const [editingOutlet, setEditingOutlet] = useState<OutletProfile | null>(null);
  const [editOutletName, setEditOutletName] = useState('');
  const [editBankName, setEditBankName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editBranch, setEditBranch] = useState('');
  const [editDistrict, setEditDistrict] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editAddress, setEditAddress] = useState('');

  const openEditOutlet = (o: OutletProfile) => {
    setEditingOutlet(o);
    setEditOutletName(o.outlet_name || '');
    setEditBankName(o.bank_name || '');
    setEditEmail(o.email_address || '');
    setEditBranch(o.controlling_branch || '');
    setEditDistrict(o.district || '');
    setEditPhone(o.phone || '');
    setEditAddress(o.address || '');
  };

  const saveEditedOutlet = async () => {
    if (!editingOutlet) return;
    setStatusMsg(null);
    const { error } = await supabase
      .from('outlets')
      .update({
        outlet_name: editOutletName.trim(),
        bank_name: editBankName.trim(),
        email_address: editEmail.trim(),
        controlling_branch: editBranch.trim(),
        district: editDistrict.trim() || null,
        phone: editPhone.trim() || null,
        address: editAddress.trim() || null,
      })
      .eq('outlet_id', editingOutlet.outlet_id);

    if (error) {
      setStatusMsg(error.message);
      return;
    }
    setStatusMsg(`Updated outlet ${editingOutlet.outlet_id}.`);
    setEditingOutlet(null);
    await onRefresh();
  };

  const invokeSuperAdmin = async (payload: Record<string, unknown>) => {
    const { data, error } = await supabase.functions.invoke('super-admin-manage', {
      body: payload,
    });
    if (error) {
      setStatusMsg(error.message);
      return null;
    }
    if (data?.error) {
      setStatusMsg(data.error);
      return null;
    }
    setStatusMsg('Super-Admin action completed.');
    await onRefresh();
    return data;
  };

  const buildEodSections = (): A4Section[] => {
    const receiveRows =
      eodReceives.length === 0
        ? [['-', '-', '-', `No customer cash receive entries on ${eodDate}`, '0', formatBDT(0)]]
        : eodReceives.map((r, idx) => [
            `#${idx + 1}`,
            r.customer_ref || '-',
            r.quick_tag,
            `${formatNoteBreakdown(r.notes)}${r.description ? ` — ${r.description}` : ''}`,
            String(r.total_notes),
            formatBDT(r.total_amount),
          ]);

    const paymentRows =
      eodPayments.length === 0
        ? [['-', '-', '-', `No customer cash payment entries on ${eodDate}`, '0', formatBDT(0)]]
        : eodPayments.map((p, idx) => [
            `#${idx + 1}`,
            p.customer_ref || '-',
            p.quick_tag,
            `${formatNoteBreakdown(p.notes)}${p.description ? ` — ${p.description}` : ''}`,
            String(p.total_notes),
            formatBDT(p.total_amount),
          ]);

    return [
      {
        heading: `CUSTOMER CASH RECEIVE DETAILS — ${eodDate} (${eodReceives.length} Entries | Total: ${formatBDT(
          eodSummary.receive
        )})`,
        headers: ['SL', 'Customer Ref / A/C', 'Service Type', 'Denominations & Remarks', 'Notes', 'Receive Amount'],
        rows: receiveRows,
      },
      {
        heading: `CUSTOMER CASH PAYMENT DETAILS — ${eodDate} (${eodPayments.length} Entries | Total: ${formatBDT(
          eodSummary.payment
        )})`,
        headers: ['SL', 'Customer Ref / A/C', 'Service Type', 'Denominations & Remarks', 'Notes', 'Payment Amount'],
        rows: paymentRows,
      },
    ];
  };

  const handlePrintEodA4 = () => {
    openA4Report(
      'END OF DAY (EOD) CUSTOMER CASH DRAWER STATEMENT',
      `Statement Date: ${eodDate} | Controlling Branch: ${outlet.controlling_branch || '-'} | Status: ${varianceLabel}`,
      [
        { label: 'Opening Cash (Prev Day Ending)', value: formatBDT(eodSummary.opening) },
        { label: 'Total Cash Receive (+)', value: formatBDT(eodSummary.receive) },
        { label: 'Total Cash Payment (-)', value: formatBDT(eodSummary.payment) },
        { label: 'End-of-Day Closing Balance', value: formatBDT(eodSummary.closing) },
        ...(isEodToday && parsedActual !== null && !Number.isNaN(parsedActual)
          ? [{ label: 'Actual Physical Counted', value: formatBDT(parsedActual) }]
          : []),
        { label: 'Variance Status', value: varianceLabel },
      ],
      buildEodSections(),
      true
    );
  };

  const tabButtonStyle = (active: boolean): React.CSSProperties => ({
    padding: '7px 13px',
    fontWeight: active ? 800 : 500,
    background: active ? '#1d4ed8' : '#ffffff',
    color: active ? '#ffffff' : '#111827',
    border: active ? '2px solid #1e3a8a' : '1px solid #9ca3af',
    borderRadius: 5,
    cursor: 'pointer',
    boxShadow: active ? '0 0 0 2px #bfdbfe' : 'none',
  });

  const getExpiryInfo = () => {
    const rawExpiry =
      (outlet as any)?.subscription_expires_at ||
      (outlet as any)?.subscription_end_date ||
      (outlet as any)?.expiry_date ||
      "";
    if (!rawExpiry) return { rawExpiry: "", dateStr: "Not set", daysLeft: null as number | null };
    const dateStr = String(rawExpiry).slice(0, 10);
    const todayDhaka = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());
    const nowDhaka = new Date(todayDhaka + "T00:00:00+06:00");
    const expDate = new Date(dateStr + "T00:00:00+06:00");
    if (Number.isNaN(expDate.getTime())) return { rawExpiry, dateStr, daysLeft: null as number | null };
    const daysLeft = Math.ceil((expDate.getTime() - nowDhaka.getTime()) / (1000 * 60 * 60 * 24));
    return { rawExpiry, dateStr, daysLeft };
  };

  const effectiveOutletStatus = getOutletEffectiveStatus(outlet);
  if (!isSuperAdmin && (!isWritable || effectiveOutletStatus !== 'ACTIVE')) {
    return (
      <div style={{ padding: 24 }}>
        <div style={{ background: '#fef2f2', border: '2px solid #dc2626', color: '#dc2626', borderRadius: 8, padding: '16px 18px', fontWeight: 700, fontSize: 15 }}>
          Outlet trial/subscription expired or outlet suspended — write & edit operations are locked. Contact Super-Admin to renew subscription.
        </div>
      </div>
    );
  }
  return (
    <div style={{ padding: 18 }}>
      {(() => {
        const { dateStr, daysLeft } = getExpiryInfo();
        if (daysLeft === null || daysLeft > 1) return null;
        return (
          <div
            className="no-print"
            style={{
              background: "#fef2f2",
              border: "2px solid #dc2626",
              color: "#dc2626",
              borderRadius: 8,
              padding: "10px 14px",
              marginBottom: 14,
              fontWeight: 700,
            }}
          >
            {daysLeft < 0
              ? `Subscription expired on ${dateStr}. Please renew immediately.`
              : daysLeft === 0
                ? `Subscription expires TODAY (${dateStr}). Please renew immediately.`
                : `Subscription expires TOMORROW (${dateStr}). Please renew to avoid interruption.`}
          </div>
        );
      })()}
      {!isSuperAdmin && (
        <>
          <div
            className="no-print"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: 12,
              marginBottom: 14,
            }}
          >
            <div style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: 12, background: '#fff' }}>
              <div style={{ fontSize: 12, color: '#4b5563' }}>Current Drawer Cash</div>
              <div style={{ fontSize: '1.3rem', fontWeight: 700 }}>{formatBDT(currentDrawerCash)}</div>
              {outlet.low_cash_threshold > 0 && currentDrawerCash <= outlet.low_cash_threshold && (
                <div style={{ fontSize: 12, color: '#b91c1c', fontWeight: 600 }}>Low Cash Alert</div>
              )}
            </div>
            <div style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: 12, background: '#fff' }}>
              <div style={{ fontSize: 12, color: '#4b5563' }}>Today&apos;s Net Cash Flow (In - Out)</div>
              <div style={{ fontSize: '1.3rem', fontWeight: 700 }}>{formatBDT(todayNetCashFlow)}</div>
            </div>
            <div role="button" tabIndex={0} onClick={() => { window.dispatchEvent(new CustomEvent('agent-navigate-tab', { detail: 'todo_task' })); }} style={{ cursor: 'pointer', border: '1px solid #d1d5db', borderRadius: 6, padding: 12, background: '#fff' }}>
              <div style={{ fontSize: 12, color: '#4b5563' }}>Pending To Do Tasks</div>
              <div style={{ fontSize: '1.3rem', fontWeight: 700 }}>{pendingTaskCount}</div>
            </div>
          </div>

          <div
            className="no-print"
            style={{
              border: '1px solid #fca5a5',
              borderRadius: 6,
              padding: 10,
              marginBottom: 16,
              background: '#fef2f2',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ fontSize: '1rem', fontWeight: 700, color: '#b91c1c' }}>
                Large Withdrawal Pre-Booking (Advance Reminder Only):
              </div>
              <button
                type="button"
                disabled={!isWritable}
                onClick={() => startAddOrEditBooking()}
                style={tabButtonStyle(showBookingForm)}
              >
                Add / Edit
              </button>
            </div>

            {bookings.length === 0 ? (
              <div style={{ fontSize: '0.95rem', color: '#b91c1c', marginTop: 6 }}>
                No upcoming large withdrawal bookings.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
                {bookings.map((b) => (
                  <div
                    key={b.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '6px 10px',
                      background: '#ffffff',
                      border: '1px solid #fecaca',
                      borderRadius: 4,
                      color: '#b91c1c',
                      fontSize: '0.95rem',
                      fontWeight: 600,
                    }}
                  >
                    <span>
                      {b.customer_name} ({b.mobile_number}) - {formatBDT(b.amount)} on {b.expected_date}
                    </span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button type="button" onClick={() => startAddOrEditBooking(b)}>
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={!isWritable}
                        onClick={() => completeAndDeleteBooking(b.id)}
                        style={{
                          background: '#b91c1c',
                          color: '#ffffff',
                          border: '1px solid #991b1b',
                          borderRadius: 4,
                          padding: '3px 10px',
                          cursor: 'pointer',
                        }}
                      >
                        Done
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {showBookingForm && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1.5fr 1.2fr 1fr 1fr auto',
                  gap: 8,
                  marginTop: 10,
                }}
              >
                <input
                  placeholder="Customer Name *"
                  value={bookingName}
                  onChange={(e) => setBookingName(e.target.value)}
                />
                <input
                  placeholder="Mobile Number *"
                  value={bookingMobile}
                  onChange={(e) => setBookingMobile(e.target.value)}
                />
                <input
                  type="date"
                  value={bookingDate}
                  onChange={(e) => setBookingDate(e.target.value)}
                />
                <input
                  type="number"
                  placeholder="Amount (BDT) *"
                  value={bookingAmount}
                  onChange={(e) => setBookingAmount(e.target.value)}
                />
                <button type="button" onClick={saveLargeBooking}>
                  {editingBookingId ? 'Update Booking' : 'Save Booking'}
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {statusMsg && (
        <div
          className="no-print"
          style={{
            padding: 10,
            marginBottom: 12,
            borderRadius: 6,
            background: '#eff6ff',
            border: '1px solid #93c5fd',
            color: '#1e3a8a',
          }}
        >
          {statusMsg}
        </div>
      )}

      {dupWarning && (
        <div
          className="no-print"
          style={{
            padding: 10,
            marginBottom: 12,
            borderRadius: 6,
            background: '#fef3c7',
            border: '1px solid #f59e0b',
            color: '#92400e',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <span>{dupWarning}</span>
          <button
            type="button"
            onClick={() => {
              if (page === 'cash_receive') submitCashTx('receive', true);
              else if (page === 'cash_payment') submitCashTx('payment', true);
              else if (page === 'todo_task') submitTodoTask(true);
            }}
          >
            Confirm Save Anyway
          </button>
        </div>
      )}

      {(page === 'cash_receive' || page === 'cash_payment') && (
        <section className="no-print">
          <h2>{page === 'cash_receive' ? 'Cash Receive' : 'Cash Payment'}</h2>
          <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
            {(page === 'cash_receive' ? CASH_RECEIVE_TAGS : CASH_PAYMENT_TAGS).map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setCashTag(tag)}
                style={tabButtonStyle(cashTag === tag)}
              >
                {tag}
              </button>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10, marginBottom: 12 }}>
            <input
              placeholder="Customer Ref / Mobile Number"
              value={customerRef}
              onChange={(e) => setCustomerRef(e.target.value)} list="cash-ref-suggestions"/>
<datalist id="cash-ref-suggestions">
  {Array.from(new Set(
    [...(receives || []), ...(payments || [])]
      .flatMap((r: any) => [r.customer_ref, r.customerRef, r.mobile_number, r.mobile, r.phone])
      .filter(Boolean)
  )).slice(0, 100).map((val: string) => (
    <option key={val} value={val} />
  ))}
</datalist>
            <input
              placeholder="Name / Description"
              value={cashDesc}
              onChange={(e) => setCashDesc(e.target.value)} list="cash-desc-suggestions"/>
<datalist id="cash-desc-suggestions">
  {Array.from(new Set(
    [...(receives || []), ...(payments || [])]
      .flatMap((r: any) => [r.customer_name, r.name, r.description])
      .filter(Boolean)
  )).slice(0, 100).map((val: string) => (
    <option key={val} value={val} />
  ))}
</datalist>
          </div>

          <DenominationGrid notes={cashNotes} onChange={setCashNotes} disabled={!isWritable} />

          <div style={{ marginTop: 12, display: 'flex', gap: 10 }}>
            <button
              type="button"
              disabled={!isWritable}
              onClick={() => submitCashTx(page === 'cash_receive' ? 'receive' : 'payment')}
              style={tabButtonStyle(true)}
            >
              Save
            </button>
          </div>

          <h3 style={{ marginTop: 22 }}>Recent Cash Entries</h3>
          <table width="100%" cellPadding={8} style={{ borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ background: '#f3f4f6', textAlign: 'left' }}>
                <th>Date</th>
                <th>Tag</th>
                <th>Ref</th>
                <th>Notes</th>
                <th>Amount</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {(page === 'cash_receive' ? receives : payments).map((row) => {
                const canEditSameDay = isEditor && row.tx_date === today && isWritable;
                return (
                  <tr key={row.id} style={{ borderBottom: '1px solid #e5e7eb' }}>
                    <td>{row.tx_date}</td>
                    <td>{row.quick_tag}</td>
                    <td>{row.customer_ref || '-'}</td>
                    <td>{row.total_notes}</td>
                    <td>{formatBDT(row.total_amount)}</td>
                    <td style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        onClick={() =>
                          openA5Slip(
                            page === 'cash_receive' ? 'CASH RECEIVE RECEIPT' : 'CASH PAYMENT RECEIPT',
                            row.id.slice(0, 8).toUpperCase(),
                            row.tx_date,
                            [
                              { label: 'Type', value: row.quick_tag },
                              { label: 'Customer Ref', value: row.customer_ref || '-' },
                              { label: 'Denominations', value: formatNoteBreakdown(row.notes) },
                              { label: 'Total Notes', value: String(row.total_notes) },
                              { label: 'Total Amount', value: formatBDT(row.total_amount) },
                              { label: 'Remarks', value: row.description || '-' },
                            ]
                          )
                        }
                      >
                        Print A5
                      </button>
                      {canEditSameDay && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCashId(row.id);
                            setCashNotes({ ...row.notes });
                            setCashDesc(row.description || '');
                          }}
                        >
                          Edit Today
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {editingCashId && (
            <div style={{ marginTop: 14, padding: 12, border: '1px solid #f59e0b', borderRadius: 6 }}>
              <strong>Same-Day Editor Correction (Mandatory Edit Reason)</strong>
              <DenominationGrid notes={cashNotes} onChange={setCashNotes} />
              <input
                placeholder="Mandatory Edit Reason *"
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                style={{ width: '100%', marginTop: 8, padding: 6 }}
              />
              <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => {
                    const target = (page === 'cash_receive' ? receives : payments).find(
                      (r) => r.id === editingCashId
                    );
                    if (target) saveSameDayCashEdit(page === 'cash_receive' ? 'receive' : 'payment', target);
                  }}
                >
                  Save Edit
                </button>
                <button type="button" onClick={() => setEditingCashId(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {page === 'eod_drawer' && (
        <section className="no-print">
          <h2>EOD Cash Drawer (Date-Wise Customer Receive &amp; Payment Statement)</h2>
          <div
            style={{
              padding: 10,
              marginBottom: 12,
              background: '#fef2f2',
              border: '1px solid #fca5a5',
              borderRadius: 6,
              fontSize: 13,
            }}
          >
            Opening cash is chained from the previous day&apos;s ending balance. Any prior day can be selected
            and printed on <strong>A4</strong>.
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              marginBottom: 14,
              padding: 10,
              background: '#ffffff',
              border: '1px solid #d1d5db',
              borderRadius: 6,
              flexWrap: 'wrap',
            }}
          >
            <label style={{ fontWeight: 600 }}>
              Select EOD Date:{' '}
              <input
                type="date"
                max={today}
                value={eodDate}
                onChange={(e) => e.target.value && setEodDate(e.target.value)}
              />
            </label>
            {availableEodDates.slice(0, 7).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setEodDate(d)}
                style={tabButtonStyle(eodDate === d)}
              >
                {d === today ? `Today (${d})` : d}
              </button>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: 14 }}>
            <div>
              Opening Cash ({eodDate}): <strong>{formatBDT(eodSummary.opening)}</strong>
            </div>
            <div>
              Total Cash Receive: <strong>{formatBDT(eodSummary.receive)}</strong>
            </div>
            <div>
              Total Cash Payment: <strong>{formatBDT(eodSummary.payment)}</strong>
            </div>
            <div>
              End-of-Day Balance: <strong>{formatBDT(eodSummary.closing)}</strong>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18, flexWrap: 'wrap' }}>
            {isEodToday && (
              <>
                <label>
                  Actual Physical Cash Counted (BDT):{' '}
                  <input
                    type="number"
                    value={actualPhysicalCash}
                    onChange={(e) => setActualPhysicalCash(e.target.value)}
                  />
                </label>
                <span style={{ fontWeight: 700 }}>Status: {varianceLabel}</span>
              </>
            )}
            <button type="button" onClick={handlePrintEodA4} style={tabButtonStyle(true)}>
              Print A4 EOD Report ({eodDate})
            </button>
          </div>

          <h3>
            Customer Cash Receive Details — {eodDate} ({eodReceives.length} Entries)
          </h3>
          <table width="100%" cellPadding={8} style={{ borderCollapse: 'collapse', marginBottom: 20, fontSize: 13 }}>
            <thead>
              <tr style={{ background: '#f3f4f6', textAlign: 'left' }}>
                <th>Customer Ref / A/C</th>
                <th>Service Type</th>
                <th>Denominations</th>
                <th>Remarks</th>
                <th style={{ textAlign: 'right' }}>Notes</th>
                <th style={{ textAlign: 'right' }}>Receive Amount</th>
              </tr>
            </thead>
            <tbody>
              {eodReceives.length === 0 ? (
                <tr>
                  <td colSpan={6}>No customer cash receive entries on {eodDate}.</td>
                </tr>
              ) : (
                eodReceives.map((r) => (
                  <tr key={r.id} style={{ borderBottom: '1px solid #e5e7eb' }}>
                    <td>
                      <strong>{r.customer_ref || '-'}</strong>
                    </td>
                    <td>{r.quick_tag}</td>
                    <td>{formatNoteBreakdown(r.notes)}</td>
                    <td>{r.description || '-'}</td>
                    <td style={{ textAlign: 'right' }}>{r.total_notes}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatBDT(r.total_amount)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          <h3>
            Customer Cash Payment Details — {eodDate} ({eodPayments.length} Entries)
          </h3>
          <table width="100%" cellPadding={8} style={{ borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ background: '#f3f4f6', textAlign: 'left' }}>
                <th>Customer Ref / A/C</th>
                <th>Service Type</th>
                <th>Denominations</th>
                <th>Remarks</th>
                <th style={{ textAlign: 'right' }}>Notes</th>
                <th style={{ textAlign: 'right' }}>Payment Amount</th>
              </tr>
            </thead>
            <tbody>
              {eodPayments.length === 0 ? (
                <tr>
                  <td colSpan={6}>No customer cash payment entries on {eodDate}.</td>
                </tr>
              ) : (
                eodPayments.map((p) => (
                  <tr key={p.id} style={{ borderBottom: '1px solid #e5e7eb' }}>
                    <td>
                      <strong>{p.customer_ref || '-'}</strong>
                    </td>
                    <td>{p.quick_tag}</td>
                    <td>{formatNoteBreakdown(p.notes)}</td>
                    <td>{p.description || '-'}</td>
                    <td style={{ textAlign: 'right' }}>{p.total_notes}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatBDT(p.total_amount)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {page === 'todo_task' && (
        <section className="no-print">
          <h2>To Do Task Queue</h2>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
            {TODO_SERVICE_TYPES.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setSelectedServiceTab(st)}
                style={tabButtonStyle(selectedServiceTab === st)}
              >
                {st}
              </button>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 10 }}>
            <input value={selectedServiceTab} readOnly aria-label="Service Type" />
            <input
              placeholder="Customer Name *"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
            />
            <input
              placeholder="Mobile Number *"
              value={mobileNumber}
              onChange={(e) => setMobileNumber(e.target.value)}
            />
            <input
              placeholder="Name / Description"
              value={taskDesc}
              onChange={(e) => setTaskDesc(e.target.value)} list="cash-desc-suggestions"/>
          </div>

          {selectedServiceTab === 'Clearing Cheque' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 10 }}>
              <input
                type="number"
                placeholder="Cheque Amount (BDT)"
                value={chequeAmount}
                onChange={(e) => setChequeAmount(e.target.value)}
              />
              <input
                placeholder="Bank Name"
                value={chequeBankName}
                onChange={(e) => setChequeBankName(e.target.value)}
              />
              <input
                placeholder="Cheque No"
                value={chequeNo}
                onChange={(e) => setChequeNo(e.target.value)}
              />
              <input
                type="date"
                value={chequeDate}
                onChange={(e) => setChequeDate(e.target.value)}
              />
            </div>
          )}

          {selectedServiceTab === 'New Account Open' && (
            <div style={{ marginBottom: 10 }}>
              <input
                type="number"
                placeholder="Initial Deposit (BDT)"
                value={initialDeposit}
                onChange={(e) => setInitialDeposit(e.target.value)}
              />
            </div>
          )}

          <button type="button" disabled={!isWritable} onClick={() => submitTodoTask()} style={tabButtonStyle(true)}>
            Save Task
          </button>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 18, marginBottom: 10 }}>
            {(['all', 'pending', 'done'] as const).map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => setTaskStatusChip(chip)}
                style={tabButtonStyle(taskStatusChip === chip)}
              >
                {chip.toUpperCase()}
              </button>
            ))}
            <input
              placeholder="Search customer, mobile, cheque no..."
              value={taskSearch}
              onChange={(e) => setTaskSearch(e.target.value)}
              style={{ marginLeft: 'auto', minWidth: 220 }}
            />
          </div>

          <table width="100%" cellPadding={8} style={{ borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ background: '#f3f4f6', textAlign: 'left' }}>
                <th>Service Type</th>
                <th>Customer</th>
                <th>Mobile</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredTasks.map((t) => {
                const isExp = !!expandedTaskIds[t.id];
                const hasExtra =
                  t.service_type === 'Clearing Cheque' || t.service_type === 'New Account Open';
                return (
                  <React.Fragment key={t.id}>
                    <tr style={{ borderBottom: '1px solid #e5e7eb' }}>
                      <td>{t.service_type}</td>
                      <td>{t.customer_name}</td>
                      <td>{t.mobile_number}</td>
                      <td>{t.status.toUpperCase()}</td>
                      <td style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          onClick={() =>
                            openA5Slip('SERVICE TOKEN SLIP', t.id.slice(0, 8).toUpperCase(), t.task_date, [
                              { label: 'Service Type', value: t.service_type },
                              { label: 'Customer', value: t.customer_name },
                              { label: 'Mobile', value: t.mobile_number },
                              { label: 'Status', value: t.status.toUpperCase() },
                            ])
                          }
                        >
                          Print Token
                        </button>
                        {hasExtra && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedTaskIds((prev) => ({ ...prev, [t.id]: !prev[t.id] }))
                            }
                          >
                            {isExp ? 'Hide Details' : 'Details'}
                          </button>
                        )}
                        {isEditor && (
                          <button type="button" onClick={() => toggleTaskDone(t)}>
                            {t.status === 'pending' ? 'Mark DONE' : 'Re-open'}
                          </button>
                        )}
                      </td>
                    </tr>
                    {isExp && hasExtra && (
                      <tr style={{ background: '#f9fafb' }}>
                        <td colSpan={5} style={{ fontSize: 13 }}>
                          {t.service_type === 'Clearing Cheque' && (
                            <span>
                              Cheque Amount: <strong>{formatBDT(t.cheque_amount || 0)}</strong> | Bank:{' '}
                              <strong>{t.cheque_bank_name || '-'}</strong> | Cheque No:{' '}
                              <strong>{t.cheque_no || '-'}</strong> | Cheque Date:{' '}
                              <strong>{t.cheque_date || '-'}</strong>
                            </span>
                          )}
                          {t.service_type === 'New Account Open' && (
                            <span>
                              Initial Deposit: <strong>{formatBDT(t.initial_deposit || 0)}</strong>
                            </span>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      {page === 'calculators' && (
        <section className="no-print">
          <h2>DPS, FDR &amp; Monthly Profit Calculators</h2>
          <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setCalcTab('dps')} style={tabButtonStyle(calcTab === 'dps')}>
              DPS Calculator
            </button>
            <button type="button" onClick={() => setCalcTab('fdr')} style={tabButtonStyle(calcTab === 'fdr')}>
              FDR Calculator
            </button>
            <button
              type="button"
              onClick={() => setCalcTab('monthly')}
              style={tabButtonStyle(calcTab === 'monthly')}
            >
              Monthly Profit
            </button>
          </div>

          {calcTab === 'dps' && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 12 }}>
                <label>
                  Monthly Installment (BDT)
                  <input
                    type="number"
                    value={dpsInstallment}
                    onChange={(e) => setDpsInstallment(e.target.value)}
                    style={{ width: '100%' }}
                  />
                </label>
                <label>
                  Tenure (Years)
                  <input
                    type="number"
                    value={dpsYears}
                    onChange={(e) => setDpsYears(e.target.value)}
                    style={{ width: '100%' }}
                  />
                </label>
                <label>
                  Gross Annual Profit Rate (%)
                  <input
                    type="number"
                    step="0.1"
                    value={dpsGrossRate}
                    onChange={(e) => setDpsGrossRate(e.target.value)}
                    style={{ width: '100%' }}
                  />
                </label>
                <label>
                  AIT Deduction Rate (%)
                  <input
                    type="number"
                    step="0.1"
                    value={dpsAitRate}
                    onChange={(e) => setDpsAitRate(e.target.value)}
                    style={{ width: '100%' }}
                  />
                </label>
              </div>

              <div style={{ marginBottom: 12 }}>
                <strong>Total Principal:</strong> {formatBDT(dpsSchedule.totalPrincipal)} |{' '}
                <strong>Gross Profit:</strong> {formatBDT(dpsSchedule.totalGrossProfit)} |{' '}
                <strong>AIT Deducted:</strong> {formatBDT(dpsSchedule.totalAitDeducted)} |{' '}
                <strong>Net Profit:</strong> {formatBDT(dpsSchedule.totalNetProfit)} |{' '}
                <strong>Maturity Value:</strong> {formatBDT(dpsSchedule.maturityAmount)}
              </div>

              <button
                type="button"
                onClick={() =>
                  openA4Report(
                    'DPS QUOTATION SCHEDULE (MONTH-WEIGHTED)',
                    `Gross Rate: ${dpsGrossRate}% | AIT: ${dpsAitRate}%`,
                    [
                      { label: 'Total Principal', value: formatBDT(dpsSchedule.totalPrincipal) },
                      { label: 'Total AIT Deducted', value: formatBDT(dpsSchedule.totalAitDeducted) },
                      { label: 'Total Net Profit', value: formatBDT(dpsSchedule.totalNetProfit) },
                      { label: 'Maturity Value', value: formatBDT(dpsSchedule.maturityAmount) },
                    ],
                    [
                      {
                        headers: [
                          'Year',
                          'Principal So Far',
                          'Gross Profit',
                          'AIT Deducted',
                          'Net Profit',
                          'Ending Balance',
                        ],
                        rows: dpsSchedule.rows.map((r) => [
                          `Year ${r.year}`,
                          formatBDT(r.principalSoFar),
                          formatBDT(r.grossProfit),
                          formatBDT(r.aitDeducted),
                          formatBDT(r.netProfit),
                          formatBDT(r.endingBalance),
                        ]),
                      },
                    ]
                  )
                }
              >
                Print A4 Quote
              </button>
            </>
          )}

          {calcTab === 'fdr' && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 12 }}>
                <label>
                  One-Time Initial Deposit (BDT)
                  <input
                    type="number"
                    value={fdrDeposit}
                    onChange={(e) => setFdrDeposit(e.target.value)}
                    style={{ width: '100%' }}
                  />
                </label>
                <label>
                  Tenure
                  <select
                    value={fdrTenure}
                    onChange={(e) => setFdrTenure(e.target.value)}
                    style={{ width: '100%', padding: 4 }}
                  >
                    {FDR_TENURES.map((t) => (
                      <option key={t.key} value={t.key}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Annual Profit Rate (%)
                  <input
                    type="number"
                    step="0.1"
                    value={fdrRate}
                    onChange={(e) => setFdrRate(e.target.value)}
                    style={{ width: '100%' }}
                  />
                </label>
                <label>
                  AIT Deduction Rate (%)
                  <input
                    type="number"
                    step="0.1"
                    value={fdrAit}
                    onChange={(e) => setFdrAit(e.target.value)}
                    style={{ width: '100%' }}
                  />
                </label>
              </div>
              <div style={{ marginBottom: 12 }}>
                <strong>Tenure:</strong> {fdrResult.tenureLabel} | <strong>Deposit:</strong>{' '}
                {formatBDT(fdrResult.principal)} | <strong>Gross Profit:</strong> {formatBDT(fdrResult.grossProfit)}{' '}
                | <strong>AIT:</strong> {formatBDT(fdrResult.aitDeducted)} | <strong>Net Profit:</strong>{' '}
                {formatBDT(fdrResult.netProfit)} | <strong>Maturity:</strong> {formatBDT(fdrResult.maturity)}
              </div>
            </>
          )}

          {calcTab === 'monthly' && (
            <>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 12 }}>
                <label>
                  One-Time Deposit (BDT)
                  <input
                    type="number"
                    value={monthlyDeposit}
                    onChange={(e) => setMonthlyDeposit(e.target.value)}
                    style={{ width: '100%' }}
                  />
                </label>
                <label>
                  Annual Profit Rate (%)
                  <input
                    type="number"
                    step="0.1"
                    value={monthlyRate}
                    onChange={(e) => setMonthlyRate(e.target.value)}
                    style={{ width: '100%' }}
                  />
                </label>
                <label>
                  AIT Deduction Rate (%)
                  <input
                    type="number"
                    step="0.1"
                    value={monthlyAit}
                    onChange={(e) => setMonthlyAit(e.target.value)}
                    style={{ width: '100%' }}
                  />
                </label>
              </div>
              <div style={{ marginBottom: 12 }}>
                <strong>Gross Monthly Profit:</strong> {formatBDT(monthlyResult.grossMonthly)} |{' '}
                <strong>Monthly AIT:</strong> {formatBDT(monthlyResult.aitMonthly)} |{' '}
                <strong>Net Monthly Profit:</strong> {formatBDT(monthlyResult.netMonthly)}
              </div>
            </>
          )}
        </section>
      )}

      {(page === 'commissions' || page === 'expenses') && (
        <section className="no-print">
          <h2>{page === 'commissions' ? 'Commission / Income' : 'Operational Expenses'}</h2>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 2fr auto', gap: 8, marginBottom: 12 }}>
            <input
              placeholder={page === 'commissions' ? 'Commission Source' : 'Expense Category'}
              value={pnlCategory}
              onChange={(e) => setPnlCategory(e.target.value)}
            />
            <input
              type="number"
              placeholder="Amount (BDT)"
              value={pnlAmount}
              onChange={(e) => setPnlAmount(e.target.value)}
            />
            <input
              placeholder="Name / Description"
              value={pnlDesc}
              onChange={(e) => setPnlDesc(e.target.value)} list="cash-desc-suggestions"/>
            <button
              type="button"
              disabled={!isWritable}
              onClick={() => submitPnl(page === 'commissions' ? 'commission' : 'expense')}
              style={tabButtonStyle(true)}
            >
              Save
            </button>
          </div>

          <table width="100%" cellPadding={8} style={{ borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ background: '#f3f4f6', textAlign: 'left' }}>
                <th>Date</th>
                <th>Category</th>
                <th>Amount</th>
                <th>Description</th>
              </tr>
            </thead>
            <tbody>
              {(page === 'commissions' ? commissions : expenses).map((item) => (
                <tr key={item.id} style={{ borderBottom: '1px solid #e5e7eb' }}>
                  <td>{item.entry_date}</td>
                  <td>{item.category}</td>
                  <td>{formatBDT(item.amount)}</td>
                  <td>{item.description || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {page === 'monthly_pnl' && (
        <section className="no-print">
          <h2>Monthly Profit &amp; Loss Statement</h2>
          <p>
            Total Commission / Income: <strong>{formatBDT(totalCommission)}</strong> | Total Operational
            Expenses: <strong>{formatBDT(totalExpenses)}</strong> | Net Profit:{' '}
            <strong>{formatBDT(netProfit)}</strong>
          </p>
          <button
            type="button"
            style={tabButtonStyle(true)}
            onClick={() =>
              openA4Report(
                'MONTHLY PROFIT & LOSS STATEMENT',
                `Period Ending: ${today}`,
                [
                  { label: 'Total Commission / Income', value: formatBDT(totalCommission) },
                  { label: 'Total Operational Expenses', value: formatBDT(totalExpenses) },
                  { label: 'Net Profit', value: formatBDT(netProfit) },
                ],
                [
                  {
                    headers: ['Type', 'Date', 'Category', 'Amount'],
                    rows: [
                      ...commissions.map((c) => ['Commission', c.entry_date, c.category, formatBDT(c.amount)]),
                      ...expenses.map((e) => ['Expense', e.entry_date, e.category, formatBDT(e.amount)]),
                    ],
                  },
                ]
              )
            }
          >
            Print A4 P&amp;L Report
          </button>
        </section>
      )}

      {page === 'profile' && (
        <section className="no-print">
          <h2>Outlet &amp; User Profile</h2>
          <form onSubmit={saveOutletProfile} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label>
              Outlet ID
              <input value={outlet.outlet_id} readOnly style={{ width: '100%' }} />
            </label>
            <label>
              Outlet Name
              <input value={outlet.outlet_name} readOnly style={{ width: '100%' }} />
            </label>
            <label>
              Bank Name
              <input
                value={profBankName}
                onChange={(e) => setProfBankName(e.target.value)}
                style={{ width: '100%' }}
              />
            </label>
            <label>
              Email Address
              <input
                value={profEmail}
                onChange={(e) => setProfEmail(e.target.value)}
                style={{ width: '100%' }}
              />
            </label>
            <label>
              Controlling Branch
              <input
                value={profBranch}
                onChange={(e) => setProfBranch(e.target.value)}
                style={{ width: '100%' }}
              />
            </label>
            <label>
              Day-1 Opening Cash (BDT)
              <input
                type="number"
                value={profInitialCash}
                onChange={(e) => setProfInitialCash(e.target.value)}
                style={{ width: '100%' }}
              />
            </label>
            <label>
              Low-Cash Alert Threshold (BDT)
              <input
                type="number"
                value={profLowCash}
                onChange={(e) => setProfLowCash(e.target.value)}
                style={{ width: '100%' }}
              />
            </label>
            <div style={{ alignSelf: 'end' }}>
              <button type="submit" disabled={!isEditor} style={tabButtonStyle(true)}>
                Save Outlet Profile
              </button>
            </div>
          </form>
        </section>
      )}

      {page === 'super_admin' && isSuperAdmin && (
        <section className="no-print">
          <h2>Super-Admin Provisioning &amp; Management</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 12 }}>
            <input
              placeholder="Outlet ID (e.g., AG1042)"
              value={saOutletId}
              onChange={(e) => setSaOutletId(e.target.value)}
            />
            <input
              placeholder="Outlet Name"
              value={saOutletName}
              onChange={(e) => setSaOutletName(e.target.value)}
            />
            <input
              placeholder="Bank Name"
              value={saBankName}
              onChange={(e) => setSaBankName(e.target.value)}
            />
            <input
              placeholder="Email Address"
              value={saEmail}
              onChange={(e) => setSaEmail(e.target.value)}
            />
            <input
              placeholder="Controlling Branch"
              value={saBranch}
              onChange={(e) => setSaBranch(e.target.value)}
            />
            <input
              placeholder="District"
              value={saDistrict}
              onChange={(e) => setSaDistrict(e.target.value)}
            />
            <input
              placeholder="Phone"
              value={saPhone}
              onChange={(e) => setSaPhone(e.target.value)}
            />
            <input
              placeholder="Address"
              value={saAddress}
              onChange={(e) => setSaAddress(e.target.value)}
            />
            <input
              placeholder="Maker Login Code"
              value={saMakerCode}
              onChange={(e) => setSaMakerCode(e.target.value)}
            />
            <input
              placeholder="Maker Auth Email"
              value={saMakerEmail}
              onChange={(e) => setSaMakerEmail(e.target.value)}
            />
            <input
              type="password"
              placeholder="Maker Password"
              value={saMakerPass}
              onChange={(e) => setSaMakerPass(e.target.value)}
            />
            <input
              placeholder="Editor Login Code"
              value={saEditorCode}
              onChange={(e) => setSaEditorCode(e.target.value)}
            />
            <input
              placeholder="Editor Auth Email"
              value={saEditorEmail}
              onChange={(e) => setSaEditorEmail(e.target.value)}
            />
            <input
              type="password"
              placeholder="Editor Password"
              value={saEditorPass}
              onChange={(e) => setSaEditorPass(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', gap: 8, marginBottom: 18 }}>
            <button
              type="button"
              style={tabButtonStyle(true)}
              onClick={() =>
                invokeSuperAdmin({
                  action: 'create_outlet',
                  outlet_id: saOutletId,
                  outlet_name: saOutletName,
                  bank_name: saBankName,
                  email_address: saEmail,
                  controlling_branch: saBranch,
                  district: saDistrict,
                  phone: saPhone,
                  address: saAddress,
                  maker_login_code: saMakerCode,
                  maker_email: saMakerEmail,
                  maker_password: saMakerPass,
                  maker_name: `${saMakerCode} Maker`,
                  editor_login_code: saEditorCode,
                  editor_email: saEditorEmail,
                  editor_password: saEditorPass,
                  editor_name: `${saEditorCode} Editor`,
                })
              }
            >
              Create Outlet (7-Day Trial)
            </button>
          </div>

          {selectedSaOutlet && (
            <div
              style={{
                padding: 12,
                marginBottom: 16,
                border: '1px solid #2563eb',
                borderRadius: 6,
                background: '#eff6ff',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                <strong>
                  Manage Subscription: {selectedSaOutlet.outlet_name} ({selectedSaOutlet.outlet_id})
                </strong>
                <button type="button" onClick={() => setSelectedSaOutlet(null)}>
                  Close
                </button>
              </div>
              <div style={{ fontSize: 13, marginBottom: 10 }}>
                Current Plan: <strong>{selectedSaOutlet.subscription_plan.toUpperCase()}</strong> | Status:{' '}
                <strong>{selectedSaOutlet.status.toUpperCase()}</strong> | Expires:{' '}
                <strong>{new Date(selectedSaOutlet.subscription_expires_at).toLocaleDateString()}</strong>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <label>
                  Select Subscription Plan:{' '}
                  <select
                    value={selectedPlan}
                    onChange={(e) => setSelectedPlan(e.target.value as 'monthly' | 'yearly')}
                    style={{ padding: 6 }}
                  >
                    <option value="monthly">1-Month Subscription</option>
                    <option value="yearly">1-Year Subscription</option>
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() =>
                    invokeSuperAdmin({
                      action: 'extend_subscription',
                      outlet_id: selectedSaOutlet.outlet_id,
                      plan: selectedPlan,
                    })
                  }
                >
                  Apply Subscription
                </button>
                <button
                  type="button"
                  onClick={() =>
                    invokeSuperAdmin({
                      action: 'toggle_outlet_status',
                      outlet_id: selectedSaOutlet.outlet_id,
                      status: selectedSaOutlet.status === 'active' ? 'suspended' : 'active',
                    })
                  }
                >
                  {selectedSaOutlet.status === 'active' ? 'Suspend Outlet' : 'Activate Outlet'}
                </button>
              </div>
            </div>
          )}

                    {editingOutlet && (
            <div style={{ padding: 12, marginBottom: 16, border: '1px solid #0f766e', borderRadius: 6, background: '#f0fdfa' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                <strong>Edit Outlet Details: {editingOutlet.outlet_id}</strong>
                <button type="button" onClick={() => setEditingOutlet(null)}>Cancel</button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 10 }}>
                <input placeholder="Outlet Name" value={editOutletName} onChange={(e) => setEditOutletName(e.target.value)} />
                <input placeholder="Bank Name" value={editBankName} onChange={(e) => setEditBankName(e.target.value)} />
                <input placeholder="Email Address" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} />
                <input placeholder="Controlling Branch" value={editBranch} onChange={(e) => setEditBranch(e.target.value)} />
                <input placeholder="District" value={editDistrict} onChange={(e) => setEditDistrict(e.target.value)} />
                <input placeholder="Phone / Mobile" value={editPhone} onChange={(e) => setEditPhone(e.target.value)} />
                <input placeholder="Address" value={editAddress} onChange={(e) => setEditAddress(e.target.value)} style={{ gridColumn: 'span 2' }} />
              </div>
              <button type="button" style={tabButtonStyle(true)} onClick={saveEditedOutlet}>Save Outlet Changes</button>
            </div>
          )}
          <h3>Created Outlets &amp; Paired Users ({allOutlets.length} Outlets)</h3>
          <table width="100%" cellPadding={8} style={{ borderCollapse: 'collapse', marginBottom: 18 }}>
            <thead>
              <tr style={{ background: '#f3f4f6', textAlign: 'left' }}>
                <th>Outlet ID</th>
                <th>Outlet Name</th>
                <th>Bank &amp; Branch</th>
                <th>Maker &amp; Editor IDs</th>
                <th>Plan &amp; Expiry</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {allOutlets.map((o) => {
                const pairedUsers = allUsers.filter((u) => u.outlet_id === o.outlet_id);
                const isSelected = selectedSaOutlet?.outlet_id === o.outlet_id;
                return (
                  <tr
                    key={o.outlet_id}
                    onClick={() => setSelectedSaOutlet(o)}
                    style={{
                      borderBottom: '1px solid #e5e7eb',
                      cursor: 'pointer',
                      background: isSelected ? '#dbeafe' : '#ffffff',
                    }}
                  >
                    <td>
                      <strong>{o.outlet_id}</strong>
                    </td>
                    <td>
                      {o.outlet_name}
                      <div style={{ fontSize: 12, color: '#4b5563' }}>{o.email_address}</div>
                    </td>
                    <td>
                      {o.bank_name}
                      <div style={{ fontSize: 12, color: '#4b5563' }}>{o.controlling_branch}</div>
                    </td>
                    <td>
                      {pairedUsers.length === 0
                        ? 'No users'
                        : pairedUsers.map((u) => (
                            <div key={u.user_id} style={{ fontSize: 13 }}>
                              <strong>{u.login_code}</strong> ({u.role})
                            </div>
                          ))}
                    </td>
                    <td>
                      <strong>{o.subscription_plan.toUpperCase()}</strong>
                      <div style={{ fontSize: 12, color: '#4b5563' }}>
                        Until {new Date(o.subscription_expires_at).toLocaleDateString()}
                      </div>
                    </td>
                    <td>{o.status.toUpperCase()}</td>
                    <td onClick={(e) => e.stopPropagation()}><button type="button" onClick={() => openEditOutlet(o)}>Edit</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div style={{ padding: 12, border: '1px solid #dc2626', borderRadius: 6 }}>
            <strong style={{ color: '#b91c1c' }}>Permanent Cascade Outlet Deletion</strong>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <input
                placeholder="Outlet ID to Delete"
                value={saDeleteTarget}
                onChange={(e) => setSaDeleteTarget(e.target.value)}
              />
              <input
                placeholder={`Type: DELETE ${saDeleteTarget || 'OUTLET_ID'}`}
                value={saDeleteConfirm}
                onChange={(e) => setSaDeleteConfirm(e.target.value)}
              />
              <button
                type="button"
                onClick={() =>
                  invokeSuperAdmin({
                    action: 'delete_outlet',
                    outlet_id: saDeleteTarget,
                    confirm_text: saDeleteConfirm,
                  })
                }
              >
                Permanently Delete Outlet
              </button>
            </div>
          </div>
        </section>
      )}

      {a5SlipData && (
        <div className="print-only-slip">
          <div style={{ textAlign: 'center', borderBottom: '1px solid #000', paddingBottom: 6 }}>
            <div style={{ fontWeight: 800, fontSize: '13.5pt' }}>{outlet.outlet_name}</div>
            <div style={{ fontWeight: 700, fontSize: '10.5pt' }}>{outlet.bank_name}</div>
            {outlet.controlling_branch && (
              <div style={{ fontSize: '9pt' }}>Branch: {outlet.controlling_branch}</div>
            )}
            {outlet.address && (
              <div style={{ fontSize: '8.8pt' }}>{outlet.address}</div>
            )}
            {outlet.phone && (
              <div style={{ fontSize: '8.8pt' }}>Mobile: {outlet.phone}</div>
            )}
            <div style={{ fontSize: '10pt', fontWeight: 700, marginTop: 5 }}>{a5SlipData.title}</div>
          </div>
          <div style={{ fontSize: '9.5pt', margin: '8px 0' }}>
            <div>
              Ref: <strong>{a5SlipData.refNo}</strong> | Date: {a5SlipData.dateStr}
            </div>
          </div>
          <table
            style={{
              width: '100%',
              tableLayout: 'fixed',
              borderCollapse: 'collapse',
              fontSize: '9.5pt',
            }}
          >
            <tbody>
              {a5SlipData.lines.map((line) => (
                <tr key={line.label} style={{ borderBottom: '1px dashed #9ca3af' }}>
                  <td style={{ width: '34%', padding: '5px 4px', verticalAlign: 'top' }}>
                    <strong>{line.label}</strong>
                  </td>
                  <td
                    style={{
                      width: '66%',
                      padding: '5px 4px',
                      textAlign: 'right',
                      overflowWrap: 'anywhere',
                      wordBreak: 'break-word',
                    }}
                  >
                    {line.value}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div
            style={{
              marginTop: 28,
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: '9pt',
            }}
          >
            <div style={{ borderTop: '1px solid #000', paddingTop: 4, width: '44%', textAlign: 'center' }}>
              Customer Signature
            </div>
            <div style={{ borderTop: '1px solid #000', paddingTop: 4, width: '44%', textAlign: 'center' }}>
              Authorized Agent
            </div>
          </div>
        </div>
      )}

      {a4ReportData && (
        <div className="print-only-report">
          <div style={{ borderBottom: '1.5px solid #000', paddingBottom: 8, marginBottom: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <strong style={{ fontSize: '14pt' }}>{outlet.outlet_name}</strong>
              <strong style={{ fontSize: '12.5pt' }}>{outlet.bank_name}</strong>
            </div>
            <div style={{ fontSize: '11pt', fontWeight: 700, marginTop: 4 }}>{a4ReportData.title}</div>
            <div style={{ fontSize: '9.5pt', color: '#374151' }}>{a4ReportData.subtitle}</div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: 8,
              marginBottom: 12,
              fontSize: '9.5pt',
              padding: 8,
              border: '1px solid #d1d5db',
              background: '#f9fafb',
            }}
          >
            {a4ReportData.summaryRows.map((s) => (
              <div key={s.label}>
                {s.label}: <strong>{s.value}</strong>
              </div>
            ))}
          </div>

          {a4ReportData.sections.map((sec, sIdx) => (
            <div key={sIdx} style={{ marginBottom: 14 }}>
              {sec.heading && (
                <div style={{ fontSize: '10pt', fontWeight: 700, marginBottom: 4 }}>{sec.heading}</div>
              )}
              <table width="100%" cellPadding={5} style={{ borderCollapse: 'collapse', fontSize: '9pt' }}>
                <thead>
                  <tr style={{ background: '#f3f4f6', textAlign: 'left' }}>
                    {sec.headers.map((h) => (
                      <th key={h} style={{ border: '1px solid #d1d5db' }}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sec.rows.map((r, idx) => (
                    <tr key={idx}>
                      {r.map((cell, cIdx) => (
                        <td key={cIdx} style={{ border: '1px solid #d1d5db' }}>
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}

          {a4ReportData.showSignatures && (
            <div
              style={{
                marginTop: 32,
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: '9.5pt',
              }}
            >
              <div style={{ borderTop: '1px solid #000', paddingTop: 4, width: '36%', textAlign: 'center' }}>
                Prepared By (Maker / Counter)
              </div>
              <div style={{ borderTop: '1px solid #000', paddingTop: 4, width: '36%', textAlign: 'center' }}>
                Verified By (Editor / Agent)
              </div>
            </div>
          )}
        </div>
      )}
          {page === 'user_guide' && (
        <div style={{ background: '#fff', border: '1px solid #d1d5db', borderRadius: 8, padding: 20, lineHeight: 1.7 }}>
          <h2 style={{ marginTop: 0 }}>এজেন্ট ব্যাংকিং অ্যাকাউন্টিং সিস্টেম — ইউজার ব্যবহার নির্দেশিকা</h2>
          <p>এই নির্দেশিকাটি আপনার আউটলেটের দৈনন্দিন ক্যাশ ব্যবস্থাপনা, ইওডি (EOD) মিলকরণ, সার্ভিস টোকেন/টু-ডু কিউ, ক্যালকুলেটর এবং রিপোর্টিং সহজে ব্যবহার করার জন্য তৈরি।</p>

          <h3>১. লগইন, ভূমিকা ও ড্যাশবোর্ড ওভারভিউ</h3>
          <ul>
            <li><strong>লগইন ও হেডার:</strong> আপনার নির্ধারিত অ্যাকাউন্ট দিয়ে সাইন ইন করলে উপরে মূল ট্যাবগুলো এবং ডানদিকে <strong>Sign Out</strong> বাটন দেখা যায়।</li>
            <li><strong>মাল্টি-আউটলেট ভিউ (Sub Super-Admin):</strong> একাধিক আউটলেটের মালিক বা তত্ত্বাবধায়কদের জন্য নির্ধারিত রিড-ওনলি ভিউতে অ্যাসাইন করা আউটলেটগুলোর তথ্য দেখা যায়, তবে কোনো এডিট, ডিলিট বা আউটলেট তথ্য পরিবর্তনের সুযোগ থাকে না।</li>
            <li><strong>ড্যাশবোর্ড কার্ডসমূহ:</strong> Current Drawer Cash, Today&apos;s Net Cash Flow (In - Out) এবং Pending To Do Tasks (ক্লিক করলে টু-ডু টাস্কে যাওয়া যায়)।</li>
            <li><strong>Large Withdrawal Pre-Booking:</strong> বড় অঙ্কের টাকা উত্তোলনের অগ্রিম রিমাইন্ডার Add / Edit, Edit বা Done দিয়ে পরিচালনা করা যায়।</li>
          </ul>

          <h3>২. ধাপে ধাপে সব ট্যাবের ব্যবহার</h3>
          <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: 16 }}>
            <thead>
              <tr>
                <th style={{ border: '1px solid #d1d5db', padding: 8, textAlign: 'left' }}>ট্যাব</th>
                <th style={{ border: '1px solid #d1d5db', padding: 8, textAlign: 'left' }}>মূল কাজ</th>
                <th style={{ border: '1px solid #d1d5db', padding: 8, textAlign: 'left' }}>কখন ব্যবহার করবেন</th>
              </tr>
            </thead>
            <tbody>
              <tr><td style={{ border: '1px solid #d1d5db', padding: 8 }}>Cash Receive</td><td style={{ border: '1px solid #d1d5db', padding: 8 }}>গ্রাহকের কাছ থেকে টাকা জমা নেওয়া</td><td style={{ border: '1px solid #d1d5db', padding: 8 }}>ডিপোজিট, বিল বা নগদ প্রাপ্তির সময়</td></tr>
              <tr><td style={{ border: '1px solid #d1d5db', padding: 8 }}>Cash Payment</td><td style={{ border: '1px solid #d1d5db', padding: 8 }}>গ্রাহককে নগদ টাকা প্রদান করা</td><td style={{ border: '1px solid #d1d5db', padding: 8 }}>উইথড্র বা নগদ পরিশোধের সময়</td></tr>
              <tr><td style={{ border: '1px solid #d1d5db', padding: 8 }}>EOD Cash Drawer</td><td style={{ border: '1px solid #d1d5db', padding: 8 }}>ওপেনিং, রিসিভ, পেমেন্ট ও ফিজিক্যাল ক্যাশ যাচাই</td><td style={{ border: '1px solid #d1d5db', padding: 8 }}>দিনশেষে হিসাব মেলানো ও A4 রিপোর্ট প্রিন্টে</td></tr>
              <tr><td style={{ border: '1px solid #d1d5db', padding: 8 }}>To Do Task</td><td style={{ border: '1px solid #d1d5db', padding: 8 }}>সার্ভিস রিকোয়েস্ট, টোকেন তৈরি ও স্ট্যাটাস আপডেট</td><td style={{ border: '1px solid #d1d5db', padding: 8 }}>চেক ক্লিয়ারিং, নতুন অ্যাকাউন্ট ও অন্যান্য সেবায়</td></tr>
              <tr><td style={{ border: '1px solid #d1d5db', padding: 8 }}>DPS &amp; Calculators</td><td style={{ border: '1px solid #d1d5db', padding: 8 }}>DPS, FDR ও মাসিক মুনাফার হিসাব ও কোট প্রিন্ট</td><td style={{ border: '1px solid #d1d5db', padding: 8 }}>সম্ভাব্য মুনাফা/ম্যাচুরিটি জানানোর সময়</td></tr>
              <tr><td style={{ border: '1px solid #d1d5db', padding: 8 }}>Commission / Income</td><td style={{ border: '1px solid #d1d5db', padding: 8 }}>কমিশন ও অতিরিক্ত আয় লিপিবদ্ধ করা</td><td style={{ border: '1px solid #d1d5db', padding: 8 }}>ব্যাংক/সার্ভিস কমিশন এন্ট্রির সময়</td></tr>
              <tr><td style={{ border: '1px solid #d1d5db', padding: 8 }}>Operational Expenses</td><td style={{ border: '1px solid #d1d5db', padding: 8 }}>আউটলেটের দৈনন্দিন খরচ যুক্ত করা</td><td style={{ border: '1px solid #d1d5db', padding: 8 }}>ভাড়া, বিদ্যুৎ, বেতন বা অন্যান্য খরচে</td></tr>
              <tr><td style={{ border: '1px solid #d1d5db', padding: 8 }}>Monthly P&amp;L</td><td style={{ border: '1px solid #d1d5db', padding: 8 }}>মাসিক লাভ-ক্ষতির সারসংক্ষেপ দেখা</td><td style={{ border: '1px solid #d1d5db', padding: 8 }}>মাসিক ক্লোজিং ও পর্যালোচনার সময়</td></tr>
              <tr><td style={{ border: '1px solid #d1d5db', padding: 8 }}>Outlet &amp; Profile</td><td style={{ border: '1px solid #d1d5db', padding: 8 }}>আউটলেটের তথ্য ও অ্যালার্ট নীতি দেখা/সংরক্ষণ</td><td style={{ border: '1px solid #d1d5db', padding: 8 }}>আউটলেট পরিচিতি আপডেট করার সময়</td></tr>
            </tbody>
          </table>

          <h4>ক. Cash Receive ও Cash Payment</h4>
          <ol>
            <li>গ্রাহকের রেফারেন্স বা অ্যাকাউন্ট নম্বর ও সার্ভিসের ধরন নির্বাচন করুন।</li>
            <li>নোটের হিসাব (Denomination grid) অনুযায়ী টাকা বসান।</li>
            <li>এন্ট্রি যাচাই করে সেভ করুন।</li>
          </ol>

          <h4>খ. EOD Cash Drawer</h4>
          <ol>
            <li>কাঙ্ক্ষিত তারিখ নির্বাচন করুন (Today বা আগের কোনো দিন)।</li>
            <li>Opening Cash, Total Cash Receive ও Total Cash Payment মিলিয়ে দেখুন।</li>
            <li>Actual Physical Cash Counted (BDT) লিখে Print A4 EOD Report প্রিন্ট করুন।</li>
          </ol>

          <h4>গ. To Do Task (সার্ভিস কিউ ও প্রিন্ট টোকেন)</h4>
          <ol>
            <li>সেবার ধরন বেছে নিন: Clearing Cheque, New Account Open, Debit/ATM Card Request, Mobile Number Change, Biometric Change, Standing Instructions, Account Title/Address Change, Activate Irregular/Dormant Account, Close Deceased Account, Signcard Update, Nominee Change, KYC Update, Others।</li>
            <li>গ্রাহকের তথ্য, Initial Deposit অথবা Cheque Amount, Bank, Cheque No, Cheque Date পূরণ করুন।</li>
            <li>Print Token দিয়ে SERVICE TOKEN SLIP প্রিন্ট করুন এবং কাজ শেষে PENDING থেকে DONE করুন।</li>
          </ol>

          <h4>ঘ. DPS &amp; Calculators</h4>
          <ol>
            <li>DPS Calculator, FDR Calculator বা Monthly Profit নির্বাচন করুন।</li>
            <li>কিস্তি/মূলধন, মেয়াদ ও গ্রস মুনাফার হার দিন।</li>
            <li>AIT Deduction Rate (%) ডিফল্ট 15% থাকে; প্রয়োজনে এডিট করে Print A4 Quote প্রিন্ট করুন।</li>
          </ol>

          <h4>ঙ. Commission / Income, Operational Expenses ও Monthly P&amp;L</h4>
          <p>কমিশন/আয় ও দৈনন্দিন খরচ আলাদাভাবে এন্ট্রি করুন; মাসিক নিট অবস্থান দেখতে Monthly P&amp;L ব্যবহার করুন।</p>

          <h4>চ. Outlet &amp; Profile</h4>
          <p>Outlet ID, Outlet Name, Bank Name, Email Address ও Controlling Branch সংরক্ষণ করুন। Day-1 Opening Cash আলাদাভাবে নেওয়া হয় না এবং Low-Cash Alert Threshold ৳300,000.00 (Fixed) নির্ধারিত।</p>

          <h3>৩. দৈনন্দিন কাজের ভালো অভ্যাস</h3>
          <ul>
            <li>কাজ শেষে EOD Cash Drawer না মেলালে ঘাটতি বা অতিরিক্ত ক্যাশ দ্রুত ধরা পড়ে না।</li>
            <li>টোকেন প্রিন্ট করার আগেই চেকের নম্বর, তারিখ ও প্রাথমিক জমার অঙ্ক মিলিয়ে নিন।</li>
            <li>নিরাপত্তার স্বার্থে শিফট বা দিন শেষে Sign Out করুন।</li>
          </ul>
        </div>
      )}
</div>
  );
};
