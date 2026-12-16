/import React, { useMemo, useState } from 'react';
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
  const today = todayISO();
  const isEditor = user.role === 'editor';
  const isSuperAdmin = user.role === 'super_admin';

  // Shared print state for A5 Slip and A4 Report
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
    tableHeaders: string[];
    tableRows: string[][];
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
    tableHeaders: string[],
    tableRows: string[][]
  ) => {
    setA4ReportData({ title, subtitle, summaryRows, tableHeaders, tableRows });
    triggerPrint('a4');
  };

  // --------------------------------------------------------------------------
  // DASHBOARD 3-CARD STRIP + LARGE WITHDRAWAL PRE-BOOKING (NO MONTHLY PROFIT CARD)
  // --------------------------------------------------------------------------
  const todayReceiveSum = useMemo(
    () => receives.filter((r) => r.tx_date === today).reduce((s, r) => s + r.total_amount, 0),
    [receives, today]
  );
  const todayPaymentSum = useMemo(
    () => payments.filter((p) => p.tx_date === today).reduce((s, p) => s + p.total_amount, 0),
    [payments, today]
  );
  const currentDrawerCash = useMemo(
    () => outlet.initial_cash + todayReceiveSum - todayPaymentSum,
    [outlet.initial_cash, todayReceiveSum, todayPaymentSum]
  );
  const todayNetCashFlow = todayReceiveSum - todayPaymentSum;
  const pendingTaskCount = useMemo(
    () => tasks.filter((t) => t.status === 'pending').length,
    [tasks]
  );

  // --------------------------------------------------------------------------
  // 1 & 2. CASH RECEIVE & CASH PAYMENT STATE
  // --------------------------------------------------------------------------
  const [cashTag, setCashTag] = useState<string>(
    page === 'cash_payment' ? CASH_PAYMENT_TAGS[0] : CASH_RECEIVE_TAGS[0]
  );
  const [customerRef, setCustomerRef] = useState('');
  const [cashDesc, setCashDesc] = useState('');
  const [cashNotes, setCashNotes] = useState<NoteCounts>(emptyNotes());
  const [dupWarning, setDupWarning] = useState<string | null>(null);
  const [editingCashId, setEditingCashId] = useState<string | null>(null);
  const [editReason, setEditReason] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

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

    const { data, error } = await supabase.from(table).insert(payload).select().single();
    if (error) {
      setStatusMsg(error.message);
      return;
    }

    setDupWarning(null);
    setCustomerRef('');
    setCashDesc('');
    setCashNotes(emptyNotes());
    setStatusMsg(`Saved ${kind === 'receive' ? 'Cash Receive' : 'Cash Payment'} (${formatBDT(totalAmount)}).`);
    await onRefresh();

    openA5Slip(
      kind === 'receive' ? 'CASH RECEIVE RECEIPT' : 'CASH PAYMENT RECEIPT',
      String(data.id).slice(0, 8).toUpperCase(),
      today,
      [
        { label: 'Type', value: payload.quick_tag },
        { label: 'Customer Ref', value: payload.customer_ref || '-' },
        { label: 'Total Notes', value: String(totalNotes) },
        { label: 'Total Amount', value: formatBDT(totalAmount) },
        { label: 'Remarks', value: payload.description || '-' },
      ]
    );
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

  // --------------------------------------------------------------------------
  // 3. EOD CASH DRAWER STATE
  // --------------------------------------------------------------------------
  const [actualPhysicalCash, setActualPhysicalCash] = useState<string>('');
  const expectedClosingCash = currentDrawerCash;
  const parsedActual = actualPhysicalCash.trim() === '' ? null : Number(actualPhysicalCash);
  const varianceAmount =
    parsedActual === null || Number.isNaN(parsedActual)
      ? null
      : parsedActual - expectedClosingCash;

  const varianceLabel = useMemo(() => {
    if (varianceAmount === null) return 'Not Counted';
    if (Math.abs(varianceAmount) < 0.01) return 'Balanced';
    return varianceAmount > 0
      ? `Excess (+${formatBDT(varianceAmount)})`
      : `Shortage (${formatBDT(varianceAmount)})`;
  }, [varianceAmount]);

  // --------------------------------------------------------------------------
  // 4. TO DO TASK (13 SERVICE TABS + DYNAMIC FIELDS + FILTER CHIPS)
  // --------------------------------------------------------------------------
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

    const { data, error } = await supabase.from('todo_tasks').insert(payload).select().single();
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
    setStatusMsg('To Do Task added as PENDING.');
    await onRefresh();

    const slipLines = [
      { label: 'Service Type', value: payload.service_type },
      { label: 'Customer', value: payload.customer_name },
      { label: 'Mobile', value: payload.mobile_number },
      ...(payload.service_type === 'Clearing Cheque'
        ? [
            { label: 'Cheque Amount', value: formatBDT(payload.cheque_amount || 0) },
            { label: 'Bank Name', value: payload.cheque_bank_name || '-' },
            { label: 'Cheque No', value: payload.cheque_no || '-' },
            { label: 'Cheque Date', value: payload.cheque_date || '-' },
          ]
        : []),
      ...(payload.service_type === 'New Account Open'
        ? [{ label: 'Initial Deposit', value: formatBDT(payload.initial_deposit || 0) }]
        : []),
      { label: 'Status', value: 'PENDING' },
    ];

    openA5Slip('SERVICE TOKEN SLIP', String(data.id).slice(0, 8).toUpperCase(), today, slipLines);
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

  // --------------------------------------------------------------------------
  // 5. DPS (YEARLY DISBURSEMENT + PER-YEAR AIT COMPOUNDING), FDR & MONTHLY PROFIT
  // --------------------------------------------------------------------------
  const [calcTab, setCalcTab] = useState<'dps' | 'fdr' | 'monthly'>('dps');
  const [dpsInstallment, setDpsInstallment] = useState('5000');
  const [dpsYears, setDpsYears] = useState('5');
  const [dpsGrossRate, setDpsGrossRate] = useState('10');
  const [dpsAitRate, setDpsAitRate] = useState('10');

  const dpsSchedule = useMemo(() => {
    const monthlyP = Math.max(0, Number(dpsInstallment) || 0);
    const years = Math.max(1, Math.min(30, Math.floor(Number(dpsYears) || 1)));
    const grossR = Math.max(0, Number(dpsGrossRate) || 0) / 100;
    const aitR = Math.max(0, Number(dpsAitRate) || 0) / 100;

    let compoundingBalance = 0;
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
      compoundingBalance += yearPrincipal;
      const grossProfit = compoundingBalance * grossR;
      const aitDeducted = grossProfit * aitR;
      const netProfit = grossProfit - aitDeducted;
      compoundingBalance += netProfit;

      totalGrossProfit += grossProfit;
      totalAitDeducted += aitDeducted;
      totalNetProfit += netProfit;

      rows.push({
        year: y,
        principalAdded: yearPrincipal,
        principalSoFar: monthlyP * 12 * y,
        grossProfit,
        aitDeducted,
        netProfit,
        endingBalance: compoundingBalance,
      });
    }

    return {
      totalPrincipal: monthlyP * 12 * years,
      totalGrossProfit,
      totalAitDeducted,
      totalNetProfit,
      maturityAmount: compoundingBalance,
      rows,
    };
  }, [dpsInstallment, dpsYears, dpsGrossRate, dpsAitRate]);

  // --------------------------------------------------------------------------
  // 6, 7 & 8. COMMISSIONS, EXPENSES & MONTHLY P&L
  // --------------------------------------------------------------------------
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

  // --------------------------------------------------------------------------
  // 9 & 10. OUTLET PROFILE & SUPER-ADMIN STATE
  // --------------------------------------------------------------------------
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
        low_cash_threshold: Number(profLowCash) || 0,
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

  return (
    <div style={{ padding: 18 }}>
      {/* 3-CARD DAILY DASHBOARD STRIP + LARGE WITHDRAWAL PRE-BOOKING (NO MONTHLY PROFIT CARD) */}
      {!isSuperAdmin && (
        <>
          <div
            className="no-print"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: 12,
              marginBottom: 16,
            }}
          >
            <div style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: 12, background: '#fff' }}>
              <div style={{ fontSize: 12, color: '#4b5563' }}>Current Drawer Cash</div>
              <div style={{ fontSize: '1.25rem', fontWeight: 700 }}>{formatBDT(currentDrawerCash)}</div>
              {outlet.low_cash_threshold > 0 && currentDrawerCash <= outlet.low_cash_threshold && (
                <div style={{ fontSize: 12, color: '#b91c1c', fontWeight: 600 }}>Low Cash Alert</div>
              )}
            </div>
            <div style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: 12, background: '#fff' }}>
              <div style={{ fontSize: 12, color: '#4b5563' }}>Today&apos;s Net Cash Flow (In - Out)</div>
              <div style={{ fontSize: '1.25rem', fontWeight: 700 }}>{formatBDT(todayNetCashFlow)}</div>
            </div>
            <div style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: 12, background: '#fff' }}>
              <div style={{ fontSize: 12, color: '#4b5563' }}>Pending To Do Tasks</div>
              <div style={{ fontSize: '1.25rem', fontWeight: 700 }}>{pendingTaskCount}</div>
            </div>
          </div>

          <div
            className="no-print"
            style={{
              border: '1px solid #e5e7eb',
              borderRadius: 6,
              padding: 10,
              marginBottom: 16,
              background: '#f8fafc',
            }}
          >
            <strong style={{ fontSize: 13 }}>
              Large Withdrawal Pre-Booking (Advance Reminder Only — Not in EOD Cash Totals):
            </strong>{' '}
            <span style={{ fontSize: 13, color: '#374151' }}>
              {bookings.length === 0
                ? 'No upcoming large withdrawal bookings.'
                : bookings
                    .map(
                      (b) =>
                        `${b.customer_name} (${b.mobile_number}) - ${formatBDT(b.amount)} on ${
                          b.expected_date
                        } [${b.status}]`
                    )
                    .join(' | ')}
            </span>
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

      {/* PAGE 1 & 2: CASH RECEIVE & CASH PAYMENT */}
      {(page === 'cash_receive' || page === 'cash_payment') && (
        <section className="no-print">
          <h2>{page === 'cash_receive' ? 'Cash Receive' : 'Cash Payment'}</h2>
          <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
            {(page === 'cash_receive' ? CASH_RECEIVE_TAGS : CASH_PAYMENT_TAGS).map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setCashTag(tag)}
                style={{
                  padding: '6px 12px',
                  fontWeight: cashTag === tag ? 700 : 400,
                  border: '1px solid #9ca3af',
                  borderRadius: 4,
                  background: cashTag === tag ? '#dbeafe' : '#ffffff',
                }}
              >
                {tag}
              </button>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10, marginBottom: 12 }}>
            <input
              placeholder="Customer Ref / Account"
              value={customerRef}
              onChange={(e) => setCustomerRef(e.target.value)}
            />
            <input
              placeholder="Description"
              value={cashDesc}
              onChange={(e) => setCashDesc(e.target.value)}
            />
          </div>

          <DenominationGrid notes={cashNotes} onChange={setCashNotes} disabled={!isWritable} />

          <div style={{ marginTop: 12, display: 'flex', gap: 10 }}>
            <button
              type="button"
              disabled={!isWritable}
              onClick={() => submitCashTx(page === 'cash_receive' ? 'receive' : 'payment')}
            >
              Save &amp; Print A5 Slip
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
                              { label: 'Total Notes', value: String(row.total_notes) },
                              { label: 'Total Amount', value: formatBDT(row.total_amount) },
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

      {/* PAGE 3: EOD CASH DRAWER */}
      {page === 'eod_drawer' && (
        <section className="no-print">
          <h2>EOD Cash Drawer (Unified Totals)</h2>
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
            Prior-day cash transactions are locked for editing after day-end. Full EOD reports print on{' '}
            <strong>A4</strong>.
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: 14 }}>
            <div>
              Opening Cash: <strong>{formatBDT(outlet.initial_cash)}</strong>
            </div>
            <div>
              Total Cash Receive: <strong>{formatBDT(todayReceiveSum)}</strong>
            </div>
            <div>
              Total Cash Payment: <strong>{formatBDT(todayPaymentSum)}</strong>
            </div>
            <div>
              Expected Closing Cash: <strong>{formatBDT(expectedClosingCash)}</strong>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
            <label>
              Actual Physical Cash Counted (BDT):{' '}
              <input
                type="number"
                value={actualPhysicalCash}
                onChange={(e) => setActualPhysicalCash(e.target.value)}
              />
            </label>
            <span style={{ fontWeight: 700 }}>Status: {varianceLabel}</span>
            <button
              type="button"
              onClick={() =>
                openA4Report(
                  'END OF DAY (EOD) CASH DRAWER REPORT',
                  `Date: ${today} | Variance Status: ${varianceLabel}`,
                  [
                    { label: 'Opening Cash', value: formatBDT(outlet.initial_cash) },
                    { label: 'Total Cash Receive', value: formatBDT(todayReceiveSum) },
                    { label: 'Total Cash Payment', value: formatBDT(todayPaymentSum) },
                    { label: 'Expected Closing Cash', value: formatBDT(expectedClosingCash) },
                    { label: 'Variance Status', value: varianceLabel },
                  ],
                  ['Denomination', 'Opening Notes', 'Closing Cash Ref'],
                  DENOMINATIONS.map((d) => [
                    `${d} BDT`,
                    String(outlet.initial_notes[d] ?? 0),
                    formatBDT(expectedClosingCash),
                  ])
                )
              }
            >
              Print A4 EOD Report
            </button>
          </div>
        </section>
      )}

      {/* PAGE 4: TO DO TASK (13 SERVICE TABS + DYNAMIC FIELDS + FILTER CHIPS) */}
      {page === 'todo_task' && (
        <section className="no-print">
          <h2>To Do Task Queue</h2>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
            {TODO_SERVICE_TYPES.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setSelectedServiceTab(st)}
                style={{
                  padding: '6px 10px',
                  fontWeight: selectedServiceTab === st ? 700 : 400,
                  background: selectedServiceTab === st ? '#dbeafe' : '#ffffff',
                  border: '1px solid #9ca3af',
                  borderRadius: 4,
                }}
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
              placeholder="Description"
              value={taskDesc}
              onChange={(e) => setTaskDesc(e.target.value)}
            />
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

          <button type="button" disabled={!isWritable} onClick={() => submitTodoTask()}>
            Add Task &amp; Print A5 Token
          </button>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 18, marginBottom: 10 }}>
            {(['all', 'pending', 'done'] as const).map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => setTaskStatusChip(chip)}
                style={{
                  fontWeight: taskStatusChip === chip ? 700 : 400,
                  background: taskStatusChip === chip ? '#e0e7ff' : '#ffffff',
                }}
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

      {/* PAGE 5: DPS (YEARLY PROFIT + PER-YEAR AIT COMPOUNDING), FDR & MONTHLY PROFIT */}
      {page === 'calculators' && (
        <section className="no-print">
          <h2>DPS &amp; Deposit Calculators</h2>
          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            <button type="button" onClick={() => setCalcTab('dps')}>
              DPS (Yearly Profit &amp; AIT)
            </button>
            <button type="button" onClick={() => setCalcTab('fdr')}>
              FDR Calculator
            </button>
            <button type="button" onClick={() => setCalcTab('monthly')}>
              Monthly Profit Scheme
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 12 }}>
            <label>
              Monthly Installment / Principal (BDT)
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
            <strong>Total AIT Deducted:</strong> {formatBDT(dpsSchedule.totalAitDeducted)} |{' '}
            <strong>Net Profit:</strong> {formatBDT(dpsSchedule.totalNetProfit)} |{' '}
            <strong>Net Maturity:</strong> {formatBDT(dpsSchedule.maturityAmount)}
          </div>

          <button
            type="button"
            onClick={() =>
              openA4Report(
                `${calcTab.toUpperCase()} QUOTATION SCHEDULE`,
                `Gross Rate: ${dpsGrossRate}% | AIT Deducted Yearly: ${dpsAitRate}%`,
                [
                  { label: 'Total Principal', value: formatBDT(dpsSchedule.totalPrincipal) },
                  { label: 'Total AIT Deducted', value: formatBDT(dpsSchedule.totalAitDeducted) },
                  { label: 'Total Net Profit', value: formatBDT(dpsSchedule.totalNetProfit) },
                  { label: 'Maturity Value', value: formatBDT(dpsSchedule.maturityAmount) },
                ],
                ['Year', 'Principal So Far', 'Gross Profit', 'AIT Deducted', 'Net Profit', 'Ending Balance'],
                dpsSchedule.rows.map((r) => [
                  `Year ${r.year}`,
                  formatBDT(r.principalSoFar),
                  formatBDT(r.grossProfit),
                  formatBDT(r.aitDeducted),
                  formatBDT(r.netProfit),
                  formatBDT(r.endingBalance),
                ])
              )
            }
          >
            Print A4 Quote
          </button>
        </section>
      )}

      {/* PAGES 6 & 7: COMMISSIONS & OPERATIONAL EXPENSES */}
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
              placeholder="Description"
              value={pnlDesc}
              onChange={(e) => setPnlDesc(e.target.value)}
            />
            <button
              type="button"
              disabled={!isWritable}
              onClick={() => submitPnl(page === 'commissions' ? 'commission' : 'expense')}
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

      {/* PAGE 8: MONTHLY P&L */}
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
            onClick={() =>
              openA4Report(
                'MONTHLY PROFIT & LOSS STATEMENT',
                `Period Ending: ${today}`,
                [
                  { label: 'Total Commission / Income', value: formatBDT(totalCommission) },
                  { label: 'Total Operational Expenses', value: formatBDT(totalExpenses) },
                  { label: 'Net Profit', value: formatBDT(netProfit) },
                ],
                ['Type', 'Date', 'Category', 'Amount'],
                [
                  ...commissions.map((c) => ['Commission', c.entry_date, c.category, formatBDT(c.amount)]),
                  ...expenses.map((e) => ['Expense', e.entry_date, e.category, formatBDT(e.amount)]),
                ]
              )
            }
          >
            Print A4 P&amp;L Report
          </button>
        </section>
      )}

      {/* PAGE 9: OUTLET & USER PROFILE */}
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
              <button type="submit" disabled={!isEditor}>
                Save Outlet Profile
              </button>
            </div>
          </form>
        </section>
      )}

      {/* PAGE 10: SUPER-ADMIN PROVISIONING & MANAGEMENT */}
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

          {/* SELECTED OUTLET / USER SUBSCRIPTION EXTENSION PANEL */}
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

          {/* CREATED OUTLETS & PAIRED USERS TABLE */}
          <h3>Created Outlets &amp; Paired Users ({allOutlets.length} Outlets)</h3>
          <p style={{ fontSize: 13, color: '#4b5563' }}>
            Click any outlet or user row to select it and extend its per-outlet subscription.
          </p>
          <table width="100%" cellPadding={8} style={{ borderCollapse: 'collapse', marginBottom: 18 }}>
            <thead>
              <tr style={{ background: '#f3f4f6', textAlign: 'left' }}>
                <th>Outlet ID</th>
                <th>Outlet Name</th>
                <th>Bank &amp; Branch</th>
                <th>Maker &amp; Editor IDs</th>
                <th>Plan &amp; Expiry</th>
                <th>Status</th>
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

      {/* A5 CUSTOMER RECEIPT / TOKEN SLIP TEMPLATE */}
      {a5SlipData && (
        <div className="print-only-slip">
          <div style={{ textAlign: 'center', borderBottom: '1px solid #000', paddingBottom: 6 }}>
            <div style={{ fontWeight: 700, fontSize: '13pt' }}>{outlet.outlet_name}</div>
            <div style={{ fontWeight: 600 }}>{outlet.bank_name}</div>
            <div style={{ fontSize: '10pt', marginTop: 4 }}>{a5SlipData.title}</div>
          </div>
          <div style={{ fontSize: '9.5pt', margin: '8px 0' }}>
            <div>
              Ref: <strong>{a5SlipData.refNo}</strong> | Date: {a5SlipData.dateStr}
            </div>
          </div>
          <table width="100%" cellPadding={4} style={{ borderCollapse: 'collapse', fontSize: '10pt' }}>
            <tbody>
              {a5SlipData.lines.map((line) => (
                <tr key={line.label} style={{ borderBottom: '1px dashed #9ca3af' }}>
                  <td>
                    <strong>{line.label}</strong>
                  </td>
                  <td style={{ textAlign: 'right' }}>{line.value}</td>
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

      {/* A4 FULL REPORT TEMPLATE */}
      {a4ReportData && (
        <div className="print-only-report">
          <div style={{ borderBottom: '1.5px solid #000', paddingBottom: 8, marginBottom: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <strong style={{ fontSize: '13pt' }}>{outlet.outlet_name}</strong>
              <strong style={{ fontSize: '12pt' }}>{outlet.bank_name}</strong>
            </div>
            <div style={{ fontSize: '11pt', fontWeight: 700, marginTop: 4 }}>{a4ReportData.title}</div>
            <div style={{ fontSize: '9.5pt', color: '#374151' }}>{a4ReportData.subtitle}</div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginBottom: 12, fontSize: '10pt' }}>
            {a4ReportData.summaryRows.map((s) => (
              <div key={s.label}>
                {s.label}: <strong>{s.value}</strong>
              </div>
            ))}
          </div>

          <table width="100%" cellPadding={6} style={{ borderCollapse: 'collapse', fontSize: '9.5pt' }}>
            <thead>
              <tr style={{ background: '#f3f4f6', textAlign: 'left' }}>
                {a4ReportData.tableHeaders.map((h) => (
                  <th key={h} style={{ border: '1px solid #d1d5db' }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {a4ReportData.tableRows.map((r, idx) => (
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
      )}
    </div>
  );
};