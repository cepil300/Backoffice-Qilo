import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Ban,
  Calendar,
  Clock,
  Download,
  Loader2,
  PlusCircle,
  Receipt,
  RefreshCw,
  Search,
  Trash2,
  TrendingUp,
  UserCheck,
  Wallet,
  Layers,
  X,
  ReceiptText,
} from 'lucide-react';
import {
  adaptiveMutate,
  catatPengeluaranKas,
  catatWasteLog,
  deleteRecord,
  generateCloudId,
  generateLocalId,
  getErrorMessage,
  insertLogStok,
  sesuaikanStokBahan,
  sesuaikanStokMenu,
  type AddOn,
  type BahanBaku,
  type HoldOrder,
  type MenuItem,
  type PengeluaranKas,
  type ResepAddOn,
  type ResepMenu,
  type ShiftKasir,
  type Transaksi,
  type WasteLog,
} from '../lib/supabase';
import {
  downloadCsv,
  formatDateKey,
  formatDateTime,
  formatElapsedDuration,
  formatNumber,
  formatRupiah,
  getSortableTimeMs,
  normalizeTimestamp,
  parseTransaksiItems,
} from '../utils/format';
import { resolveHoldOrderCode } from '../utils/menuAvailability';
import { ConfirmModal } from './ConfirmModal';
import { SalesChart, type DailySalesPoint } from './SalesChart';

type TimeRange = 'today' | '7d' | 'month' | 'all' | 'custom';
type DashboardSubTab = 'transaksi' | 'pengeluaran' | 'waste' | 'shift';

