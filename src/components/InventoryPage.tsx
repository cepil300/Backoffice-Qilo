import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowUpCircle,
  Edit3,
  Loader2,
  Package,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { supabase, type BahanBaku } from '../lib/supabase';
import { formatNumber, formatRupiah, getLowStockThreshold, isLowStock } from '../utils/format';
import { ConfirmModal } from './ConfirmModal';

interface InventoryPageProps {
  userId: string;
  bahanBaku: BahanBaku[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

const UNIT_SUGGESTIONS = ['gram', 'ml', 'kg', 'liter', 'pcs', 'pack', 'botol', 'kaleng'];

interface BahanFormState {
  id: string | null;
  nama: string;
  satuan: string;
  stok: string;
  harga_modal_satuan: string;
}

const EMPTY_BAHAN: BahanFormState = {
  id: null,
  nama: '',
  satuan: 'gram',
  stok: '',
  harga_modal_satuan: '',
};

export function InventoryPage({
  userId,
  bahanBaku,
  loading,
  onRefresh,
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

  const openAddModal = () => {
    setForm(EMPTY_BAHAN);
    setFormOpen(true);
  };

  const openEditModal = (item: BahanBaku) => {
    setForm({
      id: item.id,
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
  };

  const handleSaveBahan = async (e: FormEvent) => {
    e.preventDefault();
    const nama = form.nama.trim();
    const satuan = form.satuan.trim() || 'pcs';
    const stok = Math.max(0, Number(form.stok) || 0);
    const hargaModal = Math.max(0, Math.round(Number(form.harga_modal_satuan) || 0));

    if (!nama) {
      onNotify('error', 'Nama bahan baku tidak boleh kosong.');
      return;
    }

    setSavingForm(true);
    try {
      const payload = {
        id: form.id ?? crypto.randomUUID(),
        user_id: userId,
        nama,
        satuan,
        stok,
        harga_modal_satuan: hargaModal,
        updated_at: new Date().toISOString(),
      };

      const { error } = await supabase.from('bahan_baku').upsert(payload, { onConflict: 'id' });
      if (error) throw error;

      await onRefresh();
      setFormOpen(false);
      onNotify(
        'success',
        form.id
          ? `Bahan baku "${nama}" berhasil diperbarui.`
          : `Bahan baku "${nama}" berhasil ditambahkan.`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan bahan baku.';
      onNotify('error', msg);
    } finally {
      setSavingForm(false);
    }
  };

  const restockPreview = useMemo(() => {
    if (!restockTarget) return null;
    const oldStock = Math.max(0, Number(restockTarget.stok ?? 0));
    const oldCost = Math.max(0, Number(restockTarget.harga_modal_satuan ?? 0));
    const addedStock = Math.max(0, Number(tambahStok) || 0);
    const newUnitCost = Math.max(0, Number(hargaBeliBaru) || 0);

    const nextStock = oldStock + addedStock;
    const avgCost =
      nextStock > 0
        ? Math.round((oldStock * oldCost + addedStock * newUnitCost) / nextStock)
        : Math.round(newUnitCost);

    return { oldStock, oldCost, addedStock, nextStock, avgCost };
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
      const { error } = await supabase
        .from('bahan_baku')
        .update({
          stok: restockPreview.nextStock,
          harga_modal_satuan: restockPreview.avgCost,
          updated_at: new Date().toISOString(),
        })
        .eq('id', restockTarget.id)
        .eq('user_id', userId);

      if (error) throw error;

      await onRefresh();
      onNotify(
        'success',
        `Stok "${restockTarget.nama}" bertambah menjadi ${formatNumber(restockPreview.nextStock)} ${restockTarget.satuan}.`
      );
      setRestockTarget(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal memperbarui stok bahan.';
      onNotify('error', msg);
    } finally {
      setSavingRestock(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const { error } = await supabase
        .from('bahan_baku')
        .delete()
        .eq('id', deleteTarget.id)
        .eq('user_id', userId);
      if (error) throw error;

      await onRefresh();
      onNotify('success', `Bahan "${deleteTarget.nama}" berhasil dihapus.`);
      setDeleteTarget(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menghapus bahan baku.';
      onNotify('error', msg);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0F172A] tracking-tight">
            Inventory Stok Bahan Baku
          </h1>
          <p className="text-sm text-[#475569] mt-1">
            Pantau sisa bahan baku, nilai aset inventori, serta restock cepat dengan rata-rata harga modal otomatis.
          </p>
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#00A2E8] hover:bg-[#008AC7] text-white text-sm font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          Tambah Bahan Baku
        </button>
      </div>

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
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-50 border border-red-200 text-red-700 text-xs font-semibold"
                            >
                              <AlertTriangle className="w-3 h-3" />
                              Stok Menipis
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
                      min="0"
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
                    placeholder={`Contoh: 1000`}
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

                <div className="p-3.5 rounded-xl bg-[#F4F8FB] border border-[#CBD9E6] space-y-1.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-[#475569] text-xs">Total Stok Setelah Restock</span>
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
