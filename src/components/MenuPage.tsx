import { useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, ArrowUpCircle, Coffee, Edit3, Loader2, Plus, Search, Trash2, X } from 'lucide-react';
import {
  catatPengeluaranKas,
  generateCloudId,
  sesuaikanStokMenu,
  supabase,
  type MenuItem,
} from '../lib/supabase';
import { formatNumber, formatRupiah } from '../utils/format';
import { ConfirmModal } from './ConfirmModal';

interface MenuPageProps {
  userId: string;
  menus: MenuItem[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

const DEFAULT_CATEGORIES = [
  'Kopi & Espresso',
  'Non-Kopi',
  'Makanan & Pastry',
  'Minuman Botol',
  'Snack',
];

interface MenuFormState {
  id: string | null;
  cloud_id: string | null;
  nama: string;
  kategori: string;
  harga_jual: string;
  hpp: string;
  is_produk_jadi: boolean;
  stok_langsung: string;
}

const EMPTY_FORM: MenuFormState = {
  id: null,
  cloud_id: null,
  nama: '',
  kategori: 'Kopi & Espresso',
  harga_jual: '',
  hpp: '',
  is_produk_jadi: false,
  stok_langsung: '0',
};

export function MenuPage({ userId, menus, loading, onRefresh, onNotify }: MenuPageProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<MenuFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  // Restock Produk Jadi modal
  const [restockTarget, setRestockTarget] = useState<MenuItem | null>(null);
  const [tambahStokMenu, setTambahStokMenu] = useState('');
  const [catatKasKulakan, setCatatKasKulakan] = useState(false);
  const [hargaKulakanPerPcs, setHargaKulakanPerPcs] = useState('');
  const [savingRestock, setSavingRestock] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<MenuItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const categories = useMemo(() => {
    const set = new Set<string>();
    menus.forEach((m) => {
      if (m.kategori?.trim()) set.add(m.kategori.trim());
    });
    return Array.from(set).sort();
  }, [menus]);

  const suggestedCategories = useMemo(() => {
    const set = new Set<string>([...DEFAULT_CATEGORIES, ...categories]);
    return Array.from(set);
  }, [categories]);

  const filteredMenus = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return menus.filter((m) => {
      if (selectedCategory !== 'ALL' && (m.kategori || '').trim() !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        (m.nama || '').toLowerCase().includes(q) ||
        (m.kategori || '').toLowerCase().includes(q)
      );
    });
  }, [menus, searchQuery, selectedCategory]);

  const negativeStockMenus = useMemo(
    () => menus.filter((m) => m.is_produk_jadi && Number(m.stok_langsung ?? 0) < 0),
    [menus]
  );

  const openAddModal = () => {
    setForm(EMPTY_FORM);
    setModalOpen(true);
  };

  const openEditModal = (menu: MenuItem) => {
    setForm({
      id: menu.id,
      cloud_id: menu.cloud_id ?? null,
      nama: menu.nama || '',
      kategori: menu.kategori || '',
      harga_jual: String(menu.harga_jual ?? 0),
      hpp: String(menu.hpp ?? 0),
      is_produk_jadi: Boolean(menu.is_produk_jadi),
      stok_langsung: String(menu.stok_langsung ?? 0),
    });
    setModalOpen(true);
  };

  const openRestockModal = (menu: MenuItem) => {
    setRestockTarget(menu);
    setTambahStokMenu('');
    setCatatKasKulakan(false);
    setHargaKulakanPerPcs(String(menu.hpp ?? 0));
  };

  const liveHargaJual = Number(form.harga_jual) || 0;
  const liveHpp = Number(form.hpp) || 0;
  const liveMargin = liveHargaJual - liveHpp;
  const liveMarginPct = liveHargaJual > 0 ? (liveMargin / liveHargaJual) * 100 : 0;

