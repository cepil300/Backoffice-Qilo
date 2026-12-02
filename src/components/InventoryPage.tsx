import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowUpCircle,
  Download,
  Edit3,
  History,
  Loader2,
  Package,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  adaptiveMutate,
  catatPengeluaranKas,
  deleteByForeignKeys,
  deleteRecord,
  generateCloudId,
  generateLocalId,
  getErrorMessage,
  sesuaikanStokBahan,
  updateRecordExact,
  type BahanBaku,
  type LogStok,
  type MenuItem,
} from '../lib/supabase';
import {
  downloadCsv,
  formatDateTime,
  formatNumber,
  formatRupiah,
  getLowStockThreshold,
  getSortableTimeMs,
  isLowStock,
} from '../utils/format';
import { ConfirmModal } from './ConfirmModal';

interface InventoryPageProps {
  userId: string;
  bahanBaku: BahanBaku[];
  menus?: MenuItem[];
  logStok?: LogStok[];
  loading: boolean;
  syncing?: boolean;
  onRefresh: () => Promise<void>;
  onManualRefresh?: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

const UNIT_SUGGESTIONS = ['gram', 'ml', 'kg', 'liter', 'pcs', 'pack', 'botol', 'kaleng'];

interface BahanFormState {
  id: string | null;
  cloud_id: string | null;
  local_id: number | null;
  nama: string;
  satuan: string;
  stok: string;
  harga_modal_satuan: string;
}

const EMPTY_BAHAN: BahanFormState = {
  id: null,
  cloud_id: null,
  local_id: null,
  nama: '',
  satuan: 'gram',
  stok: '',
  harga_modal_satuan: '',
};

function getLogDelta(log: LogStok): number {
  return Number(log.jumlah_perubahan ?? log.perubahan ?? 0);
}

function getLogActivity(log: LogStok): string {
  return (log.jenis_aktivitas ?? log.tipe ?? 'PENYESUAIAN').trim();
}

function getLogNote(log: LogStok): string {
  return (log.catatan ?? log.keterangan ?? getLogActivity(log) ?? 'Perubahan stok').trim();
}

function getLogTime(log: LogStok): number {
  return getSortableTimeMs(log.waktu ?? log.tanggal ?? log.created_at);
}

export function InventoryPage({
  userId,
  bahanBaku,
  menus = [],
  logStok = [],
  loading,
  syncing = false,
  onRefresh,
  onManualRefresh,
  onNotify,
}: InventoryPageProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'low'>('all');

  // Add / Edit modal
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<BahanFormState>(EMPTY_BAHAN);
  const [savingForm, setSavingForm] = useState(false);

  // Restock Cepat modal
  const [restockTarget, setRestockTarget] = useState<BahanBaku | null>(null);
  const [tambahStok, setTambahStok] = useState('');
  const [hargaBeliBaru, setHargaBeliBaru] = useState('');
  const [catatKasKulakan, setCatatKasKulakan] = useState(false);
  const [savingRestock, setSavingRestock] = useState(false);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<BahanBaku | null>(null);
  const [deleting, setDeleting] = useState(false);

  const summary = useMemo(() => {
    let totalAsset = 0;
    let lowCount = 0;
    for (const item of bahanBaku) {
      const stok = Number(item.stok ?? 0);
      const harga = Number(item.harga_modal_satuan ?? 0);
      totalAsset += stok * harga;
      if (isLowStock(stok, item.satuan)) lowCount += 1;
    }
    return { totalItems: bahanBaku.length, totalAsset, lowCount };
  }, [bahanBaku]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bahanBaku.filter((item) => {
      if (stockFilter === 'low' && !isLowStock(item.stok, item.satuan)) {
        return false;
      }
      if (!q) return true;
      return (
        (item.nama || '').toLowerCase().includes(q) ||
        (item.satuan || '').toLowerCase().includes(q)
      );
    });
  }, [bahanBaku, searchQuery, stockFilter]);

  const recentLogs = useMemo(() => logStok.slice(0, 15), [logStok]);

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

