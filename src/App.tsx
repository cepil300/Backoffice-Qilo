import { useCallback, useEffect, useMemo, useState } from 'react';
import type { RealtimePostgresChangesPayload, Session } from '@supabase/supabase-js';
import {
  BarChart3,
  Coffee,
  Loader2,
  LogOut,
  Package,
  RefreshCw,
  Settings,
  UtensilsCrossed,
} from 'lucide-react';
import {
  supabase,
  type BahanBaku,
  type HoldOrder,
  type LogStok,
  type MenuItem,
  type Profile,
  type ShiftKasir,
  type Transaksi,
} from './lib/supabase';
import { formatNumber, formatRupiah, isLowStock, normalizeTimestamp } from './utils/format';
import { AuthView } from './components/AuthView';
import { DashboardPage } from './components/DashboardPage';
import { MenuPage } from './components/MenuPage';
import { InventoryPage } from './components/InventoryPage';
import { SettingsPage } from './components/SettingsPage';
import { ToastContainer, type ToastItem, type ToastType } from './components/Toast';

type NavTab = 'dashboard' | 'menus' | 'inventory' | 'settings';

const NAV_ITEMS: { id: NavTab; label: string; shortLabel: string; icon: typeof BarChart3 }[] = [
  { id: 'dashboard', label: 'Dashboard & Laporan', shortLabel: 'Laporan', icon: BarChart3 },
  { id: 'menus', label: 'Manajemen Menu', shortLabel: 'Menu', icon: UtensilsCrossed },
  { id: 'inventory', label: 'Stok Bahan Baku', shortLabel: 'Stok', icon: Package },
  { id: 'settings', label: 'Pengaturan Toko', shortLabel: 'Toko', icon: Settings },
];

type SyncRecord = {
  id: string;
  cloud_id?: string | null;
};

function mergeRealtimeRecord<T extends SyncRecord>(
  prev: T[],
  payload: RealtimePostgresChangesPayload<T>,
  sortFn?: (a: T, b: T) => number
): T[] {
  let next = prev;

  if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
    const incoming = payload.new as T | undefined;
    if (!incoming || !incoming.id) return prev;

    const existingIdx = prev.findIndex(
      (item) =>
        item.id === incoming.id ||
        (Boolean(incoming.cloud_id) && item.cloud_id === incoming.cloud_id)
    );

    if (existingIdx >= 0) {
      next = prev.map((item, idx) => (idx === existingIdx ? incoming : item));
    } else {
      next = [incoming, ...prev];
    }
  } else if (payload.eventType === 'DELETE') {
    const removed = payload.old as Partial<T> | undefined;
    if (!removed?.id && !removed?.cloud_id) return prev;
    next = prev.filter(
      (item) =>
        item.id !== removed.id &&
        (!removed.cloud_id || item.cloud_id !== removed.cloud_id)
    );
  }

  return sortFn ? [...next].sort(sortFn) : next;
}

