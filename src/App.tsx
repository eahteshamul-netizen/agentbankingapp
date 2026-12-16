// src/App.tsx
import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from './lib/supabase';
import { TopBarHeader } from './components/TopBarHeader';
import { AllPages, PageKey } from './pages/AllPages';
import {
  CashTxRow,
  LargeWithdrawalRow,
  OutletProfile,
  PnlRow,
  SessionUser,
  TodoTaskRow,
} from './types';
import { emptyNotes, extractNotesFromDb } from './constants';
import './styles/print.css';

const NAV_ITEMS: Array<{ key: PageKey; label: string }> = [
  { key: 'cash_receive', label: 'Cash Receive' },
  { key: 'cash_payment', label: 'Cash Payment' },
  { key: 'eod_drawer', label: 'EOD Cash Drawer' },
  { key: 'todo_task', label: 'To Do Task' },
  { key: 'calculators', label: 'DPS & Calculators' },
  { key: 'commissions', label: 'Commission / Income' },
  { key: 'expenses', label: 'Operational Expenses' },
  { key: 'monthly_pnl', label: 'Monthly P&L' },
  { key: 'profile', label: 'Outlet & Profile' },
  { key: 'super_admin', label: 'Super-Admin' },
];

export default function App() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [outlet, setOutlet] = useState<OutletProfile | null>(null);
  const [page, setPage] = useState<PageKey>('cash_receive');

  const [receives, setReceives] = useState<CashTxRow[]>([]);
  const [payments, setPayments] = useState<CashTxRow[]>([]);
  const [tasks, setTasks] = useState<TodoTaskRow[]>([]);
  const [commissions, setCommissions] = useState<PnlRow[]>([]);
  const [expenses, setExpenses] = useState<PnlRow[]>([]);
  const [bookings, setBookings] = useState<LargeWithdrawalRow[]>([]);

  const loadWorkspace = useCallback(async () => {
  const { data: profileRow, error: profileError } = await supabase
      .from('outlet_users')
      .select('user_id, login_code, full_name, role, outlet_id')
      .eq('user_id', authUser.id)
      .single();

    if (profileError || !profileRow) {
      setAuthError(profileError ? `Profile error: ${profileError.message}` : 'User profile not found in outlet_users.');
      setUser(null);
      return;
    }

   // src/App.tsx
import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from './lib/supabase';
import { TopBarHeader } from './components/TopBarHeader';
import { AllPages, PageKey } from './pages/AllPages';
import {
  CashTxRow,
  LargeWithdrawalRow,
  OutletProfile,
  PnlRow,
  SessionUser,
  TodoTaskRow,
} from './types';
import { emptyNotes, extractNotesFromDb } from './constants';
import './styles/print.css';

const NAV_ITEMS: Array<{ key: PageKey; label: string }> = [
  { key: 'cash_receive', label: 'Cash Receive' },
  { key: 'cash_payment', label: 'Cash Payment' },
  { key: 'eod_drawer', label: 'EOD Cash Drawer' },
  { key: 'todo_task', label: 'To Do Task' },
  { key: 'calculators', label: 'DPS & Calculators' },
  { key: 'commissions', label: 'Commission / Income' },
  { key: 'expenses', label: 'Operational Expenses' },
  { key: 'monthly_pnl', label: 'Monthly P&L' },
  { key: 'profile', label: 'Outlet & Profile' },
  { key: 'super_admin', label: 'Super-Admin' },
];

export default function App() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [outlet, setOutlet] = useState<OutletProfile | null>(null);
  const [page, setPage] = useState<PageKey>('cash_receive');

  const [receives, setReceives] = useState<CashTxRow[]>([]);
  const [payments, setPayments] = useState<CashTxRow[]>([]);
  const [tasks, setTasks] = useState<TodoTaskRow[]>([]);
  const [commissions, setCommissions] = useState<PnlRow[]>([]);
  const [expenses, setExpenses] = useState<PnlRow[]>([]);
  const [bookings, setBookings] = useState<LargeWithdrawalRow[]>([]);

  const loadWorkspace = useCallback(async () => {
    const { data: sessionData } = await supabase.auth.getSession();
    const authUser = sessionData.session?.user;
    if (!authUser) {
      setUser(null);
      return;
    }

    const { data: profileRow } = await supabase
      .from('outlet_users')
      .select('user_id, login_code, full_name, role, outlet_id')
      .eq('user_id', authUser.id)
      .single();

    if (!profileRow) return;
    setUser(profileRow as SessionUser);

    if (profileRow.role === 'super_admin') {
      setPage('super_admin');
      setOutlet({
        outlet_id: 'SYS-ADMIN',
        outlet_name: 'System Administration',
        bank_name: 'Agent Banking Portal',
        email_address: '',
        controlling_branch: '',
        district: '',
        phone: '',
        address: '',
        status: 'active',
        trial_ends_at: '',
        subscription_plan: 'yearly',
        subscription_expires_at: '2099-12-31T23:59:59Z',
        initial_cash: 0,
        initial_notes: emptyNotes(),
        low_cash_threshold: 0,
        low_note_thresholds: { 100: 0, 50: 0, 20: 0, 10: 0 },
      });
      return;
    }

    const { data: outletRow } = await supabase
      .from('outlets')
      .select('*')
      .eq('outlet_id', profileRow.outlet_id)
      .single();

    if (outletRow) {
      setOutlet({
        ...(outletRow as OutletProfile),
        initial_notes: extractNotesFromDb(outletRow, 'initial_notes_'),
        low_note_thresholds: {
          100: Number(outletRow.low_note_100_threshold || 0),
          50: Number(outletRow.low_note_50_threshold || 0),
          20: Number(outletRow.low_note_20_threshold || 0),
          10: Number(outletRow.low_note_10_threshold || 0),
        },
      });
    }

    const [recRes, payRes, taskRes, comRes, expRes, bookRes] = await Promise.all([
      supabase.from('cash_receives').select('*').order('created_at', { ascending: false }),
      supabase.from('cash_payments').select('*').order('created_at', { ascending: false }),
      supabase.from('todo_tasks').select('*').order('created_at', { ascending: false }),
      supabase.from('commissions').select('*').order('entry_date', { ascending: false }),
      supabase.from('expenses').select('*').order('entry_date', { ascending: false }),
      supabase.from('large_withdrawal_bookings').select('*').order('expected_date', { ascending: true }),
    ]);

    setReceives(
      (recRes.data || []).map((r) => ({
        ...r,
        notes: extractNotesFromDb(r, 'notes_'),
      })) as CashTxRow[]
    );
    setPayments(
      (payRes.data || []).map((p) => ({
        ...p,
        notes: extractNotesFromDb(p, 'notes_'),
      })) as CashTxRow[]
    );
    setTasks((taskRes.data || []) as TodoTaskRow[]);
    setCommissions(
      (comRes.data || []).map((c) => ({
        id: c.id,
        outlet_id: c.outlet_id,
        entry_date: c.entry_date,
        category: c.source_category,
        amount: Number(c.amount),
        description: c.description,
        edit_reason: c.edit_reason,
      }))
    );
    setExpenses(
      (expRes.data || []).map((e) => ({
        id: e.id,
        outlet_id: e.outlet_id,
        entry_date: e.entry_date,
        category: e.expense_category,
        amount: Number(e.amount),
        description: e.description,
        edit_reason: e.edit_reason,
      }))
    );
    setBookings((bookRes.data || []) as LargeWithdrawalRow[]);
  }, []);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setAuthError(error.message);
      return;
    }
    await loadWorkspace();
  };

  if (!user || !outlet) {
    return (
      <div style={{ maxWidth: 380, margin: '80px auto', padding: 24, border: '1px solid #d1d5db', borderRadius: 8 }}>
        <h2>Agent Banking Sign In</h2>
        <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <input
            type="email"
            placeholder="Assigned ID Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <input
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <button type="submit">Sign In</button>
        </form>
        {authError && <p style={{ color: '#b91c1c' }}>{authError}</p>}
      </div>
    );
  }

  const now = Date.now();
  const isWritable =
    user.role === 'super_admin' ||
    (outlet.status === 'active' &&
      (new Date(outlet.trial_ends_at).getTime() > now ||
        new Date(outlet.subscription_expires_at).getTime() > now));

  const visibleNav = NAV_ITEMS.filter((n) =>
    user.role === 'super_admin' ? n.key === 'super_admin' : n.key !== 'super_admin'
  );

  return (
    <div style={{ minHeight: '100vh', background: '#f9fafb' }}>
      <TopBarHeader outletName={outlet.outlet_name} bankName={outlet.bank_name} />

      {!isWritable && (
        <div
          className="no-print"
          style={{
            background: '#fef2f2',
            color: '#991b1b',
            padding: '8px 18px',
            borderBottom: '1px solid #fca5a5',
            fontSize: 13,
          }}
        >
          Outlet trial/subscription expired or outlet suspended — write & edit operations are locked. Contact
          Super-Admin to renew subscription.
        </div>
      )}

      <nav
        className="no-print"
        style={{
          display: 'flex',
          gap: 6,
          padding: '8px 18px',
          background: '#ffffff',
          borderBottom: '1px solid #e5e7eb',
          flexWrap: 'wrap',
        }}
      >
        {visibleNav.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setPage(item.key)}
            style={{
              padding: '6px 10px',
              fontWeight: page === item.key ? 700 : 400,
              background: page === item.key ? '#dbeafe' : '#f9fafb',
              border: '1px solid #d1d5db',
              borderRadius: 4,
            }}
          >
            {item.label}
          </button>
        ))}
        <button
          type="button"
          onClick={async () => {
            await supabase.auth.signOut();
            setUser(null);
          }}
          style={{ marginLeft: 'auto', padding: '6px 10px' }}
        >
          Sign Out
        </button>
      </nav>

      <AllPages
        page={page}
        user={user}
        outlet={outlet}
        isWritable={isWritable}
        receives={receives}
        payments={payments}
        tasks={tasks}
        commissions={commissions}
        expenses={expenses}
        bookings={bookings}
        onRefresh={loadWorkspace}
      />
    </div>
  );
}