  const handleExportStockCsv = () => {
    const produkJadi = menus.filter((m) => m.is_produk_jadi || m.pakai_resep === false);
    if (bahanBaku.length === 0 && produkJadi.length === 0) {
      onNotify('info', 'Belum ada data stok bahan baku atau produk jadi untuk diekspor.');
      return;
    }

    const headers = [
      'Tipe Item',
      'Nama Item',
      'Sisa Stok',
      'Satuan',
      'Harga Modal / Satuan (Rp)',
      'Nilai Aset (Rp)',
      'Status Stok',
    ];

    const rows: (string | number)[][] = [];
    for (const item of bahanBaku) {
      const stok = Number(item.stok ?? 0);
      const modal = Number(item.harga_modal_satuan ?? 0);
      const status =
        stok < 0
          ? 'Stok Minus (Selisih Offline)'
          : isLowStock(stok, item.satuan)
            ? 'Stok Menipis'
            : 'Aman';
      rows.push([
        'Bahan Baku',
        item.nama,
        stok,
        item.satuan || 'unit',
        modal,
        Math.round(stok * modal),
        status,
      ]);
    }

    for (const m of produkJadi) {
      const stok = Number(m.stok_langsung ?? 0);
      const hpp = Number(m.hpp ?? 0);
      const status =
        stok < 0 ? 'Stok Minus (Selisih Offline)' : stok <= 5 ? 'Stok Menipis' : 'Aman';
      rows.push([
        'Produk Jadi',
        m.nama,
        stok,
        'pcs',
        hpp,
        Math.round(stok * hpp),
        status,
      ]);
    }

    const stamp = new Date().toISOString().slice(0, 10);
    downloadCsv(`laporan-stok-qilo-${stamp}.csv`, headers, rows);
    onNotify('success', `Berhasil mengekspor ${rows.length} item stok ke CSV.`);
  };

  const handleExportLogStokCsv = () => {
    if (logStok.length === 0) {
      onNotify('info', 'Belum ada riwayat pergerakan stok untuk diekspor.');
      return;
    }

    const headers = [
      'Waktu',
      'Nama Item',
      'Jenis Aktivitas',
      'Perubahan',
      'Stok Sebelum',
      'Stok Sesudah',
      'Oleh',
      'Catatan',
    ];

    const rows = logStok.map((log) => [
      formatDateTime(getLogTime(log)),
      log.nama_item || '-',
      getLogActivity(log),
      getLogDelta(log),
      log.stok_sebelum ?? '-',
      log.stok_sesudah ?? '-',
      log.oleh || '-',
      getLogNote(log),
    ]);

    const stamp = new Date().toISOString().slice(0, 10);
    downloadCsv(`log-pergerakan-stok-qilo-${stamp}.csv`, headers, rows);
    onNotify('success', `Berhasil mengekspor ${logStok.length} baris log stok ke CSV.`);
  };

  const openAddModal = () => {
    setForm(EMPTY_BAHAN);
    setFormOpen(true);
  };

  const openEditModal = (item: BahanBaku) => {
    setForm({
      id: item.id,
      cloud_id: item.cloud_id ?? null,
      local_id: item.local_id ?? null,
      nama: item.nama || '',
      satuan: item.satuan || 'gram',
      stok: String(item.stok ?? 0),
      harga_modal_satuan: String(item.harga_modal_satuan ?? 0),
    });
    setFormOpen(true);
  };

  const openRestockModal = (item: BahanBaku) => {
    setRestockTarget(item);
    setTambahStok('');
    setHargaBeliBaru(String(item.harga_modal_satuan ?? 0));
    setCatatKasKulakan(false);
  };