  const handleSaveMenu = async (e: FormEvent) => {
    e.preventDefault();
    const nama = form.nama.trim();
    const kategori = form.kategori.trim() || 'Umum';
    const hargaJual = Math.max(0, Math.round(Number(form.harga_jual) || 0));
    const hpp = Math.max(0, Math.round(Number(form.hpp) || 0));
    const parsedStok = Number(form.stok_langsung);
    const stokLangsung =
      form.is_produk_jadi && Number.isFinite(parsedStok) ? parsedStok : 0;

    if (!nama) {
      onNotify('error', 'Nama menu tidak boleh kosong.');
      return;
    }

    setSaving(true);
    try {
      const existingMenu = form.id ? menus.find((m) => m.id === form.id) : undefined;
      const cloudId = form.cloud_id || existingMenu?.cloud_id || generateCloudId();
      const targetId = form.id ?? cloudId;

      if (
        form.id &&
        existingMenu &&
        form.is_produk_jadi &&
        existingMenu.is_produk_jadi &&
        stokLangsung !== Number(existingMenu.stok_langsung ?? 0)
      ) {
        const delta = stokLangsung - Number(existingMenu.stok_langsung ?? 0);
        const { error: updateErr } = await supabase
          .from('menus')
          .update({
            cloud_id: cloudId,
            nama,
            kategori,
            harga_jual: hargaJual,
            hpp,
            is_produk_jadi: form.is_produk_jadi,
            updated_at: new Date().toISOString(),
          })
          .eq('id', form.id)
          .eq('user_id', userId);
        if (updateErr) throw updateErr;

        await sesuaikanStokMenu({
          userId,
          menuId: form.id,
          delta,
          cloudId: generateCloudId(),
          keterangan: `Penyesuaian stok menu "${nama}" dari Web Backoffice`,
        });
      } else {
        const payload = {
          id: targetId,
          cloud_id: cloudId,
          user_id: userId,
          nama,
          kategori,
          harga_jual: hargaJual,
          hpp,
          is_produk_jadi: form.is_produk_jadi,
          stok_langsung: stokLangsung,
          updated_at: new Date().toISOString(),
        };

        const { error } = await supabase.from('menus').upsert(payload, { onConflict: 'id' });
        if (error) throw error;
      }

      await onRefresh();
      setModalOpen(false);
      onNotify(
        'success',
        form.id ? `Menu "${nama}" berhasil diperbarui.` : `Menu "${nama}" berhasil ditambahkan.`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan data menu.';
      onNotify('error', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRestockMenu = async (e: FormEvent) => {
    e.preventDefault();
    if (!restockTarget) return;

    const qty = Math.max(0, Number(tambahStokMenu) || 0);
    if (qty <= 0) {
      onNotify('error', 'Jumlah tambahan stok harus lebih dari 0.');
      return;
    }

    setSavingRestock(true);
    try {
      const actionCloudId = generateCloudId();
      await sesuaikanStokMenu({
        userId,
        menuId: restockTarget.id,
        delta: qty,
        cloudId: actionCloudId,
        keterangan: `Restock kulakan produk jadi "${restockTarget.nama}" dari Web Backoffice`,
      });

      if (catatKasKulakan) {
        const unitCost = Math.max(0, Number(hargaKulakanPerPcs) || 0);
        const totalExpense = Math.round(qty * unitCost);
        if (totalExpense > 0) {
          try {
            await catatPengeluaranKas({
              userId,
              kategori: 'Kulakan Produk Jadi',
              keterangan: `Kulakan ${restockTarget.nama} (+${formatNumber(qty)} pcs)`,
              jumlah: totalExpense,
              cloudId: generateCloudId(),
            });
          } catch (kasErr: unknown) {
            const kasMsg =
              kasErr instanceof Error
                ? kasErr.message
                : 'Gagal mencatat pengeluaran kas kulakan.';
            onNotify('info', `Stok menu bertambah, namun catatan kas belum tersimpan: ${kasMsg}`);
          }
        }
      }

      await onRefresh();
      onNotify(
        'success',
        `Stok "${restockTarget.nama}" berhasil ditambah +${formatNumber(qty)} pcs secara atomik.`
      );
      setRestockTarget(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menambah stok produk jadi.';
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
        .from('menus')
        .delete()
        .eq('id', deleteTarget.id)
        .eq('user_id', userId);
      if (error) throw error;

      await onRefresh();
      onNotify('success', `Menu "${deleteTarget.nama}" berhasil dihapus.`);
      setDeleteTarget(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menghapus menu.';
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
            Manajemen Menu &amp; Produk Jadi
          </h1>
          <p className="text-sm text-[#475569] mt-1">
            Kelola daftar harga jual, HPP, dan stok produk jadi yang otomatis tersinkron ke kasir Android.
          </p>
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#00A2E8] hover:bg-[#008AC7] text-white text-sm font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          Tambah Menu Baru
        </button>
      </div>

      {/* Negative Stock Warning Card */}
      {negativeStockMenus.length > 0 && (
        <div
          role="alert"
          className="bg-red-50 border border-red-300 rounded-2xl p-4 sm:p-5 text-red-900 space-y-2"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-red-800">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            <span>Peringatan Selisih Stok Offline</span>
          </div>
          <ul className="space-y-1.5 text-sm text-red-800">
            {negativeStockMenus.map((menu) => (
              <li key={menu.id} className="leading-relaxed">
                Peringatan Selisih Offline: Stok <span className="font-semibold">{menu.nama}</span> minus (
                <span className="font-mono font-bold">{formatNumber(menu.stok_langsung)}</span>). Harap cek fisik barang atau sesuaikan stok.
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Filters Bar */}
      <div className="bg-white border border-[#DCE7F0] rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari nama menu atau kategori..."
            className="w-full pl-10 pr-4 py-2 text-sm bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1 md:pb-0">
          <button
            type="button"
            onClick={() => setSelectedCategory('ALL')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 ${
              selectedCategory === 'ALL'
                ? 'bg-[#00A2E8] text-white'
                : 'bg-[#F4F8FB] text-[#475569] hover:text-[#0F172A] border border-[#E6EEF5]'
            }`}
          >
            Semua ({menus.length})
          </button>
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`px-3.5 py-2 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 ${
                selectedCategory === cat
                  ? 'bg-[#00A2E8] text-white'
                  : 'bg-[#F4F8FB] text-[#475569] hover:text-[#0F172A] border border-[#E6EEF5]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Menu Table */}
      <div className="bg-white border border-[#DCE7F0] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E6EEF5] bg-[#F4F8FB]/70 text-xs font-semibold text-[#475569]">
                <th className="py-3.5 px-5 whitespace-nowrap">Nama Menu</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Kategori</th>
                <th className="py-3.5 px-4 text-right whitespace-nowrap">Harga Jual</th>
                <th className="py-3.5 px-4 text-right whitespace-nowrap">HPP / Modal</th>
                <th className="py-3.5 px-4 text-right whitespace-nowrap">Margin</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Tipe &amp; Stok</th>
                <th className="py-3.5 px-5 text-right whitespace-nowrap">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAF1F7] text-sm">
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    <td className="py-3.5 px-5"><div className="h-4 w-36 bg-[#E4EDF5] rounded" /></td>
                    <td className="py-3.5 px-4"><div className="h-4 w-24 bg-[#E4EDF5] rounded" /></td>
                    <td className="py-3.5 px-4"><div className="h-4 w-20 bg-[#E4EDF5] rounded ml-auto" /></td>
                    <td className="py-3.5 px-4"><div className="h-4 w-20 bg-[#E4EDF5] rounded ml-auto" /></td>
                    <td className="py-3.5 px-4"><div className="h-4 w-24 bg-[#E4EDF5] rounded ml-auto" /></td>
                    <td className="py-3.5 px-4"><div className="h-4 w-28 bg-[#E4EDF5] rounded" /></td>
                    <td className="py-3.5 px-5"><div className="h-7 w-20 bg-[#E4EDF5] rounded ml-auto" /></td>
                  </tr>
                ))
              ) : filteredMenus.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-14 px-6 text-center">
                    <Coffee className="w-9 h-9 text-[#00A2E8]/60 mx-auto mb-2.5" />
                    <p className="text-sm font-semibold text-[#0F172A]">
                      {menus.length === 0 ? 'Belum ada menu terdaftar' : 'Menu tidak ditemukan'}
                    </p>
                    <p className="text-xs text-[#64748B] mt-1">
                      {menus.length === 0
                        ? 'Tambahkan menu pertama Anda agar kasir Android dapat mulai mencatat penjualan.'
                        : 'Coba ubah kata kunci pencarian atau pilih kategori lain.'}
                    </p>
                    {menus.length === 0 && (
                      <button
                        type="button"
                        onClick={openAddModal}
                        className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#00A2E8] hover:bg-[#008AC7] rounded-xl transition-colors"
                      >
                        <Plus className="w-4 h-4" />
                        Tambah Menu Pertama
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                filteredMenus.map((menu) => {
                  const hargaJual = Number(menu.harga_jual ?? 0);
                  const hpp = Number(menu.hpp ?? 0);
                  const margin = hargaJual - hpp;
                  const marginPct = hargaJual > 0 ? (margin / hargaJual) * 100 : 0;

                  return (
                    <tr key={menu.id} className="hover:bg-[#F4F8FB] transition-colors">
                      <td className="py-3.5 px-5 font-semibold text-[#0F172A] whitespace-nowrap">
                        {menu.nama}
                      </td>
                      <td className="py-3.5 px-4 text-[#475569] whitespace-nowrap">
                        {menu.kategori || '-'}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-[#0F172A] whitespace-nowrap">
                        {formatRupiah(hargaJual)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[#475569] whitespace-nowrap">
                        {formatRupiah(hpp)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            margin >= 0 ? 'text-emerald-700' : 'text-red-600'
                          }`}
                        >
                          {formatRupiah(margin)}
                        </span>
                        <span className="text-xs text-[#64748B] ml-1.5">
                          ({marginPct.toFixed(0)}%)
                        </span>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap text-xs">
                        {menu.is_produk_jadi ? (
                          <span className="text-[#0F172A] font-medium">
                            Produk Jadi ·{' '}
                            <span
                              className={`font-mono font-semibold ${
                                Number(menu.stok_langsung ?? 0) <= 5
                                  ? 'text-red-600'
                                  : 'text-[#0077AD]'
                              }`}
                            >
                              {formatNumber(menu.stok_langsung)} pcs
                            </span>
                          </span>
                        ) : (
                          <span className="text-[#64748B]">Racikan Resep</span>
                        )}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {menu.is_produk_jadi && (
                            <button
                              type="button"
                              onClick={() => openRestockModal(menu)}
                              title="Tambah stok kulakan secara atomik"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#00A2E8] hover:bg-[#008AC7] rounded-lg transition-colors"
                            >
                              <ArrowUpCircle className="w-3.5 h-3.5" />
                              Restock
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditModal(menu)}
                            title="Edit menu"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0077AD] bg-[#F4F8FB] hover:bg-[#E8F7FE] border border-[#CBD9E6] rounded-lg transition-colors"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(menu)}
                            title="Hapus menu"
                            aria-label={`Hapus ${menu.nama}`}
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

      {/* Add / Edit Menu Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="menu-modal-title"
        >
          <div className="w-full max-w-lg bg-white border border-[#DCE7F0] rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E6EEF5]">
              <h2 id="menu-modal-title" className="text-lg font-bold text-[#0F172A]">
                {form.id ? 'Edit Menu' : 'Tambah Menu Baru'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                disabled={saving}
                aria-label="Tutup form menu"
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F4F8FB] transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveMenu} className="overflow-y-auto">
              <div className="p-6 space-y-4">
                <div>
                  <label htmlFor="menu-nama" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Nama Menu
                  </label>
                  <input
                    id="menu-nama"
                    type="text"
                    required
                    value={form.nama}
                    onChange={(e) => setForm((f) => ({ ...f, nama: e.target.value }))}
                    placeholder="Contoh: Es Kopi Susu Gula Aren"
                    className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                  />
                </div>

                <div>
                  <label htmlFor="menu-kategori" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Kategori
                  </label>
                  <input
                    id="menu-kategori"
                    type="text"
                    list="menu-category-suggestions"
                    required
                    value={form.kategori}
                    onChange={(e) => setForm((f) => ({ ...f, kategori: e.target.value }))}
                    placeholder="Contoh: Kopi & Espresso"
                    className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                  />
                  <datalist id="menu-category-suggestions">
                    {suggestedCategories.map((cat) => (
                      <option key={cat} value={cat} />
                    ))}
                  </datalist>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="menu-harga" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                      Harga Jual (Rp)
                    </label>
                    <input
                      id="menu-harga"
                      type="number"
                      min="0"
                      step="100"
                      required
                      value={form.harga_jual}
                      onChange={(e) => setForm((f) => ({ ...f, harga_jual: e.target.value }))}
                      placeholder="22000"
                      className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                    />
                  </div>
                  <div>
                    <label htmlFor="menu-hpp" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                      Modal / HPP (Rp)
                    </label>
                    <input
                      id="menu-hpp"
                      type="number"
                      min="0"
                      step="100"
                      required
                      value={form.hpp}
                      onChange={(e) => setForm((f) => ({ ...f, hpp: e.target.value }))}
                      placeholder="9500"
                      className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                    />
                  </div>
                </div>

                {/* Live Profit Margin Preview */}
                <div className="flex items-center justify-between px-4 py-3 rounded-xl bg-[#F4F8FB] border border-[#E6EEF5] text-sm">
                  <span className="text-[#475569] font-medium">Estimasi Margin Keuntungan</span>
                  <span
                    className={`font-mono tabular-nums font-bold ${
                      liveMargin >= 0 ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {formatRupiah(liveMargin)} ({liveMarginPct.toFixed(1)}%)
                  </span>
                </div>

                {/* Toggle Produk Jadi / Tanpa Racikan */}
                <div className="pt-2 border-t border-[#E6EEF5]">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <span className="text-sm font-semibold text-[#0F172A] block">
                        Produk Jadi / Tanpa Racikan
                      </span>
                      <span className="text-xs text-[#64748B]">
                        Aktifkan jika stok dihitung langsung per unit (misal pastry, air mineral).
                      </span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.is_produk_jadi}
                      onClick={() =>
                        setForm((f) => ({ ...f, is_produk_jadi: !f.is_produk_jadi }))
                      }
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00A2E8] ${
                        form.is_produk_jadi ? 'bg-[#00A2E8]' : 'bg-[#CBD5E1]'
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                          form.is_produk_jadi ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  {form.is_produk_jadi && (
                    <div className="mt-4">
                      <label
                        htmlFor="menu-stok"
                        className="block text-sm font-medium text-[#0F172A] mb-1.5"
                      >
                        Stok Langsung (Pcs)
                      </label>
                      <input
                        id="menu-stok"
                        type="number"
                        step="any"
                        required
                        value={form.stok_langsung}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, stok_langsung: e.target.value }))
                        }
                        placeholder="0"
                        className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="px-6 py-4 bg-[#F4F8FB] border-t border-[#E6EEF5] flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#CBD9E6] rounded-xl hover:bg-[#F4F8FB] transition-colors"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-[#00A2E8] hover:bg-[#008AC7] rounded-xl transition-colors disabled:opacity-60"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  {form.id ? 'Simpan Perubahan' : 'Simpan Menu'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Restock Produk Jadi Modal */}
      {restockTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="restock-menu-modal-title"
        >
          <div className="w-full max-w-md bg-white border border-[#DCE7F0] rounded-2xl shadow-xl overflow-hidden">
            <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-[#E6EEF5]">
              <div>
                <h2 id="restock-menu-modal-title" className="text-lg font-bold text-[#0F172A]">
                  Restock Produk Jadi
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">{restockTarget.nama}</p>
              </div>
              <button
                type="button"
                onClick={() => setRestockTarget(null)}
                disabled={savingRestock}
                aria-label="Tutup form restock produk jadi"
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F4F8FB] transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveRestockMenu}>
              <div className="p-6 space-y-4">
                <div className="p-3.5 rounded-xl bg-[#F4F8FB] border border-[#E6EEF5] flex items-center justify-between text-xs">
                  <span className="text-[#64748B]">Stok Terakhir di Server</span>
                  <span className="font-mono font-semibold text-[#0F172A] text-sm">
                    {formatNumber(restockTarget.stok_langsung)} pcs
                  </span>
                </div>

                <div>
                  <label htmlFor="restock-menu-qty" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Tambah Stok Kulakan (Pcs)
                  </label>
                  <input
                    id="restock-menu-qty"
                    type="number"
                    min="1"
                    step="any"
                    required
                    value={tambahStokMenu}
                    onChange={(e) => setTambahStokMenu(e.target.value)}
                    placeholder="Contoh: 24"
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
                    Catat juga sebagai <span className="font-semibold text-[#0F172A]">Pengeluaran Kas Kulakan</span> (otomatis menyertakan <code className="font-mono">cloud_id</code>).
                  </span>
                </label>

                {catatKasKulakan && (
                  <div>
                    <label htmlFor="restock-menu-cost" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                      Harga Beli per Pcs (Rp)
                    </label>
                    <input
                      id="restock-menu-cost"
                      type="number"
                      min="0"
                      step="1"
                      required
                      value={hargaKulakanPerPcs}
                      onChange={(e) => setHargaKulakanPerPcs(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                    />
                  </div>
                )}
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

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Hapus Menu?"
        description={`Menu "${deleteTarget?.nama ?? ''}" akan dihapus permanen dari daftar menu dan kasir Android.`}
        confirmLabel="Ya, Hapus Menu"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