interface DashboardPageProps {
  userId?: string;
  transaksi: Transaksi[];
  pengeluaranKas?: PengeluaranKas[];
  wasteLog?: WasteLog[];
  bahanBaku?: BahanBaku[];
  menus?: MenuItem[];
  resepMenu?: ResepMenu[];
  addOns?: AddOn[];
  resepAddOn?: ResepAddOn[];
  shiftKasir?: ShiftKasir[];
  holdOrders?: HoldOrder[];
  loading: boolean;
  syncing?: boolean;
  onRefresh?: () => Promise<void>;
  onManualRefresh?: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

const TIME_RANGES: { id: TimeRange; label: string }[] = [
  { id: 'today', label: 'Hari Ini' },
  { id: '7d', label: '7 Hari Terakhir' },
  { id: 'month', label: 'Bulan Ini' },
  { id: 'all', label: 'Semua Waktu' },
  { id: 'custom', label: 'Rentang Tanggal' },
];

const EXPENSE_CATEGORIES: Array<{ value: string; label: string }> = [
  { value: 'OPERASIONAL', label: 'OPERASIONAL — Listrik, Air, Operasional Kedai' },
  { value: 'BAHAN', label: 'BAHAN — Kulakan Bahan Baku / Es Batu' },
  { value: 'GAJI', label: 'GAJI — Gaji & Bonus Karyawan' },
  { value: 'LAINNYA', label: 'LAINNYA — Pengeluaran Lain-Lain' },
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

function getExpenseAmount(p: PengeluaranKas): number {
  return Number(p.jumlah ?? p.nominal ?? 0);
}

function getExpenseCategory(p: PengeluaranKas): string {
  return (p.kategori_pengeluaran ?? p.kategori_kas ?? p.kategori ?? 'OPERASIONAL').trim();
}

function getExpenseActor(p: PengeluaranKas): string {
  return (p.oleh ?? p.nama_kasir ?? 'Kasir').trim();
}

function getExpenseTime(p: PengeluaranKas): number {
  return getSortableTimeMs(p.waktu ?? p.tanggal ?? p.created_at);
}

function getWasteLoss(w: WasteLog): number {
  return Number(w.total_kerugian ?? w.nilai_kerugian ?? w.estimasi_kerugian ?? 0);
}

function getWasteQty(w: WasteLog): number {
  return Number(w.jumlah ?? w.qty ?? 0);
}

function getWasteNote(w: WasteLog): string {
  return (w.keterangan ?? w.alasan ?? w.catatan ?? '-').trim() || '-';
}

function getWasteTime(w: WasteLog): number {
  return getSortableTimeMs(w.waktu ?? w.tanggal ?? w.created_at);
}

export function DashboardPage({
  userId,
  transaksi,
  pengeluaranKas = [],
  wasteLog = [],
  bahanBaku = [],
  menus = [],
  resepMenu = [],
  addOns = [],
  resepAddOn = [],
  shiftKasir = [],
  holdOrders = [],
  loading,
  syncing = false,
  onRefresh,
  onManualRefresh,
  onNotify,
}: DashboardPageProps) {
  const [range, setRange] = useState<TimeRange>('7d');
  const [customStart, setCustomStart] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 6);
    return toLocalDateInput(d);
  });
  const [customEnd, setCustomEnd] = useState<string>(() => toLocalDateInput(new Date()));
  const [subTab, setSubTab] = useState<DashboardSubTab>('transaksi');
  const [searchQuery, setSearchQuery] = useState('');
  const [paymentFilter, setPaymentFilter] = useState<string>('ALL');
  const [selectedReceipt, setSelectedReceipt] = useState<Transaksi | null>(null);

  // Void Transaction state inside Receipt Modal
  const [voidMode, setVoidMode] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [voiding, setVoiding] = useState(false);

  // Cash Expense Modal & Delete state
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [expenseKategori, setExpenseKategori] = useState('OPERASIONAL');
  const [expenseKeterangan, setExpenseKeterangan] = useState('');
  const [expenseJumlah, setExpenseJumlah] = useState('');
  const [savingExpense, setSavingExpense] = useState(false);
  const [deleteExpenseTarget, setDeleteExpenseTarget] = useState<PengeluaranKas | null>(null);
  const [deletingExpense, setDeletingExpense] = useState(false);

  // Waste Log Modal & Delete state
  const [wasteOpen, setWasteOpen] = useState(false);
  const [wasteSourceType, setWasteSourceType] = useState<'manual' | 'bahan' | 'menu'>('manual');
  const [wasteSourceId, setWasteSourceId] = useState('');
  const [wasteNamaItem, setWasteNamaItem] = useState('');
  const [wasteSatuan, setWasteSatuan] = useState('pcs');
  const [wasteJumlah, setWasteJumlah] = useState('1');
  const [wasteKerugian, setWasteKerugian] = useState('');
  const [wasteKeterangan, setWasteKeterangan] = useState('');
  const [wasteDeductStock, setWasteDeductStock] = useState(true);
  const [savingWaste, setSavingWaste] = useState(false);
  const [deleteWasteTarget, setDeleteWasteTarget] = useState<WasteLog | null>(null);
  const [deletingWaste, setDeletingWaste] = useState(false);

  // Hold Order Delete state
  const [deleteHoldTarget, setDeleteHoldTarget] = useState<HoldOrder | null>(null);
  const [deletingHold, setDeletingHold] = useState(false);

  const isInRange = useMemo(() => {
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

    return (ms: number): boolean => {
      if (range === 'all') return true;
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
    };
  }, [range, customStart, customEnd]);

  const rangeFiltered = useMemo(
    () => transaksi.filter((t) => isInRange(normalizeTimestamp(t.tanggal))),
    [transaksi, isInRange]
  );

  const rangePengeluaran = useMemo(
    () => pengeluaranKas.filter((p) => isInRange(getExpenseTime(p))),
    [pengeluaranKas, isInRange]
  );

  const rangeWaste = useMemo(
    () =>
      wasteLog.filter((w) => isInRange(getSortableTimeMs(w.waktu ?? w.tanggal ?? w.created_at))),
    [wasteLog, isInRange]
  );

  const rangeShifts = useMemo(
    () =>
      shiftKasir.filter((s) =>
        isInRange(getSortableTimeMs(s.waktu_buka ?? s.updated_at ?? s.created_at))
      ),
    [shiftKasir, isInRange]
  );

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
        (t.nama_pelanggan || '').toLowerCase().includes(q) ||
        (t.metode_bayar || '').toLowerCase().includes(q)
      );
    });
  }, [rangeFiltered, paymentFilter, searchQuery]);

  const metrics = useMemo(() => {
    let omzetBersih = 0;
    let hpp = 0;
    let activeCount = 0;
    let voidCount = 0;

    for (const t of rangeFiltered) {
      if (t.is_void) {
        voidCount += 1;
        continue;
      }
      activeCount += 1;
      omzetBersih += Number(t.total_bayar ?? 0);
      hpp += Number(t.total_hpp ?? 0);
    }

    const totalPengeluaran = rangePengeluaran.reduce((acc, p) => acc + getExpenseAmount(p), 0);
    const totalWaste = rangeWaste.reduce((acc, w) => acc + getWasteLoss(w), 0);
    const labaBersih = omzetBersih - hpp - totalPengeluaran - totalWaste;

    return {
      omzetBersih,
      hpp,
      totalPengeluaran,
      totalWaste,
      labaBersih,
      activeCount,
      voidCount,
    };
  }, [rangeFiltered, rangePengeluaran, rangeWaste]);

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
      if (t.is_void) continue;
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

  const rangeSlug =
    range === 'custom' ? `${customStart || 'awal'}-sd-${customEnd || 'akhir'}` : range;

  const handleExportTransaksiCsv = () => {
    if (tableRows.length === 0) {
      onNotify('info', 'Tidak ada data transaksi untuk diekspor pada filter ini.');
      return;
    }

    const headers = [
      'Nomor Struk',
      'Waktu',
      'Kasir',
      'Pelanggan',
      'Metode Bayar',
      'Subtotal',
      'Diskon',
      'Pajak',
      'Service',
      'Total Bayar',
      'Total Modal',
      'Laba Kotor',
      'Status Void',
    ];

    const rows = tableRows.map((t) => {
      const totalBayar = Number(t.total_bayar ?? 0);
      const totalModal = Number(t.total_hpp ?? 0);
      const diskon = Number(t.diskon ?? 0);
      const pajak = Number(t.pajak ?? 0);
      const service = Number(t.service ?? 0);
      const subtotal = Number(t.subtotal ?? totalBayar + diskon - pajak - service);
      const labaKotor = t.is_void ? 0 : totalBayar - totalModal;
      const statusVoid = t.is_void
        ? `VOID${t.alasan_void ? ` (${t.alasan_void})` : ''}`
        : 'AKTIF';

      return [
        t.nomor_struk || t.id,
        formatDateTime(t.tanggal),
        t.nama_kasir || '-',
        t.nama_pelanggan || '-',
        t.metode_bayar || '-',
        subtotal,
        diskon,
        pajak,
        service,
        totalBayar,
        totalModal,
        labaKotor,
        statusVoid,
      ];
    });

    const stamp = new Date().toISOString().slice(0, 10);
    downloadCsv(`laporan-transaksi-qilo-${rangeSlug}-${stamp}.csv`, headers, rows);
    onNotify('success', `Berhasil mengekspor ${tableRows.length} transaksi ke CSV.`);
  };

  const handleExportPengeluaranCsv = () => {
    if (rangePengeluaran.length === 0) {
      onNotify('info', 'Tidak ada pengeluaran kas untuk diekspor pada rentang ini.');
      return;
    }
    const headers = ['Waktu', 'Kategori', 'Keterangan', 'Jumlah (Rp)', 'Oleh'];
    const rows = rangePengeluaran.map((p) => [
      formatDateTime(getExpenseTime(p)),
      getExpenseCategory(p),
      p.keterangan || '-',
      getExpenseAmount(p),
      getExpenseActor(p),
    ]);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadCsv(`pengeluaran-kas-qilo-${rangeSlug}-${stamp}.csv`, headers, rows);
    onNotify('success', `Berhasil mengekspor ${rangePengeluaran.length} pengeluaran kas ke CSV.`);
  };

  const handleExportShiftCsv = () => {
    if (rangeShifts.length === 0) {
      onNotify('info', 'Tidak ada data shift kasir untuk diekspor pada rentang ini.');
      return;
    }
    const headers = [
      'Kasir',
      'Status',
      'Waktu Buka',
      'Waktu Tutup',
      'Modal Awal (Rp)',
      'Total Penjualan (Rp)',
      'Selisih Kas (Rp)',
      'Catatan',
    ];
    const rows = rangeShifts.map((s) => [
      s.nama_kasir || '-',
      s.status || (s.waktu_tutup ? 'CLOSED' : 'OPEN'),
      formatDateTime(s.waktu_buka),
      s.waktu_tutup ? formatDateTime(s.waktu_tutup) : '-',
      Number(s.modal_awal ?? 0),
      Number(s.total_penjualan ?? 0),
      Number(s.selisih_kas ?? 0),
      s.catatan || '-',
    ]);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadCsv(`shift-kasir-qilo-${rangeSlug}-${stamp}.csv`, headers, rows);
    onNotify('success', `Berhasil mengekspor ${rangeShifts.length} riwayat shift ke CSV.`);
  };

  const handleExportWasteCsv = () => {
    if (rangeWaste.length === 0) {
      onNotify('info', 'Tidak ada data waste log untuk diekspor pada rentang ini.');
      return;
    }
    const headers = ['Waktu', 'Item', 'Jumlah', 'Satuan', 'Estimasi Kerugian (Rp)', 'Keterangan'];
    const rows = rangeWaste.map((w) => [
      formatDateTime(getWasteTime(w)),
      w.nama_item || '-',
      getWasteQty(w),
      w.satuan || '-',
      getWasteLoss(w),
      getWasteNote(w),
    ]);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadCsv(`waste-log-qilo-${rangeSlug}-${stamp}.csv`, headers, rows);
    onNotify('success', `Berhasil mengekspor ${rangeWaste.length} catatan waste ke CSV.`);
  };

  const openWasteModal = () => {
    setWasteSourceType(bahanBaku.length > 0 ? 'bahan' : 'manual');
    if (bahanBaku.length > 0) {
      const first = bahanBaku[0];
      setWasteSourceId(first.id);
      setWasteNamaItem(first.nama);
      setWasteSatuan(first.satuan || 'gram');
      setWasteJumlah('1');
      setWasteKerugian(String(Math.round(Number(first.harga_modal_satuan ?? 0))));
    } else {
      setWasteSourceId('');
      setWasteNamaItem('');
      setWasteSatuan('pcs');
      setWasteJumlah('1');
      setWasteKerugian('');
    }
    setWasteKeterangan('');
    setWasteDeductStock(true);
    setWasteOpen(true);
  };

  const handleSaveWaste = async (e: FormEvent) => {
    e.preventDefault();
    if (!userId) return;

    const namaItem = wasteNamaItem.trim();
    const qty = Number(wasteJumlah) || 0;
    const kerugian = Math.max(0, Math.round(Number(wasteKerugian) || 0));

    if (!namaItem) {
      onNotify('error', 'Nama item waste tidak boleh kosong.');
      return;
    }
    if (qty <= 0) {
      onNotify('error', 'Jumlah item waste harus lebih dari 0.');
      return;
    }

    setSavingWaste(true);
    try {
      const selectedBahan =
        wasteSourceType === 'bahan' ? bahanBaku.find((b) => b.id === wasteSourceId) : undefined;
      const selectedMenu =
        wasteSourceType === 'menu' ? menus.find((m) => m.id === wasteSourceId) : undefined;

      const wasteCloudId = generateCloudId();
      await catatWasteLog({
        userId,
        bahanId: selectedBahan?.id ?? null,
        bahanLocalId: selectedBahan?.local_id ?? null,
        menuId: selectedMenu?.id ?? null,
        menuLocalId: selectedMenu?.local_id ?? null,
        namaItem,
        satuan: wasteSatuan.trim() || 'pcs',
        jumlah: qty,
        totalKerugian: kerugian,
        keterangan: wasteKeterangan.trim() || 'Waste / barang rusak dari Web Backoffice',
        oleh: 'Owner (Backoffice)',
        waktu: Date.now(),
        cloudId: wasteCloudId,
      });

      if (wasteDeductStock && selectedBahan) {
        await sesuaikanStokBahan({
          userId,
          bahanId: selectedBahan.id,
          delta: -qty,
          cloudId: generateCloudId(),
          jenisAktivitas: 'WASTE',
          keterangan: `Waste ${namaItem}: ${wasteKeterangan.trim() || 'Barang rusak/terbuang'}`,
        });
      } else if (wasteDeductStock && selectedMenu && selectedMenu.is_produk_jadi) {
        await sesuaikanStokMenu({
          userId,
          menuId: selectedMenu.id,
          delta: -qty,
          cloudId: generateCloudId(),
          jenisAktivitas: 'WASTE',
          keterangan: `Waste ${namaItem}: ${wasteKeterangan.trim() || 'Barang rusak/terbuang'}`,
        });
      }

      if (onRefresh) await onRefresh();
      onNotify('success', `Waste "${namaItem}" (${formatRupiah(kerugian)}) berhasil dicatat.`);
      setWasteOpen(false);
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal mencatat waste log.'));
    } finally {
      setSavingWaste(false);
    }
  };

  const handleConfirmDeleteWaste = async () => {
    if (!deleteWasteTarget || !userId) return;
    setDeletingWaste(true);
    try {
      await deleteRecord('waste_log', deleteWasteTarget, userId);

      if (onRefresh) await onRefresh();
      onNotify('success', `Catatan waste "${deleteWasteTarget.nama_item || 'Waste'}" berhasil dihapus.`);
      setDeleteWasteTarget(null);
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal menghapus catatan waste.'));
    } finally {
      setDeletingWaste(false);
    }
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
        oleh: 'Owner (Backoffice)',
        waktu: Date.now(),
        cloudId: generateCloudId(),
        shiftId: activeShifts[0]?.id ?? null,
      });

      if (onRefresh) await onRefresh();
      onNotify('success', `Pengeluaran kas "${ket}" (${formatRupiah(jumlah)}) berhasil dicatat.`);
      setExpenseKeterangan('');
      setExpenseJumlah('');
      setExpenseOpen(false);
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal mencatat pengeluaran kas.'));
    } finally {
      setSavingExpense(false);
    }
  };

  const handleConfirmDeleteExpense = async () => {
    if (!deleteExpenseTarget || !userId) return;
    setDeletingExpense(true);
    try {
      await deleteRecord('pengeluaran_kas', deleteExpenseTarget, userId);

      if (onRefresh) await onRefresh();
      onNotify('success', `Pengeluaran "${deleteExpenseTarget.keterangan}" berhasil dihapus.`);
      setDeleteExpenseTarget(null);
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal menghapus pengeluaran kas.'));
    } finally {
      setDeletingExpense(false);
    }
  };

  const handleConfirmDeleteHold = async () => {
    if (!deleteHoldTarget || !userId) return;
    setDeletingHold(true);
    try {
      await deleteRecord('hold_orders', deleteHoldTarget, userId);

      if (onRefresh) await onRefresh();
      onNotify(
        'success',
        `Pesanan aktif "${deleteHoldTarget.nama_pelanggan || deleteHoldTarget.nomor_meja || deleteHoldTarget.meja || 'Hold Order'}" berhasil dibatalkan.`
      );
      setDeleteHoldTarget(null);
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal menghapus pesanan aktif.'));
    } finally {
      setDeletingHold(false);
    }
  };

  const activeReceipt = useMemo(() => {
    if (!selectedReceipt) return null;
    return transaksi.find((t) => t.id === selectedReceipt.id) ?? selectedReceipt;
  }, [selectedReceipt, transaksi]);

  const handleVoidTransaction = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeReceipt || !userId || activeReceipt.is_void) return;

    const reason = voidReason.trim();
    if (!reason) {
      onNotify('error', 'Alasan pembatalan (void) wajib diisi.');
      return;
    }

    setVoiding(true);
    try {
      const nowIso = new Date().toISOString();
      await adaptiveMutate(
        'update',
        'transaksi',
        {
          cloud_id: activeReceipt.cloud_id ?? activeReceipt.id,
          local_id: activeReceipt.local_id ?? generateLocalId(),
          is_void: true,
          alasan_void: reason,
          updated_at: nowIso,
        },
        { eq: { id: activeReceipt.id, user_id: userId } }
      );

      const { items } = parseTransaksiItems(activeReceipt.items_json);
      const strukLabel = activeReceipt.nomor_struk || activeReceipt.id;
      let restoredCount = 0;

      // Track live running balances per entity during this void batch for accurate log_stok
      const bahanStockMap = new Map<string, number>();
      bahanBaku.forEach((b) => bahanStockMap.set(b.id, Number(b.stok ?? 0)));
      const menuStockMap = new Map<string, number>();
      menus.forEach((m) => menuStockMap.set(m.id, Number(m.stok_langsung ?? 0)));

      for (const item of items) {
        const matchedMenu = menus.find(
          (m) =>
            (item.menu_id && m.id === item.menu_id) ||
            (item.menu_local_id && m.local_id === item.menu_local_id) ||
            m.nama.trim().toLowerCase() === item.nama.trim().toLowerCase()
        );

        const isDirectProduct =
          item.pakai_resep === false ||
          matchedMenu?.pakai_resep === false ||
          (matchedMenu?.is_produk_jadi === true && matchedMenu?.pakai_resep !== true);

        if (isDirectProduct && matchedMenu) {
          const prevStock = menuStockMap.get(matchedMenu.id) ?? Number(matchedMenu.stok_langsung ?? 0);
          const nextStock = prevStock + item.qty;
          menuStockMap.set(matchedMenu.id, nextStock);

          await sesuaikanStokMenu({
            userId,
            menuId: matchedMenu.id,
            delta: item.qty,
            cloudId: generateCloudId(),
            keterangan: `Void transaksi ${strukLabel}: ${reason}`,
            jenisAktivitas: 'PENYESUAIAN',
            skipLog: true,
          });

          await insertLogStok({
            userId,
            menuId: matchedMenu.id,
            menuLocalId: matchedMenu.local_id ?? null,
            namaItem: matchedMenu.nama,
            satuan: 'pcs',
            jenisAktivitas: 'PENYESUAIAN',
            jumlahPerubahan: item.qty,
            stokSebelum: prevStock,
            stokSesudah: nextStock,
            oleh: 'Owner (Backoffice)',
            keterangan: `Pengembalian stok void ${strukLabel}: ${reason}`,
          });
          restoredCount += 1;
        } else {
          const matchingRecipes = resepMenu.filter(
            (r) =>
              (matchedMenu && r.menu_id && r.menu_id === matchedMenu.id) ||
              (matchedMenu?.local_id && r.menu_local_id === matchedMenu.local_id) ||
              (item.menu_local_id && r.menu_local_id === item.menu_local_id)
          );

          for (const recipe of matchingRecipes) {
            const takaran = Number(recipe.jumlah ?? recipe.jumlah_pakai ?? recipe.takaran ?? 0);
            if (takaran <= 0) continue;

            const bahan = bahanBaku.find(
              (b) =>
                (recipe.bahan_id && b.id === recipe.bahan_id) ||
                (recipe.bahan_baku_id && b.id === recipe.bahan_baku_id) ||
                (recipe.bahan_local_id && b.local_id === recipe.bahan_local_id) ||
                (recipe.bahan_baku_local_id && b.local_id === recipe.bahan_baku_local_id)
            );
            if (!bahan) continue;

            const restoreQty = takaran * item.qty;
            const prevStock = bahanStockMap.get(bahan.id) ?? Number(bahan.stok ?? 0);
            const nextStock = prevStock + restoreQty;
            bahanStockMap.set(bahan.id, nextStock);

            await sesuaikanStokBahan({
              userId,
              bahanId: bahan.id,
              delta: restoreQty,
              cloudId: generateCloudId(),
              keterangan: `Void transaksi ${strukLabel}: ${reason}`,
              jenisAktivitas: 'PENYESUAIAN',
              skipLog: true,
            });

            await insertLogStok({
              userId,
              bahanId: bahan.id,
              bahanLocalId: bahan.local_id ?? null,
              menuId: matchedMenu?.id ?? null,
              menuLocalId: matchedMenu?.local_id ?? null,
              namaItem: bahan.nama,
              satuan: bahan.satuan,
              jenisAktivitas: 'PENYESUAIAN',
              jumlahPerubahan: restoreQty,
              stokSebelum: prevStock,
              stokSesudah: nextStock,
              oleh: 'Owner (Backoffice)',
              keterangan: `Pengembalian resep void ${strukLabel} (${item.nama}): ${reason}`,
            });
            restoredCount += 1;
          }
        }

        // Restore Add-on ingredient stock if present
        if (item.add_ons && item.add_ons.length > 0) {
          for (const ao of item.add_ons) {
            const matchedAo = addOns.find(
              (a) =>
                (ao.add_on_id && a.id === ao.add_on_id) ||
                (ao.id && a.id === ao.id) ||
                (ao.add_on_local_id && a.local_id === ao.add_on_local_id) ||
                a.nama.trim().toLowerCase() === ao.nama.trim().toLowerCase()
            );
            const aoRecipes = resepAddOn.filter(
              (ra) =>
                (matchedAo && ra.add_on_id && ra.add_on_id === matchedAo.id) ||
                (matchedAo?.local_id && ra.add_on_local_id === matchedAo.local_id) ||
                (ao.add_on_local_id && ra.add_on_local_id === ao.add_on_local_id)
            );
            for (const ra of aoRecipes) {
              const takaran = Number(ra.jumlah ?? ra.jumlah_pakai ?? ra.takaran ?? 0);
              if (takaran <= 0) continue;
              const bahan = bahanBaku.find(
                (b) =>
                  (ra.bahan_id && b.id === ra.bahan_id) ||
                  (ra.bahan_baku_id && b.id === ra.bahan_baku_id) ||
                  (ra.bahan_local_id && b.local_id === ra.bahan_local_id) ||
                  (ra.bahan_baku_local_id && b.local_id === ra.bahan_baku_local_id)
              );
              if (!bahan) continue;
              const restoreQty = takaran * (ao.qty ?? 1) * item.qty;
              const prevStock = bahanStockMap.get(bahan.id) ?? Number(bahan.stok ?? 0);
              const nextStock = prevStock + restoreQty;
              bahanStockMap.set(bahan.id, nextStock);

              await sesuaikanStokBahan({
                userId,
                bahanId: bahan.id,
                delta: restoreQty,
                cloudId: generateCloudId(),
                keterangan: `Void add-on ${ao.nama} (${strukLabel})`,
                jenisAktivitas: 'PENYESUAIAN',
                skipLog: true,
              });

              await insertLogStok({
                userId,
                bahanId: bahan.id,
                bahanLocalId: bahan.local_id ?? null,
                namaItem: bahan.nama,
                satuan: bahan.satuan,
                jenisAktivitas: 'PENYESUAIAN',
                jumlahPerubahan: restoreQty,
                stokSebelum: prevStock,
                stokSesudah: nextStock,
                oleh: 'Owner (Backoffice)',
                keterangan: `Pengembalian add-on void ${strukLabel} (${ao.nama}): ${reason}`,
              });
              restoredCount += 1;
            }
          }
        }
      }

      if (onRefresh) await onRefresh();
      setSelectedReceipt((prev) =>
        prev ? { ...prev, is_void: true, alasan_void: reason, updated_at: nowIso } : null
      );
      setVoidMode(false);
      setVoidReason('');
      onNotify(
        'success',
        restoredCount > 0
          ? `Transaksi ${strukLabel} dibatalkan (Void) & ${restoredCount} komponen stok dikembalikan.`
          : `Transaksi ${strukLabel} berhasil dibatalkan (Void).`
      );
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal membatalkan transaksi.'));
    } finally {
      setVoiding(false);
    }
  };

  const parsedReceipt = useMemo(() => {
    if (!activeReceipt) return null;
    return parseTransaksiItems(activeReceipt.items_json);
  }, [activeReceipt]);

  return (
    <div className="space-y-6">
      {/* Page Header & Time Range Filter */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0F172A] tracking-tight">
            Dashboard &amp; Laporan Keuangan
          </h1>
          <p className="text-sm text-[#475569] mt-1">
            Ringkasan omzet bersih, HPP, pengeluaran kas, waste, laba bersih, dan pesanan aktif dari cloud.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start md:self-auto">
          {(onManualRefresh || onRefresh) && (
            <button
              type="button"
              onClick={() => (onManualRefresh ? onManualRefresh() : onRefresh?.())}
              disabled={syncing || loading}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#0077AD] bg-white hover:bg-[#E8F7FE] border border-[#CBD9E6] rounded-xl transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 text-[#00A2E8] ${syncing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          )}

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
            <span className="text-xs font-medium text-[#475569]">Omzet Bersih (Non-Void)</span>
            <Wallet className="w-4 h-4 text-[#00A2E8]" />
          </div>
          {loading ? (
            <div className="h-8 w-36 bg-[#E4EDF5] rounded mt-3 animate-pulse" />
          ) : (
            <p className="mt-2.5 text-2xl font-bold text-[#0F172A] font-mono tabular-nums tracking-tight">
              {formatRupiah(metrics.omzetBersih)}
            </p>
          )}
          <p className="mt-1.5 text-xs text-[#64748B]">
            {metrics.activeCount} transaksi aktif
            {metrics.voidCount > 0 ? ` · ${metrics.voidCount} void` : ''}
          </p>
        </div>

        <div className="bg-white border border-[#DCE7F0] rounded-2xl p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#475569]">Total Modal (HPP)</span>
            <Layers className="w-4 h-4 text-[#64748B]" />
          </div>
          {loading ? (
            <div className="h-8 w-36 bg-[#E4EDF5] rounded mt-3 animate-pulse" />
          ) : (
            <p className="mt-2.5 text-2xl font-bold text-[#0F172A] font-mono tabular-nums tracking-tight">
              {formatRupiah(metrics.hpp)}
            </p>
          )}
          <p className="mt-1.5 text-xs text-[#64748B]">
            Laba kotor: {formatRupiah(metrics.omzetBersih - metrics.hpp)}
          </p>
        </div>

        <div className="bg-white border border-[#DCE7F0] rounded-2xl p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#475569]">Pengeluaran Kas &amp; Waste</span>
            <ReceiptText className="w-4 h-4 text-amber-600" />
          </div>
          {loading ? (
            <div className="h-8 w-36 bg-[#E4EDF5] rounded mt-3 animate-pulse" />
          ) : (
            <p className="mt-2.5 text-2xl font-bold text-[#0F172A] font-mono tabular-nums tracking-tight">
              {formatRupiah(metrics.totalPengeluaran + metrics.totalWaste)}
            </p>
          )}
          <p className="mt-1.5 text-xs text-[#64748B]">
            Kas: {formatRupiah(metrics.totalPengeluaran)} · Waste: {formatRupiah(metrics.totalWaste)}
          </p>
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
                metrics.labaBersih >= 0 ? 'text-[#0077AD]' : 'text-red-600'
              }`}
            >
              {formatRupiah(metrics.labaBersih)}
            </p>
          )}
          <p className="mt-1.5 text-xs text-[#64748B]">
            {metrics.omzetBersih > 0
              ? `Margin bersih ${((metrics.labaBersih / metrics.omzetBersih) * 100).toFixed(1)}%`
              : 'Omzet - HPP - Kas - Waste'}
          </p>
        </div>
      </div>

      {/* Multi-Device Active Shifts & Detailed Hold Orders Monitoring */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white border border-[#DCE7F0] rounded-2xl p-5 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-[#475569]">
                <UserCheck className="w-4 h-4 text-[#00A2E8]" />
                <span>Shift Kasir Aktif</span>
              </div>
              <p className="mt-2 text-xl font-bold text-[#0F172A] font-mono tabular-nums">
                {activeShifts.length} perangkat aktif
              </p>
            </div>
            {activeShifts[0]?.modal_awal !== undefined && activeShifts[0]?.modal_awal !== null && (
              <div className="text-right shrink-0">
                <span className="text-[11px] text-[#64748B] block">Modal Awal</span>
                <span className="text-sm font-mono font-semibold text-[#0077AD]">
                  {formatRupiah(activeShifts[0].modal_awal)}
                </span>
              </div>
            )}
          </div>
          <p className="mt-3 text-xs text-[#64748B]">
            {activeShifts.length > 0
              ? `Kasir bertugas: ${activeShifts.map((s) => s.nama_kasir || 'Kasir').join(', ')}`
              : `${shiftKasir.length} riwayat shift tersinkron`}
          </p>
        </div>

        {/* Hold Orders Open Bill Widget */}
        <div className="lg:col-span-2 bg-white border border-[#DCE7F0] rounded-2xl p-5">
          <div className="flex items-center justify-between gap-3 mb-3">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-600" />
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Pesanan Aktif / Open Bill ({activeHoldOrders.length})
              </h2>
            </div>
            {activeHoldOrders.length > 0 && (
              <span className="text-xs font-mono font-semibold text-[#0077AD]">
                Total:{' '}
                {formatRupiah(
                  activeHoldOrders.reduce(
                    (acc, h) => acc + Number(h.total_estimasi ?? h.total ?? 0),
                    0
                  )
                )}
              </span>
            )}
          </div>

          {activeHoldOrders.length === 0 ? (
            <p className="text-xs text-[#64748B] py-2">
              Tidak ada pesanan menggantung (hold orders) di perangkat kasir saat ini.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-60 overflow-y-auto pr-1">
              {activeHoldOrders.map((hold) => {
                const { items: holdItems } = parseTransaksiItems(hold.items_json);
                const estTotal = Number(hold.total_estimasi ?? hold.total ?? 0);
                const meja = hold.nomor_meja || hold.meja;
                const duration = formatElapsedDuration(
                  hold.waktu_simpan ?? hold.updated_at ?? hold.created_at
                );
                return (
                  <div
                    key={hold.id}
                    className="p-3.5 rounded-xl bg-[#F4F8FB] border border-[#DCE7F0] flex flex-col justify-between gap-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-sm font-semibold text-[#0F172A] block truncate">
                          {hold.nama_pelanggan || 'Pelanggan'}
                          {meja ? ` · Meja ${meja}` : ''}
                        </span>
                        <span className="text-[11px] text-amber-700 font-medium">
                          <span className="font-mono font-semibold text-[#0077AD]">
                            {resolveHoldOrderCode(hold)}
                          </span>{' '}
                          · Menunggu {duration}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setDeleteHoldTarget(hold)}
                        title="Batalkan / hapus pesanan menggantung"
                        aria-label={`Hapus pesanan ${hold.nama_pelanggan || meja || hold.id}`}
                        className="p-1 text-[#64748B] hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {holdItems.length > 0 && (
                      <p className="text-xs text-[#475569] line-clamp-2">
                        {holdItems.map((hi) => `${hi.qty}x ${hi.nama}`).join(', ')}
                      </p>
                    )}

                    <div className="flex items-center justify-between pt-1.5 border-t border-[#E6EEF5] text-xs">
                      <span className="text-[#64748B]">{holdItems.length} item</span>
                      <span className="font-mono font-bold text-[#0F172A]">
                        {formatRupiah(estTotal)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Daily Sales Chart */}
      <section className="bg-white border border-[#DCE7F0] rounded-2xl p-5 sm:p-6">
        <div className="mb-4">
          <h2 className="text-base font-semibold text-[#0F172A]">Grafik Penjualan Harian</h2>
          <p className="text-xs text-[#475569] mt-0.5">
            Perbandingan total omzet dan laba kotor transaksi aktif per tanggal
          </p>
        </div>
        <SalesChart data={dailySeries} loading={loading} />
      </section>

      {/* Tabbed Operational Tables: Transaksi | Pengeluaran Kas | Shift Kasir */}
      <section className="bg-white border border-[#DCE7F0] rounded-2xl overflow-hidden">
        <div className="px-5 pt-4 border-b border-[#E6EEF5] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 overflow-x-auto">
            <button
              type="button"
              onClick={() => setSubTab('transaksi')}
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
                subTab === 'transaksi'
                  ? 'border-[#00A2E8] text-[#0077AD]'
                  : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Riwayat Transaksi ({rangeFiltered.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('pengeluaran')}
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
                subTab === 'pengeluaran'
                  ? 'border-[#00A2E8] text-[#0077AD]'
                  : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Pengeluaran Kas ({rangePengeluaran.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('waste')}
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
                subTab === 'waste'
                  ? 'border-[#00A2E8] text-[#0077AD]'
                  : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Waste Log ({rangeWaste.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('shift')}
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
                subTab === 'shift'
                  ? 'border-[#00A2E8] text-[#0077AD]'
                  : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Shift Kasir ({rangeShifts.length})
            </button>
          </div>
        </div>

        {/* SUB-TAB 1: TRANSAKSI */}
        {subTab === 'transaksi' && (
          <>
            <div className="p-5 sm:p-6 border-b border-[#E6EEF5] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <p className="text-xs text-[#475569]">
                Menampilkan {tableRows.length} dari {rangeFiltered.length} transaksi pada rentang terpilih
              </p>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative flex-1 sm:flex-initial min-w-[210px]">
                  <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari no. struk, kasir, pelanggan..."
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
                  onClick={handleExportTransaksiCsv}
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
                    <th className="py-3 px-4 text-right whitespace-nowrap">Laba Kotor</th>
                    <th className="py-3 px-5 text-right whitespace-nowrap">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EAF1F7] text-sm">
                  {loading ? (
                    Array.from({ length: 4 }).map((_, i) => (
                      <tr key={i} className="animate-pulse">
                        <td className="py-3.5 px-5"><div className="h-4 w-28 bg-[#E4EDF5] rounded" /></td>
                        <td className="py-3.5 px-4"><div className="h-4 w-32 bg-[#E4EDF5] rounded" /></td>
                        <td className="py-3.5 px-4"><div className="h-4 w-20 bg-[#E4EDF5] rounded" /></td>
                        <td className="py-3.5 px-4"><div className="h-4 w-16 bg-[#E4EDF5] rounded" /></td>
                        <td className="py-3.5 px-4"><div className="h-4 w-24 bg-[#E4EDF5] rounded ml-auto" /></td>
                        <td className="py-3.5 px-4"><div className="h-4 w-20 bg-[#E4EDF5] rounded ml-auto" /></td>
                        <td className="py-3.5 px-5"><div className="h-7 w-28 bg-[#E4EDF5] rounded ml-auto" /></td>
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
                          Transaksi dari kasir Android Qilo POS akan muncul di sini setelah disinkronkan dari cloud.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    tableRows.map((trx) => {
                      const totalBayar = Number(trx.total_bayar ?? 0);
                      const totalHpp = Number(trx.total_hpp ?? 0);
                      const laba = trx.is_void ? 0 : totalBayar - totalHpp;

                      return (
                        <tr
                          key={trx.id}
                          className={`transition-colors ${
                            trx.is_void ? 'bg-red-50/40 hover:bg-red-50/70' : 'hover:bg-[#F4F8FB]'
                          }`}
                        >
                          <td className="py-3 px-5 font-mono text-xs font-semibold whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span className={trx.is_void ? 'line-through text-red-700' : 'text-[#0077AD]'}>
                                {trx.nomor_struk || trx.id}
                              </span>
                              {trx.is_void && (
                                <span className="px-1.5 py-0.5 text-[10px] font-bold bg-red-100 text-red-700 border border-red-200 rounded">
                                  VOID
                                </span>
                              )}
                            </div>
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
                          <td
                            className={`py-3 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                              trx.is_void ? 'line-through text-[#94A3B8]' : 'text-[#0F172A]'
                            }`}
                          >
                            {formatRupiah(totalBayar)}
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                              trx.is_void
                                ? 'text-red-600'
                                : laba >= 0
                                  ? 'text-emerald-700'
                                  : 'text-red-600'
                            }`}
                          >
                            {trx.is_void ? 'Dibatalkan' : formatRupiah(laba)}
                          </td>
                          <td className="py-3 px-5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                setVoidMode(false);
                                setVoidReason('');
                                setSelectedReceipt(trx);
                              }}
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
          </>
        )}

        {/* SUB-TAB 2: PENGELUARAN KAS */}
        {subTab === 'pengeluaran' && (
          <>
            <div className="p-5 sm:p-6 border-b border-[#E6EEF5] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-xs text-[#475569]">
                  Total pengeluaran periode terpilih:{' '}
                  <span className="font-mono font-bold text-[#0F172A]">
                    {formatRupiah(metrics.totalPengeluaran)}
                  </span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportPengeluaranCsv}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium text-[#0077AD] bg-[#F4F8FB] hover:bg-[#E8F7FE] border border-[#CBD9E6] rounded-xl transition-colors whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  Ekspor CSV
                </button>
                {userId && (
                  <button
                    type="button"
                    onClick={() => setExpenseOpen(true)}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#00A2E8] hover:bg-[#008AC7] rounded-xl transition-colors whitespace-nowrap"
                  >
                    <PlusCircle className="w-4 h-4" />
                    Tambah Pengeluaran
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E6EEF5] bg-[#F4F8FB]/70 text-xs font-semibold text-[#475569]">
                    <th className="py-3 px-5 whitespace-nowrap">Waktu</th>
                    <th className="py-3 px-4 whitespace-nowrap">Kategori</th>
                    <th className="py-3 px-4 whitespace-nowrap">Keterangan</th>
                    <th className="py-3 px-4 whitespace-nowrap">Oleh</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Jumlah</th>
                    <th className="py-3 px-5 text-right whitespace-nowrap">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EAF1F7] text-sm">
                  {rangePengeluaran.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 px-6 text-center text-xs text-[#64748B]">
                        Belum ada pengeluaran kas tercatat pada rentang waktu ini.
                      </td>
                    </tr>
                  ) : (
                    rangePengeluaran.map((exp) => (
                      <tr key={exp.id} className="hover:bg-[#F4F8FB] transition-colors">
                        <td className="py-3 px-5 text-xs font-mono text-[#475569] whitespace-nowrap">
                          {formatDateTime(getExpenseTime(exp))}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className="px-2 py-0.5 text-xs font-semibold bg-[#F4F8FB] border border-[#DCE7F0] text-[#0077AD] rounded-md">
                            {getExpenseCategory(exp)}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-[#0F172A] font-medium">
                          {exp.keterangan}
                        </td>
                        <td className="py-3 px-4 text-xs text-[#475569] whitespace-nowrap">
                          {getExpenseActor(exp)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-red-700 whitespace-nowrap">
                          {formatRupiah(getExpenseAmount(exp))}
                        </td>
                        <td className="py-3 px-5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setDeleteExpenseTarget(exp)}
                            aria-label={`Hapus pengeluaran ${exp.keterangan}`}
                            className="p-1.5 text-[#64748B] hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* SUB-TAB 2.5: WASTE LOG */}
        {subTab === 'waste' && (
          <>
            <div className="p-5 sm:p-6 border-b border-[#E6EEF5] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-xs text-[#475569]">
                  Total estimasi kerugian waste periode terpilih:{' '}
                  <span className="font-mono font-bold text-[#0F172A]">
                    {formatRupiah(metrics.totalWaste)}
                  </span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportWasteCsv}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium text-[#0077AD] bg-[#F4F8FB] hover:bg-[#E8F7FE] border border-[#CBD9E6] rounded-xl transition-colors whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  Ekspor CSV
                </button>
                {userId && (
                  <button
                    type="button"
                    onClick={openWasteModal}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#00A2E8] hover:bg-[#008AC7] rounded-xl transition-colors whitespace-nowrap"
                  >
                    <PlusCircle className="w-4 h-4" />
                    Catat Waste
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E6EEF5] bg-[#F4F8FB]/70 text-xs font-semibold text-[#475569]">
                    <th className="py-3 px-5 whitespace-nowrap">Waktu</th>
                    <th className="py-3 px-4 whitespace-nowrap">Item</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Jumlah</th>
                    <th className="py-3 px-4 whitespace-nowrap">Keterangan</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Kerugian</th>
                    <th className="py-3 px-5 text-right whitespace-nowrap">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EAF1F7] text-sm">
                  {rangeWaste.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 px-6 text-center text-xs text-[#64748B]">
                        Belum ada catatan waste atau barang rusak pada rentang waktu ini.
                      </td>
                    </tr>
                  ) : (
                    rangeWaste.map((w) => (
                      <tr key={w.id} className="hover:bg-[#F4F8FB] transition-colors">
                        <td className="py-3 px-5 text-xs font-mono text-[#475569] whitespace-nowrap">
                          {formatDateTime(getWasteTime(w))}
                        </td>
                        <td className="py-3 px-4 font-semibold text-[#0F172A] whitespace-nowrap">
                          {w.nama_item || '-'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-[#0F172A] whitespace-nowrap">
                          {formatNumber(getWasteQty(w))} {w.satuan || ''}
                        </td>
                        <td className="py-3 px-4 text-xs text-[#475569]">
                          {getWasteNote(w)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-amber-700 whitespace-nowrap">
                          {formatRupiah(getWasteLoss(w))}
                        </td>
                        <td className="py-3 px-5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setDeleteWasteTarget(w)}
                            aria-label={`Hapus catatan waste ${w.nama_item || w.id}`}
                            className="p-1.5 text-[#64748B] hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* SUB-TAB 3: SHIFT KASIR */}
        {subTab === 'shift' && (
          <>
            <div className="p-5 sm:p-6 border-b border-[#E6EEF5] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-[#475569]">
                Menampilkan {rangeShifts.length} riwayat shift kasir pada rentang terpilih
              </p>
              <button
                type="button"
                onClick={handleExportShiftCsv}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium text-[#0077AD] bg-[#F4F8FB] hover:bg-[#E8F7FE] border border-[#CBD9E6] rounded-xl transition-colors whitespace-nowrap self-start sm:self-auto"
              >
                <Download className="w-4 h-4" />
                Ekspor CSV Shift
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E6EEF5] bg-[#F4F8FB]/70 text-xs font-semibold text-[#475569]">
                    <th className="py-3 px-5 whitespace-nowrap">Kasir</th>
                    <th className="py-3 px-4 whitespace-nowrap">Status</th>
                    <th className="py-3 px-4 whitespace-nowrap">Waktu Buka</th>
                    <th className="py-3 px-4 whitespace-nowrap">Waktu Tutup</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Modal Awal</th>
                    <th className="py-3 px-5 text-right whitespace-nowrap">Selisih Kas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EAF1F7] text-sm">
                  {rangeShifts.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 px-6 text-center text-xs text-[#64748B]">
                        Belum ada data shift kasir pada rentang waktu ini.
                      </td>
                    </tr>
                  ) : (
                    rangeShifts.map((s) => {
                      const isClosed =
                        (s.status || '').toLowerCase() === 'closed' ||
                        (s.status || '').toLowerCase() === 'tutup' ||
                        Boolean(s.waktu_tutup);
                      const selisih = Number(s.selisih_kas ?? 0);
                      return (
                        <tr key={s.id} className="hover:bg-[#F4F8FB] transition-colors">
                          <td className="py-3 px-5 font-semibold text-[#0F172A] whitespace-nowrap">
                            {s.nama_kasir || 'Kasir'}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 text-xs font-semibold rounded-md border ${
                                isClosed
                                  ? 'bg-[#F4F8FB] text-[#475569] border-[#DCE7F0]'
                                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              }`}
                            >
                              {isClosed ? 'TUTUP' : 'AKTIF'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-xs font-mono text-[#475569] whitespace-nowrap">
                            {formatDateTime(s.waktu_buka)}
                          </td>
                          <td className="py-3 px-4 text-xs font-mono text-[#475569] whitespace-nowrap">
                            {s.waktu_tutup ? formatDateTime(s.waktu_tutup) : '-'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-[#0F172A] whitespace-nowrap">
                            {formatRupiah(s.modal_awal)}
                          </td>
                          <td
                            className={`py-3 px-5 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                              selisih < 0
                                ? 'text-red-600'
                                : selisih > 0
                                  ? 'text-emerald-700'
                                  : 'text-[#475569]'
                            }`}
                          >
                            {formatRupiah(selisih)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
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
                  Otomatis menyertakan <code className="font-mono">cloud_id</code> &amp;{' '}
                  <code className="font-mono">local_id</code>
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
                      <option key={cat.value} value={cat.value}>
                        {cat.label}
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

      {/* Waste Log Modal */}
      {wasteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="waste-modal-title"
        >
          <div className="w-full max-w-md bg-white border border-[#DCE7F0] rounded-2xl shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E6EEF5]">
              <div>
                <h2 id="waste-modal-title" className="text-lg font-bold text-[#0F172A]">
                  Catat Waste / Barang Rusak
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Tersinkron ke <code className="font-mono">waste_log</code> dengan{' '}
                  <code className="font-mono">cloud_id</code> &amp; <code className="font-mono">local_id</code>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWasteOpen(false)}
                disabled={savingWaste}
                aria-label="Tutup form waste"
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F4F8FB] transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveWaste}>
              <div className="p-6 space-y-4">
                <div>
                  <label htmlFor="waste-source-type" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Sumber Item
                  </label>
                  <select
                    id="waste-source-type"
                    value={wasteSourceType}
                    onChange={(e) => {
                      const nextType = e.target.value as 'manual' | 'bahan' | 'menu';
                      setWasteSourceType(nextType);
                      const qtyNum = Number(wasteJumlah) || 1;
                      if (nextType === 'bahan' && bahanBaku.length > 0) {
                        const first = bahanBaku[0];
                        setWasteSourceId(first.id);
                        setWasteNamaItem(first.nama);
                        setWasteSatuan(first.satuan || 'gram');
                        setWasteKerugian(
                          String(Math.round(qtyNum * Number(first.harga_modal_satuan ?? 0)))
                        );
                      } else if (nextType === 'menu') {
                        const produkJadi = menus.filter((m) => m.is_produk_jadi);
                        if (produkJadi.length > 0) {
                          const first = produkJadi[0];
                          setWasteSourceId(first.id);
                          setWasteNamaItem(first.nama);
                          setWasteSatuan('pcs');
                          setWasteKerugian(String(Math.round(qtyNum * Number(first.hpp ?? 0))));
                        } else {
                          setWasteSourceId('');
                        }
                      } else {
                        setWasteSourceId('');
                      }
                    }}
                    className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                  >
                    <option value="bahan">Bahan Baku ({bahanBaku.length})</option>
                    <option value="menu">Menu Produk Jadi ({menus.filter((m) => m.is_produk_jadi).length})</option>
                    <option value="manual">Input Manual</option>
                  </select>
                </div>

                {wasteSourceType === 'bahan' && bahanBaku.length > 0 && (
                  <div>
                    <label htmlFor="waste-bahan-select" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                      Pilih Bahan Baku
                    </label>
                    <select
                      id="waste-bahan-select"
                      value={wasteSourceId}
                      onChange={(e) => {
                        const b = bahanBaku.find((item) => item.id === e.target.value);
                        setWasteSourceId(e.target.value);
                        if (b) {
                          const qtyNum = Number(wasteJumlah) || 1;
                          setWasteNamaItem(b.nama);
                          setWasteSatuan(b.satuan || 'gram');
                          setWasteKerugian(
                            String(Math.round(qtyNum * Number(b.harga_modal_satuan ?? 0)))
                          );
                        }
                      }}
                      className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A]"
                    >
                      {bahanBaku.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.nama} (Stok: {formatNumber(b.stok)} {b.satuan})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {wasteSourceType === 'menu' && (
                  <div>
                    <label htmlFor="waste-menu-select" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                      Pilih Produk Jadi
                    </label>
                    <select
                      id="waste-menu-select"
                      value={wasteSourceId}
                      onChange={(e) => {
                        const m = menus.find((item) => item.id === e.target.value);
                        setWasteSourceId(e.target.value);
                        if (m) {
                          const qtyNum = Number(wasteJumlah) || 1;
                          setWasteNamaItem(m.nama);
                          setWasteSatuan('pcs');
                          setWasteKerugian(String(Math.round(qtyNum * Number(m.hpp ?? 0))));
                        }
                      }}
                      className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A]"
                    >
                      {menus
                        .filter((m) => m.is_produk_jadi)
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.nama} (Stok: {formatNumber(m.stok_langsung)} pcs)
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                <div>
                  <label htmlFor="waste-nama" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Nama Item
                  </label>
                  <input
                    id="waste-nama"
                    type="text"
                    required
                    value={wasteNamaItem}
                    onChange={(e) => setWasteNamaItem(e.target.value)}
                    placeholder="Contoh: Susu Segar Basi / Croissant Rusak"
                    className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="waste-qty" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                      Jumlah
                    </label>
                    <input
                      id="waste-qty"
                      type="number"
                      min="0.01"
                      step="any"
                      required
                      value={wasteJumlah}
                      onChange={(e) => {
                        const nextQty = e.target.value;
                        setWasteJumlah(nextQty);
                        const qtyNum = Number(nextQty) || 0;
                        if (wasteSourceType === 'bahan') {
                          const b = bahanBaku.find((item) => item.id === wasteSourceId);
                          if (b) {
                            setWasteKerugian(
                              String(Math.round(qtyNum * Number(b.harga_modal_satuan ?? 0)))
                            );
                          }
                        } else if (wasteSourceType === 'menu') {
                          const m = menus.find((item) => item.id === wasteSourceId);
                          if (m) {
                            setWasteKerugian(String(Math.round(qtyNum * Number(m.hpp ?? 0))));
                          }
                        }
                      }}
                      className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A]"
                    />
                  </div>
                  <div>
                    <label htmlFor="waste-satuan" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                      Satuan
                    </label>
                    <input
                      id="waste-satuan"
                      type="text"
                      required
                      value={wasteSatuan}
                      onChange={(e) => setWasteSatuan(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A]"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="waste-kerugian" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Estimasi Kerugian (Rp)
                  </label>
                  <input
                    id="waste-kerugian"
                    type="number"
                    min="0"
                    step="1"
                    required
                    value={wasteKerugian}
                    onChange={(e) => setWasteKerugian(e.target.value)}
                    placeholder="25000"
                    className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A]"
                  />
                </div>

                <div>
                  <label htmlFor="waste-keterangan" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Keterangan / Penyebab
                  </label>
                  <input
                    id="waste-keterangan"
                    type="text"
                    value={wasteKeterangan}
                    onChange={(e) => setWasteKeterangan(e.target.value)}
                    placeholder="Contoh: Tumpah saat persiapan / kedaluwarsa"
                    className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A]"
                  />
                </div>

                {(wasteSourceType === 'bahan' || wasteSourceType === 'menu') && wasteSourceId && (
                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#F4F8FB] border border-[#E6EEF5] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={wasteDeductStock}
                      onChange={(e) => setWasteDeductStock(e.target.checked)}
                      className="mt-0.5 rounded border-[#CBD9E6] text-[#00A2E8] focus:ring-[#00A2E8]"
                    />
                    <span className="text-xs text-[#475569] leading-relaxed">
                      Kurangi stok item ini secara otomatis dan catat di{' '}
                      <code className="font-mono">log_stok</code>.
                    </span>
                  </label>
                )}
              </div>

              <div className="px-6 py-4 bg-[#F4F8FB] border-t border-[#E6EEF5] flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setWasteOpen(false)}
                  disabled={savingWaste}
                  className="px-4 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#CBD9E6] rounded-xl hover:bg-[#F4F8FB] transition-colors"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingWaste}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-[#00A2E8] hover:bg-[#008AC7] rounded-xl transition-colors disabled:opacity-60"
                >
                  {savingWaste && <Loader2 className="w-4 h-4 animate-spin" />}
                  Simpan Waste Log
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Receipt Detail & Void Transaction Modal */}
      {activeReceipt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="receipt-modal-title"
        >
          <div className="w-full max-w-lg bg-white border border-[#DCE7F0] rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-[#E6EEF5]">
              <div>
                <div className="flex items-center gap-2">
                  <h3 id="receipt-modal-title" className="text-lg font-bold text-[#0F172A]">
                    Detail Struk Transaksi
                  </h3>
                  {activeReceipt.is_void && (
                    <span className="px-2 py-0.5 text-xs font-bold bg-red-100 text-red-700 border border-red-200 rounded-md">
                      VOID
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#475569] mt-1 font-mono">
                  {activeReceipt.nomor_struk || activeReceipt.id} ·{' '}
                  {formatDateTime(activeReceipt.tanggal)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedReceipt(null)}
                disabled={voiding}
                aria-label="Tutup detail struk"
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F4F8FB] transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              {activeReceipt.is_void && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 space-y-1">
                  <span className="font-bold block">Transaksi Telah Dibatalkan (Void)</span>
                  <span>Alasan: {activeReceipt.alasan_void || '-'}</span>
                </div>
              )}

              {/* Metadata Summary */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-sm pb-4 border-b border-[#E6EEF5]">
                <div>
                  <span className="text-xs text-[#64748B] block">Kasir</span>
                  <span className="font-semibold text-[#0F172A]">
                    {activeReceipt.nama_kasir || '-'}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-[#64748B] block">Metode Pembayaran</span>
                  <span className="font-semibold text-[#0F172A]">
                    {activeReceipt.metode_bayar || '-'}
                  </span>
                </div>
                {activeReceipt.nama_pelanggan && (
                  <div>
                    <span className="text-xs text-[#64748B] block">Pelanggan</span>
                    <span className="font-semibold text-[#0F172A]">
                      {activeReceipt.nama_pelanggan}
                    </span>
                  </div>
                )}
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
                              {item.add_ons && item.add_ons.length > 0 && (
                                <span className="block text-xs text-[#475569] mt-0.5">
                                  Add-on: {item.add_ons.map((a) => a.nama).join(', ')}
                                </span>
                              )}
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
                    {activeReceipt.items_json && (
                      <pre className="mt-2 p-2.5 bg-white border border-[#DCE7F0] rounded-lg font-mono text-[11px] overflow-x-auto text-[#0F172A]">
                        {activeReceipt.items_json}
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
                    {formatRupiah(activeReceipt.total_hpp)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-emerald-700 font-medium">
                  <span>Estimasi Laba Kotor</span>
                  <span className="font-mono tabular-nums">
                    {activeReceipt.is_void
                      ? formatRupiah(0)
                      : formatRupiah(
                          Number(activeReceipt.total_bayar ?? 0) -
                            Number(activeReceipt.total_hpp ?? 0)
                        )}
                  </span>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-dashed border-[#CBD9E6] text-base font-bold text-[#0F172A]">
                  <span>Total Bayar</span>
                  <span className="font-mono tabular-nums text-[#0077AD]">
                    {formatRupiah(activeReceipt.total_bayar)}
                  </span>
                </div>
              </div>

              {/* Void Confirmation Form */}
              {!activeReceipt.is_void && voidMode && userId && (
                <form
                  onSubmit={handleVoidTransaction}
                  className="p-4 rounded-xl bg-red-50 border border-red-200 space-y-3"
                >
                  <div>
                    <label
                      htmlFor="void-reason-input"
                      className="block text-xs font-bold text-red-900 mb-1"
                    >
                      Alasan Pembatalan (Void)
                    </label>
                    <input
                      id="void-reason-input"
                      type="text"
                      required
                      value={voidReason}
                      onChange={(e) => setVoidReason(e.target.value)}
                      placeholder="Contoh: Salah input metode bayar / pesanan dibatalkan"
                      className="w-full px-3 py-2 bg-white border border-red-300 rounded-lg text-sm text-[#0F172A] focus:outline-none focus:border-red-500"
                    />
                    <p className="text-[11px] text-red-800 mt-1.5">
                      Stok menu produk jadi dan bahan baku resep/add-on akan dikembalikan otomatis ke inventori dan dicatat ke log stok.
                    </p>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setVoidMode(false);
                        setVoidReason('');
                      }}
                      disabled={voiding}
                      className="px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD9E6] rounded-lg"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={voiding}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-60"
                    >
                      {voiding && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      Konfirmasi Void &amp; Kembalikan Stok
                    </button>
                  </div>
                </form>
              )}
            </div>

            <div className="px-6 py-4 bg-[#F4F8FB] border-t border-[#E6EEF5] flex items-center justify-between gap-3">
              <div>
                {!activeReceipt.is_void && !voidMode && userId && (
                  <button
                    type="button"
                    onClick={() => setVoidMode(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-white hover:bg-red-50 border border-red-200 rounded-xl transition-colors"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    Batalkan Transaksi (Void)
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedReceipt(null)}
                disabled={voiding}
                className="px-5 py-2 text-sm font-semibold text-white bg-[#00A2E8] hover:bg-[#008AC7] rounded-xl transition-colors"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Cash Expense Confirmation */}
      <ConfirmModal
        open={Boolean(deleteExpenseTarget)}
        title="Hapus Pengeluaran Kas?"
        description={`Pengeluaran "${deleteExpenseTarget?.keterangan ?? ''}" senilai ${formatRupiah(
          deleteExpenseTarget ? getExpenseAmount(deleteExpenseTarget) : 0
        )} akan dihapus dari laporan.`}
        confirmLabel="Ya, Hapus"
        loading={deletingExpense}
        onConfirm={handleConfirmDeleteExpense}
        onCancel={() => setDeleteExpenseTarget(null)}
      />

      {/* Delete Waste Log Confirmation */}
      <ConfirmModal
        open={Boolean(deleteWasteTarget)}
        title="Hapus Catatan Waste?"
        description={`Catatan waste "${deleteWasteTarget?.nama_item ?? ''}" senilai ${formatRupiah(
          deleteWasteTarget ? getWasteLoss(deleteWasteTarget) : 0
        )} akan dihapus dari laporan.`}
        confirmLabel="Ya, Hapus"
        loading={deletingWaste}
        onConfirm={handleConfirmDeleteWaste}
        onCancel={() => setDeleteWasteTarget(null)}
      />

      {/* Delete Hold Order Confirmation */}
      <ConfirmModal
        open={Boolean(deleteHoldTarget)}
        title="Batalkan Pesanan Aktif?"
        description={`Pesanan tertahan atas nama "${
          deleteHoldTarget?.nama_pelanggan ||
          deleteHoldTarget?.nomor_meja ||
          deleteHoldTarget?.meja ||
          'Pelanggan'
        }" akan dihapus dari antrian open bill.`}
        confirmLabel="Ya, Batalkan Pesanan"
        loading={deletingHold}
        onConfirm={handleConfirmDeleteHold}
        onCancel={() => setDeleteHoldTarget(null)}
      />
    </div>
  );
}