  const handleSaveBahan = async (e: FormEvent) => {
    e.preventDefault();
    const nama = form.nama.trim();
    const satuan = form.satuan.trim() || 'pcs';
    const parsedStok = Number(form.stok);
    const stok = Number.isFinite(parsedStok) ? parsedStok : 0;
    const hargaModal = Math.max(0, Math.round(Number(form.harga_modal_satuan) || 0));

    if (!nama) {
      onNotify('error', 'Nama bahan baku tidak boleh kosong.');
      return;
    }

    setSavingForm(true);
    try {
      const existingItem = form.id ? bahanBaku.find((b) => b.id === form.id) : undefined;
      const cloudId = form.cloud_id || existingItem?.cloud_id || form.id || generateCloudId();
      const localId = form.local_id ?? existingItem?.local_id ?? generateLocalId();
      const targetId = form.id ?? cloudId;
      const nowIso = new Date().toISOString();

      if (form.id) {
        const stockChanged =
          Boolean(existingItem) && stok !== Number(existingItem?.stok ?? 0);

        const updatePayload: Record<string, unknown> = {
          cloud_id: cloudId,
          local_id: localId,
          nama,
          satuan,
          harga_modal_satuan: hargaModal,
          updated_at: nowIso,
        };
        if (!stockChanged) {
          updatePayload.stok = stok;
        }

        const updatedRow = await updateRecordExact(
          'bahan_baku',
          {
            id: form.id,
            cloud_id: existingItem?.cloud_id ?? form.cloud_id,
            local_id: existingItem?.local_id ?? form.local_id,
          },
          userId,
          updatePayload
        );

        if (stockChanged && existingItem) {
          const delta = stok - Number(existingItem.stok ?? 0);
          await sesuaikanStokBahan({
            userId,
            bahanId: String(updatedRow.id || form.id),
            delta,
            hargaModalBaru: hargaModal,
            cloudId: generateCloudId(),
            keterangan: `Penyesuaian stok "${nama}" dari Web Backoffice`,
          });
        }
      } else {
        await adaptiveMutate('insert', 'bahan_baku', {
          id: targetId,
          cloud_id: cloudId,
          local_id: localId,
          user_id: userId,
          nama,
          satuan,
          stok,
          harga_modal_satuan: hargaModal,
          updated_at: nowIso,
        });
      }

      await onRefresh();
      setFormOpen(false);
      onNotify(
        'success',
        form.id
          ? `Bahan baku "${nama}" berhasil diperbarui.`
          : `Bahan baku "${nama}" berhasil ditambahkan.`
      );
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal menyimpan bahan baku.'));
    } finally {
      setSavingForm(false);
    }
  };

  const restockPreview = useMemo(() => {
    if (!restockTarget) return null;
    const oldStock = Number(restockTarget.stok ?? 0);
    const oldCost = Math.max(0, Number(restockTarget.harga_modal_satuan ?? 0));
    const addedStock = Math.max(0, Number(tambahStok) || 0);
    const newUnitCost = Math.max(0, Number(hargaBeliBaru) || 0);

    const nextStock = oldStock + addedStock;
    const avgCost =
      oldStock > 0 && nextStock > 0
        ? Math.round((oldStock * oldCost + addedStock * newUnitCost) / nextStock)
        : Math.round(newUnitCost);
    const totalKulakan = Math.round(addedStock * newUnitCost);

    return { oldStock, oldCost, addedStock, nextStock, avgCost, totalKulakan };
  }, [restockTarget, tambahStok, hargaBeliBaru]);

