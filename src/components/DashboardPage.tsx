import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Calendar,
  Clock,
  Download,
  Loader2,
  PlusCircle,
  Receipt,
  Search,
  X,
  TrendingUp,
  Wallet,
  ShoppingBag,
  Layers,
  UserCheck,
} from 'lucide-react';
import {
  catatPengeluaranKas,
  generateCloudId,
  type BahanBaku,
  type HoldOrder,
  type MenuItem,
  type ShiftKasir,
  type Transaksi,
} from '../lib/supabase';
import {
  downloadCsv,
  formatDateKey,
  formatDateTime,
  formatNumber,
  formatRupiah,
  normalizeTimestamp,
  parseTransaksiItems,
} from '../utils/format';
import { SalesChart, type DailySalesPoint } from './SalesChart';

type TimeRange = 'today' | '7d' | 'month' | 'all' | 'custom';

interface DashboardPageProps {
  userId?: string;
  transaksi: Transaksi[];
  bahanBaku?: BahanBaku[];
  menus?: MenuItem[];
  shiftKasir?: ShiftKasir[];
  holdOrders?: HoldOrder[];
  loading: boolean;
  onRefresh?: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

const TIME_RANGES: { id: TimeRange; label: string }[] = [
  { id: 'today', label: 'Hari Ini' },
  { id: '7d', label: '7 Hari Terakhir' },
  { id: 'month', label: 'Bulan Ini' },
  { id: 'all', label: 'Semua Waktu' },
  { id: 'custom', label: 'Rentang Tanggal' },
];

function toLocalDateInput(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseLocalDateBoundary(dateStr: string, endOfDay: boolean): number | null {
  if (!dateStr) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return null;
  return endOfDay
    ? new Date(y, m - 1, d, 23, 59, 59, 999).getTime()
    : new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
}

const EXPENSE_CATEGORIES = [
  'Kulakan Bahan Baku',
  'Operasional Kedai',
  'Listrik & Air',
  'Gaji & Bonus',
  'Lainnya',
];

export function DashboardPage({
  userId,
  transaksi,
  bahanBaku = [],
  menus = [],
  shiftKasir = [],
  holdOrders = [],
  loading,
  onRefresh,
  onNotify,
}: DashboardPageProps) {
  const [range, setRange] = useState<TimeRange>('7d');
  const [customStart, setCustomStart] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 6);
    return toLocalDateInput(d);
  });
  const [customEnd, setCustomEnd] = useState<string>(() => toLocalDateInput(new Date()));
  const [searchQuery, setSearchQuery] = useState('');
  const [paymentFilter, setPaymentFilter] = useState<string>('ALL');
  const [selectedReceipt, setSelectedReceipt] = useState<Transaksi | null>(null);

  // Cash Expense Modal
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [expenseKategori, setExpenseKategori] = useState('Operasional Kedai');
  const [expenseKeterangan, setExpenseKeterangan] = useState('');
  const [expenseJumlah, setExpenseJumlah] = useState('');
  const [savingExpense, setSavingExpense] = useState(false);

  const rangeFiltered = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOf7Days = startOfToday - 6 * 24 * 60 * 60 * 1000;
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

    const rawStartMs = range === 'custom' ? parseLocalDateBoundary(customStart, false) : null;
    const rawEndMs = range === 'custom' ? parseLocalDateBoundary(customEnd, true) : null;
    const customStartMs =
      rawStartMs !== null && rawEndMs !== null && rawStartMs > rawEndMs
        ? parseLocalDateBoundary(customEnd, false)
        : rawStartMs;
    const customEndMs =
      rawStartMs !== null && rawEndMs !== null && rawStartMs > rawEndMs
        ? parseLocalDateBoundary(customStart, true)
        : rawEndMs;

    return transaksi.filter((t) => {
      if (range === 'all') return true;
      const ms = normalizeTimestamp(t.tanggal);
      if (!ms) return false;
      if (range === 'today') return ms >= startOfToday;
      if (range === '7d') return ms >= startOf7Days;
      if (range === 'month') return ms >= startOfMonth;
      if (range === 'custom') {
        if (customStartMs !== null && ms < customStartMs) return false;
        if (customEndMs !== null && ms > customEndMs) return false;
        return true;
      }
      return true;
    });
  }, [transaksi, range, customStart, customEnd]);

  const paymentMethods = useMemo(() => {
    const set = new Set<string>();
    rangeFiltered.forEach((t) => {
      if (t.metode_bayar?.trim()) set.add(t.metode_bayar.trim());
    });
    return Array.from(set).sort();
  }, [rangeFiltered]);

  const tableRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rangeFiltered.filter((t) => {
      if (paymentFilter !== 'ALL' && (t.metode_bayar || '').trim() !== paymentFilter) {
        return false;
      }
      if (!q) return true;
      return (
        (t.nomor_struk || '').toLowerCase().includes(q) ||
        (t.nama_kasir || '').toLowerCase().includes(q) ||
        (t.metode_bayar || '').toLowerCase().includes(q)
      );
    });
  }, [rangeFiltered, paymentFilter, searchQuery]);

  const metrics = useMemo(() => {
    let omzet = 0;
    let hpp = 0;
    for (const t of rangeFiltered) {
      omzet += Number(t.total_bayar ?? 0);
      hpp += Number(t.total_hpp ?? 0);
    }
    return {
      omzet,
      hpp,
      laba: omzet - hpp,
      count: rangeFiltered.length,
    };
  }, [rangeFiltered]);

  const activeShifts = useMemo(() => {
    return shiftKasir.filter((s) => {
      const st = (s.status || '').toLowerCase();
      if (st === 'closed' || st === 'tutup' || st === 'selesai') return false;
      if (st === 'open' || st === 'buka' || st === 'aktif') return true;
      return !s.waktu_tutup;
    });
  }, [shiftKasir]);

  const activeHoldOrders = useMemo(() => {
    return holdOrders.filter((h) => {
      const st = (h.status || '').toLowerCase();
      return st !== 'completed' && st !== 'cancelled' && st !== 'selesai' && st !== 'batal';
    });
  }, [holdOrders]);

  const negativeStockItems = useMemo(() => {
    const bahanNeg = bahanBaku
      .filter((item) => Number(item.stok ?? 0) < 0)
      .map((item) => ({
        key: `bahan-${item.id}`,
        nama: item.nama,
        stok: Number(item.stok ?? 0),
      }));
    const menuNeg = menus
      .filter((m) => m.is_produk_jadi && Number(m.stok_langsung ?? 0) < 0)
      .map((m) => ({
        key: `menu-${m.id}`,
        nama: m.nama,
        stok: Number(m.stok_langsung ?? 0),
      }));
    return [...bahanNeg, ...menuNeg];
  }, [bahanBaku, menus]);

  const dailySeries = useMemo<DailySalesPoint[]>(() => {
    const map = new Map<string, DailySalesPoint>();
    for (const t of rangeFiltered) {
      const key = formatDateKey(t.tanggal);
      if (!key) continue;
      const existing = map.get(key) ?? { dateKey: key, omzet: 0, laba: 0, count: 0 };
      const bayar = Number(t.total_bayar ?? 0);
      const hpp = Number(t.total_hpp ?? 0);
      existing.omzet += bayar;
      existing.laba += bayar - hpp;
      existing.count += 1;
      map.set(key, existing);
    }
    return Array.from(map.values()).sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  }, [rangeFiltered]);

  const handleExportCsv = () => {
    if (tableRows.length === 0) {
      onNotify('info', 'Tidak ada data transaksi untuk diekspor pada filter ini.');
      return;
    }

    const headers = [
      'Nomor Struk',
      'Waktu',
      'Kasir',
      'Metode Bayar',
      'Total Omzet (Rp)',
      'Total HPP (Rp)',
      'Laba Bersih (Rp)',
    ];

    const rows = tableRows.map((t) => {
      const bayar = Number(t.total_bayar ?? 0);
      const hpp = Number(t.total_hpp ?? 0);
      return [
        t.nomor_struk || t.id,
        formatDateTime(t.tanggal),
        t.nama_kasir || '-',
        t.metode_bayar || '-',
        bayar,
        hpp,
        bayar - hpp,
      ];
    });

    const stamp = new Date().toISOString().slice(0, 10);
    const rangeSlug =
      range === 'custom'
        ? `${customStart || 'awal'}-sd-${customEnd || 'akhir'}`
        : range;
    downloadCsv(`laporan-penjualan-qilo-${rangeSlug}-${stamp}.csv`, headers, rows);
    onNotify('success', `Berhasil mengekspor ${tableRows.length} transaksi ke CSV.`);
  };

  const handleSaveExpense = async (e: FormEvent) => {
    e.preventDefault();
    if (!userId) return;

    const jumlah = Math.max(0, Math.round(Number(expenseJumlah) || 0));
    const ket = expenseKeterangan.trim();

    if (!ket) {
      onNotify('error', 'Keterangan pengeluaran tidak boleh kosong.');
      return;
    }
    if (jumlah <= 0) {
      onNotify('error', 'Nominal pengeluaran harus lebih dari 0.');
      return;
    }

    setSavingExpense(true);
    try {
      await catatPengeluaranKas({
        userId,
        kategori: expenseKategori,
        keterangan: ket,
        jumlah,
        cloudId: generateCloudId(),
        shiftId: activeShifts[0]?.id ?? null,
      });

      if (onRefresh) await onRefresh();
      onNotify('success', `Pengeluaran kas "${ket}" (${formatRupiah(jumlah)}) berhasil dicatat.`);
      setExpenseKeterangan('');
      setExpenseJumlah('');
      setExpenseOpen(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal mencatat pengeluaran kas.';
      onNotify('error', msg);
    } finally {
      setSavingExpense(false);
    }
  };

  const parsedReceipt = useMemo(() => {
    if (!selectedReceipt) return null;
    return parseTransaksiItems(selectedReceipt.items_json);
  }, [selectedReceipt]);

  return (
    <div className="space-y-6">
      {/* Page Header & Time Range Filter */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0F172A] tracking-tight">
            Dashboard &amp; Laporan Keuangan
          </h1>
          <p className="text-sm text-[#475569] mt-1">
            Ringkasan omzet, modal HPP, laba bersih, dan riwayat struk kasir secara real-time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start md:self-auto">
          {userId && (
            <button
              type="button"
              onClick={() => setExpenseOpen(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#0077AD] bg-white hover:bg-[#E8F7FE] border border-[#CBD9E6] rounded-xl transition-colors whitespace-nowrap shrink-0"
            >
              <PlusCircle className="w-4 h-4 text-[#00A2E8]" />
              Catat Pengeluaran Kas
            </button>
          )}

          <div className="relative">
            <Calendar className="w-4 h-4 text-[#00A2E8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={range}
              onChange={(e) => setRange(e.target.value as TimeRange)}
              aria-label="Filter rentang waktu"
              className="pl-9 pr-8 py-2 text-xs sm:text-sm font-medium bg-white border border-[#DCE7F0] rounded-xl text-[#0F172A] focus:outline-none focus:border-[#00A2E8] cursor-pointer"
            >
              {TIME_RANGES.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>

          {range === 'custom' && (
            <div className="flex flex-wrap items-center gap-2 bg-white border border-[#DCE7F0] rounded-xl px-3 py-1.5">
              <div className="flex items-center gap-1.5">
                <label htmlFor="filter-start-date" className="text-xs text-[#64748B] font-medium">
                  Dari
                </label>
                <input
                  id="filter-start-date"
                  type="date"
                  value={customStart}
                  max={customEnd || undefined}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="px-2 py-1 text-xs sm:text-sm bg-[#F4F8FB] border border-[#CBD9E6] rounded-lg text-[#0F172A] font-mono focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                />
              </div>
              <span className="text-xs text-[#94A3B8]">-</span>
              <div className="flex items-center gap-1.5">
                <label htmlFor="filter-end-date" className="text-xs text-[#64748B] font-medium">
                  Sampai
                </label>
                <input
                  id="filter-end-date"
                  type="date"
                  value={customEnd}
                  min={customStart || undefined}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="px-2 py-1 text-xs sm:text-sm bg-[#F4F8FB] border border-[#CBD9E6] rounded-lg text-[#0F172A] font-mono focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Negative Stock Offline Warning Card */}
      {negativeStockItems.length > 0 && (
        <div
          role="alert"
          className="bg-red-50 border border-red-300 rounded-2xl p-4 sm:p-5 text-red-900 space-y-2"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-red-800">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            <span>Peringatan Selisih Stok Offline</span>
          </div>
          <ul className="space-y-1.5 text-sm text-red-800">
            {negativeStockItems.map((item) => (
              <li key={item.key} className="leading-relaxed">
                Peringatan Selisih Offline: Stok <span className="font-semibold">{item.nama}</span> minus (
                <span className="font-mono font-bold">{formatNumber(item.stok)}</span>). Harap cek fisik barang atau sesuaikan stok.
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 4 KPI Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-[#DCE7F0] rounded-2xl p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#475569]">Total Omzet</span>
            <Wallet className="w-4 h-4 text-[#00A2E8]" />
          </div>
          {loading ? (
            <div className="h-8 w-36 bg-[#E4EDF5] rounded mt-3 animate-pulse" />
          ) : (
            <p className="mt-2.5 text-2xl font-bold text-[#0F172A] font-mono tabular-nums tracking-tight">
              {formatRupiah(metrics.omzet)}
            </p>
          )}
          <p className="mt-1.5 text-xs text-[#64748B]">Pendapatan kotor penjualan</p>
        </div>

        <div className="bg-white border border-[#DCE7F0] rounded-2xl p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#475569]">Total Modal / HPP</span>
            <Layers className="w-4 h-4 text-[#64748B]" />
          </div>
          {loading ? (
            <div className="h-8 w-36 bg-[#E4EDF5] rounded mt-3 animate-pulse" />
          ) : (
            <p className="mt-2.5 text-2xl font-bold text-[#0F172A] font-mono tabular-nums tracking-tight">
              {formatRupiah(metrics.hpp)}
            </p>
          )}
          <p className="mt-1.5 text-xs text-[#64748B]">Harga pokok produksi terjual</p>
        </div>

        <div className="bg-white border border-[#DCE7F0] rounded-2xl p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#475569]">Laba Bersih</span>
            <TrendingUp className="w-4 h-4 text-emerald-600" />
          </div>
          {loading ? (
            <div className="h-8 w-36 bg-[#E4EDF5] rounded mt-3 animate-pulse" />
          ) : (
            <p
              className={`mt-2.5 text-2xl font-bold font-mono tabular-nums tracking-tight ${
                metrics.laba >= 0 ? 'text-[#0077AD]' : 'text-red-600'
              }`}
            >
              {formatRupiah(metrics.laba)}
            </p>
          )}
          <p className="mt-1.5 text-xs text-[#64748B]">
            {metrics.omzet > 0
              ? `Margin ${((metrics.laba / metrics.omzet) * 100).toFixed(1)}% dari omzet`
              : 'Selisih omzet dikurangi HPP'}
          </p>
        </div>

        <div className="bg-white border border-[#DCE7F0] rounded-2xl p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#475569]">Jumlah Transaksi</span>
            <ShoppingBag className="w-4 h-4 text-[#00A2E8]" />
          </div>
          {loading ? (
            <div className="h-8 w-20 bg-[#E4EDF5] rounded mt-3 animate-pulse" />
          ) : (
            <p className="mt-2.5 text-2xl font-bold text-[#0F172A] font-mono tabular-nums tracking-tight">
              {metrics.count.toLocaleString('id-ID')}
            </p>
          )}
          <p className="mt-1.5 text-xs text-[#64748B]">
            {metrics.count > 0
              ? `Rata-rata ${formatRupiah(Math.round(metrics.omzet / metrics.count))} / struk`
              : 'Total struk tercatat'}
          </p>
        </div>
      </div>

      {/* Multi-Device Active Shifts & Hold Orders Strip */}
      {(shiftKasir.length > 0 || holdOrders.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white border border-[#DCE7F0] rounded-2xl p-5 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-medium text-[#475569]">
                <UserCheck className="w-4 h-4 text-[#00A2E8]" />
                <span>Shift Kasir Aktif</span>
              </div>
              <p className="mt-1.5 text-xl font-bold text-[#0F172A] font-mono tabular-nums">
                {activeShifts.length} perangkat
              </p>
              <p className="mt-1 text-xs text-[#64748B] truncate">
                {activeShifts.length > 0
                  ? activeShifts.map((s) => s.nama_kasir || 'Kasir').join(', ')
                  : `${shiftKasir.length} riwayat shift tersinkron`}
              </p>
            </div>
            {activeShifts[0]?.modal_awal !== undefined && activeShifts[0]?.modal_awal !== null && (
              <div className="text-right shrink-0">
                <span className="text-[11px] text-[#64748B] block">Modal Awal Shift</span>
                <span className="text-sm font-mono font-semibold text-[#0077AD]">
                  {formatRupiah(activeShifts[0].modal_awal)}
                </span>
              </div>
            )}
          </div>

          <div className="bg-white border border-[#DCE7F0] rounded-2xl p-5 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-medium text-[#475569]">
                <Clock className="w-4 h-4 text-amber-600" />
                <span>Pesanan Tertahan (Hold Orders)</span>
              </div>
              <p className="mt-1.5 text-xl font-bold text-[#0F172A] font-mono tabular-nums">
                {activeHoldOrders.length} pesanan
              </p>
              <p className="mt-1 text-xs text-[#64748B] truncate">
                {activeHoldOrders.length > 0
                  ? activeHoldOrders
                      .slice(0, 3)
                      .map((h) => h.nama_pelanggan || h.meja || 'Meja')
                      .join(', ')
                  : 'Tidak ada tagihan tertunda di kasir'}
              </p>
            </div>
            {activeHoldOrders.length > 0 && (
              <div className="text-right shrink-0">
                <span className="text-[11px] text-[#64748B] block">Total Tertahan</span>
                <span className="text-sm font-mono font-semibold text-[#0F172A]">
                  {formatRupiah(
                    activeHoldOrders.reduce((acc, h) => acc + Number(h.total ?? 0), 0)
                  )}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Daily Sales Chart */}
      <section className="bg-white border border-[#DCE7F0] rounded-2xl p-5 sm:p-6">
        <div className="mb-4">
          <h2 className="text-base font-semibold text-[#0F172A]">Grafik Penjualan Harian</h2>
          <p className="text-xs text-[#475569] mt-0.5">
            Perbandingan total omzet dan laba bersih per tanggal
          </p>
        </div>
        <SalesChart data={dailySeries} loading={loading} />
      </section>

      {/* Transaction History Table */}
      <section className="bg-white border border-[#DCE7F0] rounded-2xl overflow-hidden">
        <div className="p-5 sm:p-6 border-b border-[#E6EEF5] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#0F172A]">Riwayat Transaksi</h2>
            <p className="text-xs text-[#475569] mt-0.5">
              Menampilkan {tableRows.length} dari {rangeFiltered.length} transaksi pada rentang terpilih
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 sm:flex-initial min-w-[210px]">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari no. struk atau kasir..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
              />
            </div>

            <select
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value)}
              aria-label="Filter metode bayar"
              className="px-3 py-2 text-sm bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
            >
              <option value="ALL">Semua Metode</option>
              {paymentMethods.map((method) => (
                <option key={method} value={method}>
                  {method}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#0077AD] bg-[#F4F8FB] hover:bg-[#E8F7FE] border border-[#CBD9E6] rounded-xl transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4" />
              Ekspor CSV
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E6EEF5] bg-[#F4F8FB]/70 text-xs font-semibold text-[#475569]">
                <th className="py-3 px-5 whitespace-nowrap">Nomor Struk</th>
                <th className="py-3 px-4 whitespace-nowrap">Waktu</th>
                <th className="py-3 px-4 whitespace-nowrap">Kasir</th>
                <th className="py-3 px-4 whitespace-nowrap">Metode Bayar</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Total Bayar</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Laba</th>
                <th className="py-3 px-5 text-right whitespace-nowrap">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAF1F7] text-sm">
              {loading ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    <td className="py-3.5 px-5">
                      <div className="h-4 w-28 bg-[#E4EDF5] rounded" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-4 w-32 bg-[#E4EDF5] rounded" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-4 w-20 bg-[#E4EDF5] rounded" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-4 w-16 bg-[#E4EDF5] rounded" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-4 w-24 bg-[#E4EDF5] rounded ml-auto" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-4 w-20 bg-[#E4EDF5] rounded ml-auto" />
                    </td>
                    <td className="py-3.5 px-5">
                      <div className="h-7 w-28 bg-[#E4EDF5] rounded ml-auto" />
                    </td>
                  </tr>
                ))
              ) : tableRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-14 px-6 text-center">
                    <Receipt className="w-9 h-9 text-[#00A2E8]/60 mx-auto mb-2.5" />
                    <p className="text-sm font-semibold text-[#0F172A]">
                      Belum ada transaksi ditemukan
                    </p>
                    <p className="text-xs text-[#64748B] mt-1 max-w-md mx-auto">
                      Transaksi dari kasir Android Qilo POS akan muncul secara otomatis di sini saat pembayaran selesai.
                    </p>
                  </td>
                </tr>
              ) : (
                tableRows.map((trx) => {
                  const totalBayar = Number(trx.total_bayar ?? 0);
                  const totalHpp = Number(trx.total_hpp ?? 0);
                  const laba = totalBayar - totalHpp;

                  return (
                    <tr
                      key={trx.id}
                      className="hover:bg-[#F4F8FB] transition-colors"
                    >
                      <td className="py-3 px-5 font-mono text-xs font-semibold text-[#0077AD] whitespace-nowrap">
                        {trx.nomor_struk || trx.id}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#475569] font-mono tabular-nums whitespace-nowrap">
                        {formatDateTime(trx.tanggal)}
                      </td>
                      <td className="py-3 px-4 text-[#0F172A] whitespace-nowrap">
                        {trx.nama_kasir || '-'}
                      </td>
                      <td className="py-3 px-4 text-[#475569] whitespace-nowrap">
                        {trx.metode_bayar || '-'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#0F172A] whitespace-nowrap">
                        {formatRupiah(totalBayar)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                          laba >= 0 ? 'text-emerald-700' : 'text-red-600'
                        }`}
                      >
                        {formatRupiah(laba)}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setSelectedReceipt(trx)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0077AD] bg-[#F4F8FB] hover:bg-[#00A2E8] hover:text-white border border-[#CBD9E6] hover:border-[#00A2E8] rounded-lg transition-colors whitespace-nowrap"
                        >
                          <Receipt className="w-3.5 h-3.5" />
                          Lihat Detail Struk
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Cash Expense Modal */}
      {expenseOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="expense-modal-title"
        >
          <div className="w-full max-w-md bg-white border border-[#DCE7F0] rounded-2xl shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E6EEF5]">
              <div>
                <h2 id="expense-modal-title" className="text-lg font-bold text-[#0F172A]">
                  Catat Pengeluaran Kas
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Tersinkron otomatis dengan ID unik (<code className="font-mono">cloud_id</code>)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExpenseOpen(false)}
                disabled={savingExpense}
                aria-label="Tutup form pengeluaran"
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F4F8FB] transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveExpense}>
              <div className="p-6 space-y-4">
                <div>
                  <label htmlFor="exp-kategori" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Kategori Pengeluaran
                  </label>
                  <select
                    id="exp-kategori"
                    value={expenseKategori}
                    onChange={(e) => setExpenseKategori(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                  >
                    {EXPENSE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="exp-keterangan" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Keterangan
                  </label>
                  <input
                    id="exp-keterangan"
                    type="text"
                    required
                    value={expenseKeterangan}
                    onChange={(e) => setExpenseKeterangan(e.target.value)}
                    placeholder="Contoh: Beli es batu kristal & cup 16oz"
                    className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                  />
                </div>

                <div>
                  <label htmlFor="exp-jumlah" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Nominal (Rp)
                  </label>
                  <input
                    id="exp-jumlah"
                    type="number"
                    min="100"
                    step="100"
                    required
                    value={expenseJumlah}
                    onChange={(e) => setExpenseJumlah(e.target.value)}
                    placeholder="50000"
                    className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                  />
                </div>
              </div>

              <div className="px-6 py-4 bg-[#F4F8FB] border-t border-[#E6EEF5] flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setExpenseOpen(false)}
                  disabled={savingExpense}
                  className="px-4 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#CBD9E6] rounded-xl hover:bg-[#F4F8FB] transition-colors"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingExpense}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-[#00A2E8] hover:bg-[#008AC7] rounded-xl transition-colors disabled:opacity-60"
                >
                  {savingExpense && <Loader2 className="w-4 h-4 animate-spin" />}
                  Simpan Pengeluaran
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Receipt Detail Modal */}
      {selectedReceipt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="receipt-modal-title"
        >
          <div className="w-full max-w-lg bg-white border border-[#DCE7F0] rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-[#E6EEF5]">
              <div>
                <h3 id="receipt-modal-title" className="text-lg font-bold text-[#0F172A]">
                  Detail Struk Transaksi
                </h3>
                <p className="text-xs text-[#475569] mt-1 font-mono">
                  {selectedReceipt.nomor_struk || selectedReceipt.id} ·{' '}
                  {formatDateTime(selectedReceipt.tanggal)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedReceipt(null)}
                aria-label="Tutup detail struk"
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F4F8FB] transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              {/* Metadata Summary */}
              <div className="grid grid-cols-2 gap-4 text-sm pb-4 border-b border-[#E6EEF5]">
                <div>
                  <span className="text-xs text-[#64748B] block">Kasir</span>
                  <span className="font-semibold text-[#0F172A]">
                    {selectedReceipt.nama_kasir || '-'}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-[#64748B] block">Metode Pembayaran</span>
                  <span className="font-semibold text-[#0F172A]">
                    {selectedReceipt.metode_bayar || '-'}
                  </span>
                </div>
              </div>

              {/* Parsed Items List */}
              <div>
                <h4 className="text-xs font-semibold text-[#475569] mb-2.5">Daftar Item Dibeli</h4>
                {parsedReceipt && !parsedReceipt.parseError && parsedReceipt.items.length > 0 ? (
                  <div className="border border-[#E6EEF5] rounded-xl overflow-hidden">
                    <table className="w-full text-sm">
                      <thead className="bg-[#F4F8FB] text-xs text-[#475569] border-b border-[#E6EEF5]">
                        <tr>
                          <th className="py-2.5 px-3.5 text-left font-semibold">Item</th>
                          <th className="py-2.5 px-2.5 text-center font-semibold">Qty</th>
                          <th className="py-2.5 px-3.5 text-right font-semibold">Subtotal</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EAF1F7]">
                        {parsedReceipt.items.map((item, idx) => (
                          <tr key={idx}>
                            <td className="py-2.5 px-3.5">
                              <span className="font-medium text-[#0F172A] block">{item.nama}</span>
                              <span className="text-xs text-[#64748B] font-mono tabular-nums">
                                {formatRupiah(item.harga)} / pcs
                              </span>
                              {item.catatan && (
                                <span className="block text-xs text-[#0077AD] mt-0.5">
                                  Catatan: {item.catatan}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-2.5 text-center font-mono tabular-nums text-[#0F172A]">
                              {item.qty}
                            </td>
                            <td className="py-2.5 px-3.5 text-right font-mono tabular-nums font-semibold text-[#0F172A]">
                              {formatRupiah(item.subtotal)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="p-4 rounded-xl bg-[#F4F8FB] border border-[#E6EEF5] text-xs text-[#475569]">
                    <p className="font-medium text-[#0F172A] mb-1">
                      {parsedReceipt?.parseError
                        ? 'Format JSON item tidak standar'
                        : 'Tidak ada rincian item pada transaksi ini'}
                    </p>
                    {selectedReceipt.items_json && (
                      <pre className="mt-2 p-2.5 bg-white border border-[#DCE7F0] rounded-lg font-mono text-[11px] overflow-x-auto text-[#0F172A]">
                        {selectedReceipt.items_json}
                      </pre>
                    )}
                  </div>
                )}
              </div>

              {/* Totals Summary */}
              <div className="pt-4 border-t border-[#E6EEF5] space-y-2 text-sm">
                <div className="flex items-center justify-between text-[#475569]">
                  <span>Total Modal (HPP)</span>
                  <span className="font-mono tabular-nums">
                    {formatRupiah(selectedReceipt.total_hpp)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-emerald-700 font-medium">
                  <span>Estimasi Laba Bersih</span>
                  <span className="font-mono tabular-nums">
                    {formatRupiah(
                      Number(selectedReceipt.total_bayar ?? 0) -
                        Number(selectedReceipt.total_hpp ?? 0)
                    )}
                  </span>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-dashed border-[#CBD9E6] text-base font-bold text-[#0F172A]">
                  <span>Total Bayar</span>
                  <span className="font-mono tabular-nums text-[#0077AD]">
                    {formatRupiah(selectedReceipt.total_bayar)}
                  </span>
                </div>
              </div>
            </div>

            <div className="px-6 py-4 bg-[#F4F8FB] border-t border-[#E6EEF5] flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedReceipt(null)}
                className="px-5 py-2 text-sm font-semibold text-white bg-[#00A2E8] hover:bg-[#008AC7] rounded-xl transition-colors"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