function getSortableTimeMs(value: unknown): number {
  if (typeof value === 'number') return normalizeTimestamp(value);
  if (typeof value === 'string') {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) return normalizeTimestamp(numeric);
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

const sortTransaksiDesc = (a: Transaksi, b: Transaksi) =>
  normalizeTimestamp(b.tanggal) - normalizeTimestamp(a.tanggal);

const sortByNamaAsc = <T extends { nama?: string | null }>(a: T, b: T) =>
  (a.nama || '').localeCompare(b.nama || '', 'id-ID');

const sortLogStokDesc = (a: LogStok, b: LogStok) =>
  getSortableTimeMs(b.tanggal ?? b.created_at) - getSortableTimeMs(a.tanggal ?? a.created_at);

const sortShiftDesc = (a: ShiftKasir, b: ShiftKasir) =>
  getSortableTimeMs(b.waktu_buka ?? b.updated_at ?? b.created_at) -
  getSortableTimeMs(a.waktu_buka ?? a.updated_at ?? a.created_at);

const sortHoldOrderDesc = (a: HoldOrder, b: HoldOrder) =>
  getSortableTimeMs(b.updated_at ?? b.created_at) -
  getSortableTimeMs(a.updated_at ?? a.created_at);

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');

  const [profile, setProfile] = useState<Profile | null>(null);
  const [menus, setMenus] = useState<MenuItem[]>([]);
  const [bahanBaku, setBahanBaku] = useState<BahanBaku[]>([]);
  const [transaksi, setTransaksi] = useState<Transaksi[]>([]);
  const [shiftKasir, setShiftKasir] = useState<ShiftKasir[]>([]);
  const [logStok, setLogStok] = useState<LogStok[]>([]);
  const [holdOrders, setHoldOrders] = useState<HoldOrder[]>([]);
  const [dataLoading, setDataLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((type: ToastType, message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Check initial session & subscribe to auth state changes
  useEffect(() => {
    let mounted = true;

    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!mounted) return;
        if (error) {
          notify('error', `Gagal memeriksa sesi login: ${error.message}`);
        }
        setSession(data.session ?? null);
        setAuthChecking(false);
      })
      .catch(() => {
        if (mounted) setAuthChecking(false);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      if (!nextSession) {
        setProfile(null);
        setMenus([]);
        setBahanBaku([]);
        setTransaksi([]);
        setShiftKasir([]);
        setLogStok([]);
        setHoldOrders([]);
        setActiveTab('dashboard');
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [notify]);

  const userId = session?.user?.id ?? '';
  const userEmail = session?.user?.email ?? '';

  const fetchAllData = useCallback(
    async (silent = false) => {
      if (!userId) return;
      if (!silent) setDataLoading(true);
      else setSyncing(true);
      setDataError(null);

      try {
        const [
          profileRes,
          menusRes,
          bahanRes,
          trxRes,
          shiftRes,
          logStokRes,
          holdRes,
        ] = await Promise.all([
          supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
          supabase
            .from('menus')
            .select('*')
            .eq('user_id', userId)
            .order('nama', { ascending: true }),
          supabase
            .from('bahan_baku')
            .select('*')
            .eq('user_id', userId)
            .order('nama', { ascending: true }),
          supabase
            .from('transaksi')
            .select('*')
            .eq('user_id', userId)
            .order('tanggal', { ascending: false }),
          supabase.from('shift_kasir').select('*').eq('user_id', userId).limit(100),
          supabase.from('log_stok').select('*').eq('user_id', userId).limit(150),
          supabase.from('hold_orders').select('*').eq('user_id', userId).limit(100),
        ]);

        if (profileRes.error) throw profileRes.error;
        if (menusRes.error) throw menusRes.error;
        if (bahanRes.error) throw bahanRes.error;
        if (trxRes.error) throw trxRes.error;

        let resolvedProfile = profileRes.data as Profile | null;
        if (!resolvedProfile && session?.user) {
          const fallbackName =
            (session.user.user_metadata?.nama_toko as string | undefined) ||
            session.user.email?.split('@')[0] ||
            'Kedai Qilo';
          const { data: createdProfile } = await supabase
            .from('profiles')
            .upsert(
              {
                id: userId,
                nama_toko: fallbackName,
                owner_pin: '123456',
                updated_at: new Date().toISOString(),
              },
              { onConflict: 'id' }
            )
            .select('*')
            .maybeSingle();
          resolvedProfile = (createdProfile as Profile | null) ?? {
            id: userId,
            nama_toko: fallbackName,
            owner_pin: '123456',
            updated_at: new Date().toISOString(),
          };
        }

        setProfile(resolvedProfile);
        setMenus(((menusRes.data as MenuItem[]) ?? []).sort(sortByNamaAsc));
        setBahanBaku(((bahanRes.data as BahanBaku[]) ?? []).sort(sortByNamaAsc));
        setTransaksi(((trxRes.data as Transaksi[]) ?? []).sort(sortTransaksiDesc));

        if (!shiftRes.error && shiftRes.data) {
          setShiftKasir((shiftRes.data as ShiftKasir[]).sort(sortShiftDesc));
        }
        if (!logStokRes.error && logStokRes.data) {
          setLogStok((logStokRes.data as LogStok[]).sort(sortLogStokDesc));
        }
        if (!holdRes.error && holdRes.data) {
          setHoldOrders((holdRes.data as HoldOrder[]).sort(sortHoldOrderDesc));
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Gagal memuat data dari Supabase.';
        setDataError(msg);
        notify('error', msg);
      } finally {
        setDataLoading(false);
        setSyncing(false);
      }
    },
    [userId, session?.user, notify]
  );

  // Initial fetch + Multi-Device Supabase Realtime subscriptions
  useEffect(() => {
    if (!userId) return;
    fetchAllData(false);

    const channel = supabase
      .channel('qilo-backoffice-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'transaksi', filter: `user_id=eq.${userId}` },
        (payload) => {
          const typedPayload = payload as RealtimePostgresChangesPayload<Transaksi>;
          setTransaksi((prev) => mergeRealtimeRecord(prev, typedPayload, sortTransaksiDesc));
          if (typedPayload.eventType === 'INSERT' && typedPayload.new) {
            const trx = typedPayload.new;
            notify(
              'info',
              `Transaksi baru masuk: ${trx.nomor_struk || trx.id} (${formatRupiah(trx.total_bayar)})`
            );
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'menus', filter: `user_id=eq.${userId}` },
        (payload) => {
          const typedPayload = payload as RealtimePostgresChangesPayload<MenuItem>;
          setMenus((prev) => mergeRealtimeRecord(prev, typedPayload, sortByNamaAsc));
          if (
            (typedPayload.eventType === 'INSERT' || typedPayload.eventType === 'UPDATE') &&
            typedPayload.new?.is_produk_jadi &&
            Number(typedPayload.new.stok_langsung ?? 0) < 0
          ) {
            notify(
              'error',
              `Peringatan Selisih Offline: Stok ${typedPayload.new.nama} minus (${formatNumber(typedPayload.new.stok_langsung)}). Harap cek fisik barang atau sesuaikan stok.`
            );
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'bahan_baku', filter: `user_id=eq.${userId}` },
        (payload) => {
          const typedPayload = payload as RealtimePostgresChangesPayload<BahanBaku>;
          setBahanBaku((prev) => mergeRealtimeRecord(prev, typedPayload, sortByNamaAsc));
          if (
            (typedPayload.eventType === 'INSERT' || typedPayload.eventType === 'UPDATE') &&
            typedPayload.new &&
            Number(typedPayload.new.stok ?? 0) < 0
          ) {
            notify(
              'error',
              `Peringatan Selisih Offline: Stok ${typedPayload.new.nama} minus (${formatNumber(typedPayload.new.stok)}). Harap cek fisik barang atau sesuaikan stok.`
            );
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'shift_kasir', filter: `user_id=eq.${userId}` },
        (payload) => {
          const typedPayload = payload as RealtimePostgresChangesPayload<ShiftKasir>;
          setShiftKasir((prev) => mergeRealtimeRecord(prev, typedPayload, sortShiftDesc));
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'log_stok', filter: `user_id=eq.${userId}` },
        (payload) => {
          const typedPayload = payload as RealtimePostgresChangesPayload<LogStok>;
          setLogStok((prev) =>
            mergeRealtimeRecord(prev, typedPayload, sortLogStokDesc).slice(0, 150)
          );
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'hold_orders', filter: `user_id=eq.${userId}` },
        (payload) => {
          const typedPayload = payload as RealtimePostgresChangesPayload<HoldOrder>;
          setHoldOrders((prev) => mergeRealtimeRecord(prev, typedPayload, sortHoldOrderDesc));
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles', filter: `id=eq.${userId}` },
        (payload) => {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            setProfile((payload.new as Profile) ?? null);
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, fetchAllData, notify]);

  const handleLogout = async () => {
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      notify('info', 'Anda telah keluar dari sesi Qilo POS Backoffice.');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal keluar dari akun.';
      notify('error', msg);
    }
  };

  const lowStockCount = useMemo(
    () => bahanBaku.filter((b) => isLowStock(b.stok, b.satuan)).length,
    [bahanBaku]
  );

  const storeName = profile?.nama_toko?.trim() || 'Kedai Qilo POS';

  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#F4F8FB] flex flex-col items-center justify-center gap-3">
        <div className="w-11 h-11 rounded-2xl bg-[#00A2E8] flex items-center justify-center text-white">
          <Coffee className="w-6 h-6" />
        </div>
        <div className="flex items-center gap-2 text-sm font-medium text-[#0F172A]">
          <Loader2 className="w-4 h-4 animate-spin text-[#00A2E8]" />
          <span>Memuat sesi Qilo POS...</span>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <>
        <AuthView onAuthSuccess={() => notify('success', 'Berhasil masuk ke Qilo POS Backoffice.')} />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[#F4F8FB] text-[#0F172A] flex flex-col lg:flex-row">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-[264px] lg:fixed lg:inset-y-0 lg:left-0 bg-white border-r border-[#DCE7F0] z-30">
        {/* Brand Header */}
        <div className="p-6 border-b border-[#E6EEF5]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#00A2E8] flex items-center justify-center text-white shrink-0">
              <Coffee className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <span className="text-base font-bold text-[#0F172A] block truncate">
                {storeName}
              </span>
              <span className="text-xs text-[#64748B] block truncate">Qilo POS Backoffice</span>
            </div>
          </div>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 p-4 space-y-1.5 overflow-y-auto" aria-label="Menu utama">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-[#00A2E8] text-white'
                    : 'text-[#475569] hover:bg-[#F4F8FB] hover:text-[#0F172A]'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : ''}`} />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'inventory' && lowStockCount > 0 && (
                  <span
                    className={`px-2 py-0.5 text-[11px] font-mono font-bold rounded-md shrink-0 ${
                      isActive
                        ? 'bg-red-500 text-white'
                        : 'bg-red-50 text-red-700 border border-red-200'
                    }`}
                  >
                    {lowStockCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Account & Logout Footer */}
        <div className="p-4 border-t border-[#E6EEF5] space-y-3">
          <div className="px-3 py-2.5 rounded-xl bg-[#F4F8FB] border border-[#E6EEF5]">
            <span className="text-[11px] text-[#64748B] block">Akun Terhubung</span>
            <span className="text-xs font-semibold text-[#0F172A] block truncate mt-0.5">
              {userEmail}
            </span>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-red-700 bg-white hover:bg-red-50 border border-[#DCE7F0] hover:border-red-200 rounded-xl transition-colors whitespace-nowrap"
          >
            <LogOut className="w-4 h-4" />
            Logout
          </button>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="lg:hidden sticky top-0 z-30 bg-white border-b border-[#DCE7F0] px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#00A2E8] flex items-center justify-center text-white shrink-0">
            <Coffee className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <span className="text-sm font-bold text-[#0F172A] block truncate">{storeName}</span>
            <span className="text-[11px] text-[#64748B] block truncate">{userEmail}</span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => fetchAllData(true)}
            aria-label="Muat ulang data"
            className="p-2 text-[#0077AD] bg-[#F4F8FB] border border-[#DCE7F0] rounded-lg"
          >
            <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-white border border-[#DCE7F0] rounded-lg whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Logout
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-[264px] flex flex-col min-h-screen pb-20 lg:pb-0">
        {/* Desktop Context Top Bar */}
        <div className="hidden lg:flex items-center justify-between gap-6 px-8 py-4 bg-white/85 backdrop-blur-xs border-b border-[#E6EEF5] sticky top-0 z-20">
          <div className="flex items-center gap-2 text-xs text-[#475569]">
            <span className="font-semibold text-[#0077AD]">{storeName}</span>
            <span aria-hidden="true">/</span>
            <span>{NAV_ITEMS.find((n) => n.id === activeTab)?.label}</span>
          </div>

          <button
            type="button"
            onClick={() => fetchAllData(true)}
            disabled={syncing || dataLoading}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold text-[#0077AD] bg-[#F4F8FB] hover:bg-[#E8F7FE] border border-[#CBD9E6] rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Menyinkronkan...' : 'Sinkronkan Data'}
          </button>
        </div>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1360px] w-full mx-auto">
          {dataError && (
            <div className="mb-6 p-4 rounded-xl bg-red-50 border border-red-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-red-800">
              <span>Gagal menyinkronkan data: {dataError}</span>
              <button
                type="button"
                onClick={() => fetchAllData(false)}
                className="px-3.5 py-1.5 bg-white border border-red-200 text-red-700 text-xs font-semibold rounded-lg self-start sm:self-auto"
              >
                Coba Lagi
              </button>
            </div>
          )}

          {activeTab === 'dashboard' && (
            <DashboardPage
              userId={userId}
              transaksi={transaksi}
              bahanBaku={bahanBaku}
              menus={menus}
              shiftKasir={shiftKasir}
              holdOrders={holdOrders}
              loading={dataLoading}
              onRefresh={() => fetchAllData(true)}
              onNotify={notify}
            />
          )}

          {activeTab === 'menus' && (
            <MenuPage
              userId={userId}
              menus={menus}
              loading={dataLoading}
              onRefresh={() => fetchAllData(true)}
              onNotify={notify}
            />
          )}

          {activeTab === 'inventory' && (
            <InventoryPage
              userId={userId}
              bahanBaku={bahanBaku}
              menus={menus}
              logStok={logStok}
              loading={dataLoading}
              onRefresh={() => fetchAllData(true)}
              onNotify={notify}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsPage
              userId={userId}
              userEmail={userEmail}
              profile={profile}
              menus={menus}
              bahanBaku={bahanBaku}
              transaksi={transaksi}
              shiftKasir={shiftKasir}
              logStok={logStok}
              holdOrders={holdOrders}
              onProfileUpdated={() => fetchAllData(true)}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-[#DCE7F0] grid grid-cols-4 px-1 py-1.5"
        aria-label="Navigasi mobile"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`relative flex flex-col items-center justify-center py-1.5 px-1 rounded-xl text-[11px] font-semibold transition-colors whitespace-nowrap ${
                isActive ? 'text-[#0077AD] bg-[#E8F7FE]' : 'text-[#64748B]'
              }`}
            >
              <Icon className={`w-4 h-4 mb-0.5 ${isActive ? 'text-[#00A2E8]' : ''}`} />
              <span>{item.shortLabel}</span>
              {item.id === 'inventory' && lowStockCount > 0 && (
                <span className="absolute top-1 right-3 px-1.5 py-0 text-[10px] font-mono font-bold bg-red-600 text-white rounded-full leading-tight">
                  {lowStockCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