  const handleSaveRestock = async (e: FormEvent) => {
    e.preventDefault();
    if (!restockTarget || !restockPreview) return;

    if (restockPreview.addedStock <= 0) {
      onNotify('error', 'Jumlah tambahan stok harus lebih dari 0.');
      return;
    }

    setSavingRestock(true);
    try {
      const restockCloudId = generateCloudId();
      await sesuaikanStokBahan({
        userId,
        bahanId: restockTarget.id,
        delta: restockPreview.addedStock,
        hargaModalBaru: restockPreview.avgCost,
        cloudId: restockCloudId,
        keterangan: `Restock kulakan "${restockTarget.nama}" dari Web Backoffice`,
      });

      if (catatKasKulakan && restockPreview.totalKulakan > 0) {
        try {
          await catatPengeluaranKas({
            userId,
            kategori: 'BAHAN',
            keterangan: `Kulakan ${restockTarget.nama} (+${formatNumber(restockPreview.addedStock)} ${restockTarget.satuan})`,
            jumlah: restockPreview.totalKulakan,
            oleh: 'Owner (Backoffice)',
            waktu: Date.now(),
            cloudId: generateCloudId(),
          });
        } catch (kasErr: unknown) {
          const kasMsg = getErrorMessage(kasErr, 'Gagal mencatat pengeluaran kas kulakan.');
          onNotify('info', `Stok bertambah, namun catatan pengeluaran kas gagal: ${kasMsg}`);
        }
      }

      await onRefresh();
      onNotify(
        'success',
        `Stok "${restockTarget.nama}" bertambah +${formatNumber(restockPreview.addedStock)} ${restockTarget.satuan} secara atomik.`
      );
      setRestockTarget(null);
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal memperbarui stok bahan.'));
    } finally {
      setSavingRestock(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteByForeignKeys('resep_menu', userId, [
        { column: 'bahan_id', value: deleteTarget.id },
        { column: 'bahan_baku_id', value: deleteTarget.id },
        { column: 'bahan_local_id', value: deleteTarget.local_id },
        { column: 'bahan_baku_local_id', value: deleteTarget.local_id },
      ]);
      await deleteByForeignKeys('resep_add_on', userId, [
        { column: 'bahan_id', value: deleteTarget.id },
        { column: 'bahan_baku_id', value: deleteTarget.id },
        { column: 'bahan_local_id', value: deleteTarget.local_id },
        { column: 'bahan_baku_local_id', value: deleteTarget.local_id },
      ]);
      await deleteRecord('bahan_baku', deleteTarget, userId);

      await onRefresh();
      onNotify('success', `Bahan "${deleteTarget.nama}" berhasil dihapus.`);
      setDeleteTarget(null);
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal menghapus bahan baku.'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0F172A] tracking-tight">
            Inventory Stok Bahan Baku
          </h1>
          <p className="text-sm text-[#475569] mt-1">
            Pantau sisa bahan baku, nilai aset inventori, restock cepat, dan ekspor laporan stok CSV.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start lg:self-auto">
          <button
            type="button"
            onClick={() => (onManualRefresh ? onManualRefresh() : onRefresh())}
            disabled={syncing || loading}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 bg-white hover:bg-[#E8F7FE] text-[#0077AD] border border-[#CBD9E6] text-xs sm:text-sm font-semibold rounded-xl transition-colors whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 text-[#00A2E8] ${syncing ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={handleExportStockCsv}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 bg-white hover:bg-[#E8F7FE] text-[#0077AD] border border-[#CBD9E6] text-xs sm:text-sm font-semibold rounded-xl transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4 text-[#00A2E8]" />
            Ekspor Stok CSV
          </button>

          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#00A2E8] hover:bg-[#008AC7] text-white text-xs sm:text-sm font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Tambah Bahan Baku
          </button>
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

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-[#DCE7F0] rounded-2xl p-5">
          <span className="text-xs font-medium text-[#475569]">Total Jenis Bahan</span>
          <p className="mt-2 text-2xl font-bold text-[#0F172A] font-mono tabular-nums">
            {summary.totalItems}
          </p>
        </div>

        <div className="bg-white border border-[#DCE7F0] rounded-2xl p-5">
          <span className="text-xs font-medium text-[#475569]">Total Nilai Aset Stok</span>
          <p className="mt-2 text-2xl font-bold text-[#0077AD] font-mono tabular-nums">
            {formatRupiah(summary.totalAsset)}
          </p>
        </div>

        <div className="bg-white border border-[#DCE7F0] rounded-2xl p-5">
          <span className="text-xs font-medium text-[#475569]">Peringatan Stok Menipis</span>
          <p
            className={`mt-2 text-2xl font-bold font-mono tabular-nums ${
              summary.lowCount > 0 ? 'text-red-600' : 'text-emerald-700'
            }`}
          >
            {summary.lowCount} bahan
          </p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white border border-[#DCE7F0] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari nama bahan baku atau satuan..."
            className="w-full pl-10 pr-4 py-2 text-sm bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
          />
        </div>

        <div className="inline-flex items-center gap-1 p-1 bg-[#F4F8FB] border border-[#DCE7F0] rounded-xl self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setStockFilter('all')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              stockFilter === 'all'
                ? 'bg-white text-[#0077AD] shadow-xs border border-[#DCE7F0]'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Semua Bahan ({summary.totalItems})
          </button>
          <button
            type="button"
            onClick={() => setStockFilter('low')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              stockFilter === 'low'
                ? 'bg-red-600 text-white'
                : 'text-[#475569] hover:text-red-700'
            }`}
          >
            Stok Menipis ({summary.lowCount})
          </button>
        </div>
      </div>

      {/* Raw Material Table */}
      <div className="bg-white border border-[#DCE7F0] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E6EEF5] bg-[#F4F8FB]/70 text-xs font-semibold text-[#475569]">
                <th className="py-3.5 px-5 whitespace-nowrap">Nama Bahan</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Sisa Stok &amp; Satuan</th>
                <th className="py-3.5 px-4 text-right whitespace-nowrap">Harga Modal / Satuan</th>
                <th className="py-3.5 px-4 text-right whitespace-nowrap">Total Nilai Aset Stok</th>
                <th className="py-3.5 px-5 text-right whitespace-nowrap">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAF1F7] text-sm">
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    <td className="py-3.5 px-5"><div className="h-4 w-36 bg-[#E4EDF5] rounded" /></td>
                    <td className="py-3.5 px-4"><div className="h-4 w-28 bg-[#E4EDF5] rounded" /></td>
                    <td className="py-3.5 px-4"><div className="h-4 w-24 bg-[#E4EDF5] rounded ml-auto" /></td>
                    <td className="py-3.5 px-4"><div className="h-4 w-28 bg-[#E4EDF5] rounded ml-auto" /></td>
                    <td className="py-3.5 px-5"><div className="h-7 w-32 bg-[#E4EDF5] rounded ml-auto" /></td>
                  </tr>
                ))
              ) : filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-14 px-6 text-center">
                    <Package className="w-9 h-9 text-[#00A2E8]/60 mx-auto mb-2.5" />
                    <p className="text-sm font-semibold text-[#0F172A]">
                      {bahanBaku.length === 0
                        ? 'Belum ada bahan baku tercatat'
                        : 'Tidak ada bahan baku yang cocok'}
                    </p>
                    <p className="text-xs text-[#64748B] mt-1">
                      {bahanBaku.length === 0
                        ? 'Tambahkan bahan baku seperti biji kopi, susu segar, atau sirup untuk mulai memantau inventori.'
                        : 'Coba ubah filter atau kata kunci pencarian.'}
                    </p>
                  </td>
                </tr>
              ) : (
                filteredItems.map((item) => {
                  const stok = Number(item.stok ?? 0);
                  const hargaModal = Number(item.harga_modal_satuan ?? 0);
                  const nilaiAset = stok * hargaModal;
                  const low = isLowStock(stok, item.satuan);
                  const threshold = getLowStockThreshold(item.satuan);

                  return (
                    <tr key={item.id} className="hover:bg-[#F4F8FB] transition-colors">
                      <td className="py-3.5 px-5 font-semibold text-[#0F172A] whitespace-nowrap">
                        {item.nama}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span
                            className={`font-mono tabular-nums font-semibold ${
                              low ? 'text-red-700' : 'text-[#0F172A]'
                            }`}
                          >
                            {formatNumber(stok)} {item.satuan}
                          </span>
                          {low && (
                            <span
                              title={`Batas aman: > ${formatNumber(threshold)} ${item.satuan}`}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-xs font-semibold ${
                                stok < 0
                                  ? 'bg-red-600 border-red-600 text-white'
                                  : 'bg-red-50 border-red-200 text-red-700'
                              }`}
                            >
                              <AlertTriangle className="w-3 h-3" />
                              {stok < 0 ? 'Stok Minus' : 'Stok Menipis'}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[#475569] whitespace-nowrap">
                        {formatRupiah(hargaModal)} / {item.satuan}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-[#0F172A] whitespace-nowrap">
                        {formatRupiah(nilaiAset)}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openRestockModal(item)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#00A2E8] hover:bg-[#008AC7] rounded-lg transition-colors whitespace-nowrap"
                          >
                            <ArrowUpCircle className="w-3.5 h-3.5" />
                            Restock Cepat
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(item)}
                            title="Edit bahan"
                            aria-label={`Edit ${item.nama}`}
                            className="p-1.5 text-[#475569] hover:text-[#0077AD] hover:bg-[#E8F7FE] rounded-lg transition-colors"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(item)}
                            title="Hapus bahan"
                            aria-label={`Hapus ${item.nama}`}
                            className="p-1.5 text-[#64748B] hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Stock Movement Log */}
      {recentLogs.length > 0 && (
        <section className="bg-white border border-[#DCE7F0] rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E6EEF5] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <History className="w-4 h-4 text-[#00A2E8]" />
              <div>
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Log Pergerakan Stok
                </h2>
                <p className="text-xs text-[#64748B]">
                  Catatan pemakaian resep kasir, kulakan, &amp; pengembalian void ({logStok.length} riwayat)
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleExportLogStokCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0077AD] bg-[#F4F8FB] hover:bg-[#E8F7FE] border border-[#CBD9E6] rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Ekspor Log CSV
            </button>
          </div>
          <div className="divide-y divide-[#EAF1F7]">
            {recentLogs.map((log) => {
              const delta = getLogDelta(log);
              const ts = getLogTime(log);
              const activity = getLogActivity(log);
              return (
                <div
                  key={log.id}
                  className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-[#F4F8FB] transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[#0F172A] text-sm truncate">
                        {log.nama_item || 'Penyesuaian Stok'}
                      </span>
                      <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-[#F4F8FB] border border-[#DCE7F0] text-[#0077AD] rounded">
                        {activity}
                      </span>
                    </div>
                    <span className="text-[#64748B] block truncate mt-0.5">
                      {getLogNote(log)}
                      {log.oleh ? ` · Oleh: ${log.oleh}` : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-4 shrink-0">
                    {log.stok_sebelum !== undefined &&
                      log.stok_sebelum !== null &&
                      log.stok_sesudah !== undefined &&
                      log.stok_sesudah !== null && (
                        <span className="font-mono text-[11px] text-[#64748B]">
                          {formatNumber(log.stok_sebelum)} → {formatNumber(log.stok_sesudah)}
                        </span>
                      )}
                    <span
                      className={`font-mono tabular-nums font-bold text-sm ${
                        delta >= 0 ? 'text-emerald-700' : 'text-red-600'
                      }`}
                    >
                      {delta >= 0 ? `+${formatNumber(delta)}` : formatNumber(delta)}
                    </span>
                    {ts > 0 && (
                      <span className="font-mono text-[#64748B]">{formatDateTime(ts)}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Add / Edit Bahan Modal */}
      {formOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bahan-modal-title"
        >
          <div className="w-full max-w-md bg-white border border-[#DCE7F0] rounded-2xl shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E6EEF5]">
              <h2 id="bahan-modal-title" className="text-lg font-bold text-[#0F172A]">
                {form.id ? 'Edit Bahan Baku' : 'Tambah Bahan Baku'}
              </h2>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                disabled={savingForm}
                aria-label="Tutup form bahan"
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F4F8FB] transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveBahan}>
              <div className="p-6 space-y-4">
                <div>
                  <label htmlFor="bahan-nama" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Nama Bahan Baku
                  </label>
                  <input
                    id="bahan-nama"
                    type="text"
                    required
                    value={form.nama}
                    onChange={(e) => setForm((f) => ({ ...f, nama: e.target.value }))}
                    placeholder="Contoh: Biji Kopi Arabika House Blend"
                    className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="bahan-stok" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                      Stok Saat Ini
                    </label>
                    <input
                      id="bahan-stok"
                      type="number"
                      step="any"
                      required
                      value={form.stok}
                      onChange={(e) => setForm((f) => ({ ...f, stok: e.target.value }))}
                      placeholder="1000"
                      className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                    />
                  </div>
                  <div>
                    <label htmlFor="bahan-satuan" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                      Satuan
                    </label>
                    <input
                      id="bahan-satuan"
                      type="text"
                      list="unit-suggestions"
                      required
                      value={form.satuan}
                      onChange={(e) => setForm((f) => ({ ...f, satuan: e.target.value }))}
                      placeholder="gram"
                      className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                    />
                    <datalist id="unit-suggestions">
                      {UNIT_SUGGESTIONS.map((u) => (
                        <option key={u} value={u} />
                      ))}
                    </datalist>
                  </div>
                </div>

                <div>
                  <label htmlFor="bahan-harga" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Harga Modal per {form.satuan || 'Satuan'} (Rp)
                  </label>
                  <input
                    id="bahan-harga"
                    type="number"
                    min="0"
                    step="1"
                    required
                    value={form.harga_modal_satuan}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, harga_modal_satuan: e.target.value }))
                    }
                    placeholder="250"
                    className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                  />
                </div>
              </div>

              <div className="px-6 py-4 bg-[#F4F8FB] border-t border-[#E6EEF5] flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  disabled={savingForm}
                  className="px-4 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#CBD9E6] rounded-xl hover:bg-[#F4F8FB] transition-colors"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingForm}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-[#00A2E8] hover:bg-[#008AC7] rounded-xl transition-colors disabled:opacity-60"
                >
                  {savingForm && <Loader2 className="w-4 h-4 animate-spin" />}
                  {form.id ? 'Simpan Perubahan' : 'Simpan Bahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Restock Cepat Modal */}
      {restockTarget && restockPreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="restock-modal-title"
        >
          <div className="w-full max-w-md bg-white border border-[#DCE7F0] rounded-2xl shadow-xl overflow-hidden">
            <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-[#E6EEF5]">
              <div>
                <h2 id="restock-modal-title" className="text-lg font-bold text-[#0F172A]">
                  Restock Cepat
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">{restockTarget.nama}</p>
              </div>
              <button
                type="button"
                onClick={() => setRestockTarget(null)}
                disabled={savingRestock}
                aria-label="Tutup form restock"
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F4F8FB] transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveRestock}>
              <div className="p-6 space-y-4">
                <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-[#F4F8FB] border border-[#E6EEF5] text-xs">
                  <div>
                    <span className="text-[#64748B] block">Stok Lama</span>
                    <span className="font-mono font-semibold text-[#0F172A] text-sm">
                      {formatNumber(restockPreview.oldStock)} {restockTarget.satuan}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#64748B] block">Modal Lama / {restockTarget.satuan}</span>
                    <span className="font-mono font-semibold text-[#0F172A] text-sm">
                      {formatRupiah(restockPreview.oldCost)}
                    </span>
                  </div>
                </div>

                <div>
                  <label htmlFor="restock-qty" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Tambah Stok ({restockTarget.satuan})
                  </label>
                  <input
                    id="restock-qty"
                    type="number"
                    min="0.01"
                    step="any"
                    required
                    value={tambahStok}
                    onChange={(e) => setTambahStok(e.target.value)}
                    placeholder="Contoh: 1000"
                    className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                  />
                </div>

                <div>
                  <label htmlFor="restock-cost" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Harga Beli per {restockTarget.satuan} Terbaru (Rp)
                  </label>
                  <input
                    id="restock-cost"
                    type="number"
                    min="0"
                    step="1"
                    required
                    value={hargaBeliBaru}
                    onChange={(e) => setHargaBeliBaru(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                  />
                </div>

                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#F4F8FB] border border-[#E6EEF5] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={catatKasKulakan}
                    onChange={(e) => setCatatKasKulakan(e.target.checked)}
                    className="mt-0.5 rounded border-[#CBD9E6] text-[#00A2E8] focus:ring-[#00A2E8]"
                  />
                  <span className="text-xs text-[#475569] leading-relaxed">
                    Catat sebagai <span className="font-semibold text-[#0F172A]">Pengeluaran Kas Kulakan</span>{' '}
                    ({formatRupiah(restockPreview.totalKulakan)}) dengan <code className="font-mono">cloud_id</code> &amp; <code className="font-mono">local_id</code>.
                  </span>
                </label>

                <div className="p-3.5 rounded-xl bg-[#F4F8FB] border border-[#CBD9E6] space-y-1.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-[#475569] text-xs">Estimasi Stok Setelah Restock</span>
                    <span className="font-mono tabular-nums font-bold text-[#0F172A]">
                      {formatNumber(restockPreview.nextStock)} {restockTarget.satuan}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#475569] text-xs">Rata-rata Harga Modal Baru</span>
                    <span className="font-mono tabular-nums font-bold text-[#0077AD]">
                      {formatRupiah(restockPreview.avgCost)} / {restockTarget.satuan}
                    </span>
                  </div>
                </div>
              </div>

              <div className="px-6 py-4 bg-[#F4F8FB] border-t border-[#E6EEF5] flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setRestockTarget(null)}
                  disabled={savingRestock}
                  className="px-4 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#CBD9E6] rounded-xl hover:bg-[#F4F8FB] transition-colors"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingRestock}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-[#00A2E8] hover:bg-[#008AC7] rounded-xl transition-colors disabled:opacity-60"
                >
                  {savingRestock && <Loader2 className="w-4 h-4 animate-spin" />}
                  Simpan Restock
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation */}
      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Hapus Bahan Baku?"
        description={`Bahan "${deleteTarget?.nama ?? ''}" akan dihapus permanen dari inventori.`}
        confirmLabel="Ya, Hapus Bahan"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
