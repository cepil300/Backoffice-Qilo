import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowUpCircle,
  Coffee,
  Edit3,
  FolderKanban,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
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
  sesuaikanStokMenu,
  updateRecordExact,
  type AddOn,
  type BahanBaku,
  type Kategori,
  type MenuAddOnCrossRef,
  type MenuItem,
  type ResepAddOn,
  type ResepMenu,
} from '../lib/supabase';
import { formatNumber, formatRupiah } from '../utils/format';
import { ConfirmModal } from './ConfirmModal';

interface MenuPageProps {
  userId: string;
  menus: MenuItem[];
  kategoriList?: Kategori[];
  bahanBaku?: BahanBaku[];
  resepMenu?: ResepMenu[];
  addOns?: AddOn[];
  resepAddOn?: ResepAddOn[];
  menuAddOns?: MenuAddOnCrossRef[];
  loading: boolean;
  syncing?: boolean;
  onRefresh: () => Promise<void>;
  onManualRefresh?: () => Promise<void>;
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
  local_id: number | null;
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
  local_id: null,
  nama: '',
  kategori: 'Kopi & Espresso',
  harga_jual: '',
  hpp: '',
  is_produk_jadi: false,
  stok_langsung: '0',
};

interface RecipeDraftRow {
  bahanId: string;
  jumlah: string;
}

export function MenuPage({
  userId,
  menus,
  kategoriList = [],
  bahanBaku = [],
  resepMenu = [],
  addOns = [],
  resepAddOn = [],
  menuAddOns = [],
  loading,
  syncing = false,
  onRefresh,
  onManualRefresh,
  onNotify,
}: MenuPageProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<MenuFormState>(EMPTY_FORM);
  const [recipeRows, setRecipeRows] = useState<RecipeDraftRow[]>([]);
  const [selectedAddonIds, setSelectedAddonIds] = useState<string[]>([]);
  const [quickAddonOpen, setQuickAddonOpen] = useState(false);
  const [quickAddonNama, setQuickAddonNama] = useState('');
  const [quickAddonHarga, setQuickAddonHarga] = useState('');
  const [savingQuickAddon, setSavingQuickAddon] = useState(false);
  const [saving, setSaving] = useState(false);

  // Category CRUD Modal
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [editingKategori, setEditingKategori] = useState<Kategori | null>(null);
  const [kategoriNama, setKategoriNama] = useState('');
  const [kategoriUrutan, setKategoriUrutan] = useState('1');
  const [savingKategori, setSavingKategori] = useState(false);
  const [deleteKategoriTarget, setDeleteKategoriTarget] = useState<Kategori | null>(null);
  const [deletingKategori, setDeletingKategori] = useState(false);

  // Add-on CRUD Modal
  const [addonModalOpen, setAddonModalOpen] = useState(false);
  const [editingAddon, setEditingAddon] = useState<AddOn | null>(null);
  const [addonNama, setAddonNama] = useState('');
  const [addonHarga, setAddonHarga] = useState('');
  const [addonRecipes, setAddonRecipes] = useState<RecipeDraftRow[]>([]);
  const [savingAddon, setSavingAddon] = useState(false);
  const [deleteAddonTarget, setDeleteAddonTarget] = useState<AddOn | null>(null);
  const [deletingAddon, setDeletingAddon] = useState(false);

  // Restock Produk Jadi modal
  const [restockTarget, setRestockTarget] = useState<MenuItem | null>(null);
  const [tambahStokMenu, setTambahStokMenu] = useState('');
  const [catatKasKulakan, setCatatKasKulakan] = useState(false);
  const [hargaKulakanPerPcs, setHargaKulakanPerPcs] = useState('');
  const [savingRestock, setSavingRestock] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<MenuItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const categories = useMemo(() => {
    const ordered: string[] = [];
    const seen = new Set<string>();
    kategoriList.forEach((k) => {
      const name = (k.nama || '').trim();
      if (name && !seen.has(name)) {
        seen.add(name);
        ordered.push(name);
      }
    });
    const extra: string[] = [];
    menus.forEach((m) => {
      const name = (m.kategori || '').trim();
      if (name && !seen.has(name)) {
        seen.add(name);
        extra.push(name);
      }
    });
    return [...ordered, ...extra.sort()];
  }, [kategoriList, menus]);

  const suggestedCategories = useMemo(() => {
    const set = new Set<string>([...categories, ...DEFAULT_CATEGORIES]);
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
    setForm({
      ...EMPTY_FORM,
      kategori: categories[0] || DEFAULT_CATEGORIES[0],
    });
    setRecipeRows([]);
    setSelectedAddonIds([]);
    setQuickAddonOpen(false);
    setQuickAddonNama('');
    setQuickAddonHarga('');
    setModalOpen(true);
  };

  const openEditModal = (menu: MenuItem) => {
    setForm({
      id: menu.id,
      cloud_id: menu.cloud_id ?? null,
      local_id: menu.local_id ?? null,
      nama: menu.nama || '',
      kategori: menu.kategori || '',
      harga_jual: String(menu.harga_jual ?? 0),
      hpp: String(menu.hpp ?? 0),
      is_produk_jadi: Boolean(menu.is_produk_jadi),
      stok_langsung: String(menu.stok_langsung ?? 0),
    });

    const existingRecipes = resepMenu.filter(
      (r) =>
        r.menu_id === menu.id ||
        (menu.local_id && r.menu_local_id === menu.local_id)
    );
    setRecipeRows(
      existingRecipes
        .map((r) => {
          const b = bahanBaku.find(
            (item) =>
              item.id === r.bahan_id ||
              item.id === r.bahan_baku_id ||
              (r.bahan_local_id && item.local_id === r.bahan_local_id) ||
              (r.bahan_baku_local_id && item.local_id === r.bahan_baku_local_id)
          );
          if (!b) return null;
          return {
            bahanId: b.id,
            jumlah: String(r.jumlah ?? r.jumlah_pakai ?? r.takaran ?? 0),
          };
        })
        .filter((r): r is RecipeDraftRow => Boolean(r))
    );

    const linkedRefs = menuAddOns.filter(
      (ref) =>
        ref.menu_id === menu.id ||
        (Boolean(menu.cloud_id) && ref.menu_id === menu.cloud_id) ||
        (menu.local_id !== null &&
          menu.local_id !== undefined &&
          ref.menu_local_id === menu.local_id)
    );
    const linkedAddonIds = linkedRefs
      .map((ref) => {
        const matchedAo = addOns.find(
          (ao) =>
            (ref.add_on_id && (ao.id === ref.add_on_id || ao.cloud_id === ref.add_on_id)) ||
            (ref.add_on_local_id !== null &&
              ref.add_on_local_id !== undefined &&
              ao.local_id === ref.add_on_local_id)
        );
        return matchedAo?.id ?? null;
      })
      .filter((id): id is string => Boolean(id));
    setSelectedAddonIds(Array.from(new Set(linkedAddonIds)));
    setQuickAddonOpen(false);
    setQuickAddonNama('');
    setQuickAddonHarga('');
    setModalOpen(true);
  };

  const handleToggleMenuAddon = (addonId: string) => {
    setSelectedAddonIds((prev) =>
      prev.includes(addonId) ? prev.filter((id) => id !== addonId) : [...prev, addonId]
    );
  };

  const handleQuickCreateAddon = async () => {
    const nama = quickAddonNama.trim();
    const hargaTambahan = Math.max(0, Math.round(Number(quickAddonHarga) || 0));
    if (!nama) {
      onNotify('error', 'Nama add-on tidak boleh kosong.');
      return;
    }

    setSavingQuickAddon(true);
    try {
      const nowIso = new Date().toISOString();
      const aoCloudId = generateCloudId();
      const localId = generateLocalId();

      await adaptiveMutate('insert', 'add_ons', {
        id: aoCloudId,
        cloud_id: aoCloudId,
        local_id: localId,
        user_id: userId,
        nama,
        harga_tambahan: hargaTambahan,
        aktif: true,
        updated_at: nowIso,
      });

      await onRefresh();
      setSelectedAddonIds((prev) => (prev.includes(aoCloudId) ? prev : [...prev, aoCloudId]));
      setQuickAddonNama('');
      setQuickAddonHarga('');
      setQuickAddonOpen(false);
      onNotify('success', `Add-on "${nama}" ditambahkan dan dipilih untuk menu ini.`);
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal menambahkan add-on baru.'));
    } finally {
      setSavingQuickAddon(false);
    }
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
      const cloudId = form.cloud_id || existingMenu?.cloud_id || form.id || generateCloudId();
      const localId = form.local_id ?? existingMenu?.local_id ?? generateLocalId();
      let targetId = form.id ?? cloudId;
      let resolvedCloudId = cloudId;
      let resolvedLocalId = localId;

      const matchedKategori = kategoriList.find(
        (k) => k.nama.trim().toLowerCase() === kategori.toLowerCase()
      );
      const nowIso = new Date().toISOString();
      const uniqueAddonIds = Array.from(new Set(selectedAddonIds));
      const hasAddOn = uniqueAddonIds.length > 0;

      if (form.id) {
        const stockChangedOnProdukJadi =
          Boolean(existingMenu) &&
          form.is_produk_jadi &&
          Boolean(existingMenu?.is_produk_jadi) &&
          stokLangsung !== Number(existingMenu?.stok_langsung ?? 0);

        const updatePayload: Record<string, unknown> = {
          cloud_id: cloudId,
          local_id: localId,
          nama,
          kategori,
          kategori_id: matchedKategori?.id ?? null,
          kategori_local_id: matchedKategori?.local_id ?? null,
          harga_jual: hargaJual,
          hpp,
          pakai_resep: !form.is_produk_jadi,
          has_add_on: hasAddOn,
          is_produk_jadi: form.is_produk_jadi,
          updated_at: nowIso,
        };

        if (!stockChangedOnProdukJadi) {
          updatePayload.stok_langsung = stokLangsung;
        }

        const updatedRow = await updateRecordExact(
          'menus',
          {
            id: form.id,
            cloud_id: existingMenu?.cloud_id ?? form.cloud_id,
            local_id: existingMenu?.local_id ?? form.local_id,
          },
          userId,
          updatePayload
        );

        targetId = String(updatedRow.id || form.id);
        resolvedCloudId = String(updatedRow.cloud_id || cloudId);
        if (updatedRow.local_id !== undefined && updatedRow.local_id !== null) {
          resolvedLocalId = Number(updatedRow.local_id);
        }

        if (stockChangedOnProdukJadi && existingMenu) {
          const delta = stokLangsung - Number(existingMenu.stok_langsung ?? 0);
          await sesuaikanStokMenu({
            userId,
            menuId: targetId,
            delta,
            cloudId: generateCloudId(),
            keterangan: `Penyesuaian stok menu "${nama}" dari Web Backoffice`,
          });
        }
      } else {
        const insertedRows = await adaptiveMutate(
          'insert',
          'menus',
          {
            id: targetId,
            cloud_id: cloudId,
            local_id: localId,
            user_id: userId,
            nama,
            kategori,
            kategori_id: matchedKategori?.id ?? null,
            kategori_local_id: matchedKategori?.local_id ?? null,
            harga_jual: hargaJual,
            hpp,
            pakai_resep: !form.is_produk_jadi,
            has_add_on: hasAddOn,
            is_produk_jadi: form.is_produk_jadi,
            stok_langsung: stokLangsung,
            updated_at: nowIso,
          },
          { returning: true }
        );
        if (insertedRows[0]?.id) {
          targetId = String(insertedRows[0].id);
        }
        if (insertedRows[0]?.cloud_id) {
          resolvedCloudId = String(insertedRows[0].cloud_id);
        }
        if (insertedRows[0]?.local_id !== undefined && insertedRows[0]?.local_id !== null) {
          resolvedLocalId = Number(insertedRows[0].local_id);
        }
      }

      // Clean up old resep_menu rows (both on update and if switched to Produk Jadi)
      const oldRecipes = resepMenu.filter(
        (r) =>
          r.menu_id === targetId ||
          r.menu_id === resolvedCloudId ||
          (resolvedLocalId && r.menu_local_id === resolvedLocalId)
      );
      for (const oldR of oldRecipes) {
        await deleteRecord('resep_menu', oldR, userId);
      }
      await deleteByForeignKeys('resep_menu', userId, [
        { column: 'menu_id', value: targetId },
        ...(resolvedCloudId !== targetId
          ? [{ column: 'menu_id', value: resolvedCloudId }]
          : []),
        { column: 'menu_local_id', value: resolvedLocalId },
      ]);

      // Insert new resep_menu rows when menu is Racikan Resep
      if (!form.is_produk_jadi) {
        for (const row of recipeRows) {
          const qty = Number(row.jumlah);
          if (!row.bahanId || !Number.isFinite(qty) || qty <= 0) continue;
          const bahan = bahanBaku.find((b) => b.id === row.bahanId);
          if (!bahan) continue;

          const recipeCloudId = generateCloudId();
          await adaptiveMutate('insert', 'resep_menu', {
            id: recipeCloudId,
            cloud_id: recipeCloudId,
            local_id: generateLocalId(),
            user_id: userId,
            menu_id: targetId,
            menu_local_id: resolvedLocalId,
            bahan_id: bahan.id,
            bahan_baku_id: bahan.id,
            bahan_local_id: bahan.local_id ?? null,
            jumlah_pakai: qty,
            updated_at: nowIso,
          });
        }
      }

      // Clean up old menu_add_on_cross_ref rows and insert selected Add-Ons
      const oldCrossRefs = menuAddOns.filter(
        (ref) =>
          ref.menu_id === targetId ||
          ref.menu_id === resolvedCloudId ||
          (resolvedLocalId && ref.menu_local_id === resolvedLocalId)
      );
      for (const oldRef of oldCrossRefs) {
        await deleteRecord('menu_add_on_cross_ref', oldRef, userId);
      }
      await deleteByForeignKeys('menu_add_on_cross_ref', userId, [
        { column: 'menu_id', value: targetId },
        ...(resolvedCloudId !== targetId
          ? [{ column: 'menu_id', value: resolvedCloudId }]
          : []),
        { column: 'menu_local_id', value: resolvedLocalId },
      ]);

      for (const addonId of uniqueAddonIds) {
        const addon = addOns.find((a) => a.id === addonId);
        if (!addon) continue;

        let addonLocalId = addon.local_id ?? null;
        if (addonLocalId === null) {
          addonLocalId = generateLocalId();
          await updateRecordExact('add_ons', addon, userId, {
            local_id: addonLocalId,
            updated_at: nowIso,
          });
        }

        const refCloudId = generateCloudId();
        await adaptiveMutate('insert', 'menu_add_on_cross_ref', {
          id: refCloudId,
          cloud_id: refCloudId,
          local_id: generateLocalId(),
          user_id: userId,
          menu_id: targetId,
          menu_local_id: resolvedLocalId,
          add_on_id: addon.id,
          add_on_local_id: addonLocalId,
          updated_at: nowIso,
        });
      }

      await onRefresh();
      setModalOpen(false);
      onNotify(
        'success',
        form.id ? `Menu "${nama}" berhasil diperbarui.` : `Menu "${nama}" berhasil ditambahkan.`
      );
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal menyimpan data menu.'));
    } finally {
      setSaving(false);
    }
  };

  // Category CRUD Handlers
  const openCategoryModal = () => {
    setEditingKategori(null);
    setKategoriNama('');
    setKategoriUrutan(String(kategoriList.length + 1));
    setCategoryModalOpen(true);
  };

  const handleSaveCategory = async (e: FormEvent) => {
    e.preventDefault();
    const nama = kategoriNama.trim();
    const urutan = Math.max(0, Math.round(Number(kategoriUrutan) || 0));
    if (!nama) {
      onNotify('error', 'Nama kategori tidak boleh kosong.');
      return;
    }

    setSavingKategori(true);
    try {
      const nowIso = new Date().toISOString();
      if (editingKategori) {
        const oldName = editingKategori.nama;
        const katLocalId = editingKategori.local_id ?? generateLocalId();
        await adaptiveMutate(
          'update',
          'kategori',
          {
            cloud_id: editingKategori.cloud_id ?? editingKategori.id,
            local_id: katLocalId,
            nama,
            urutan,
            updated_at: nowIso,
          },
          { eq: { id: editingKategori.id, user_id: userId } }
        );

        if (oldName && oldName !== nama) {
          const affected = menus.filter(
            (m) =>
              m.kategori_id === editingKategori.id ||
              (m.kategori || '').trim() === oldName.trim()
          );
          for (const m of affected) {
            await adaptiveMutate(
              'update',
              'menus',
              {
                kategori: nama,
                kategori_id: editingKategori.id,
                kategori_local_id: katLocalId,
                updated_at: nowIso,
              },
              { eq: { id: m.id, user_id: userId } }
            );
          }
        }
      } else {
        const catCloudId = generateCloudId();
        await adaptiveMutate('insert', 'kategori', {
          id: catCloudId,
          cloud_id: catCloudId,
          local_id: generateLocalId(),
          user_id: userId,
          nama,
          urutan,
          updated_at: nowIso,
        });
      }

      await onRefresh();
      onNotify(
        'success',
        editingKategori
          ? `Kategori "${nama}" berhasil diperbarui.`
          : `Kategori "${nama}" berhasil ditambahkan.`
      );
      setEditingKategori(null);
      setKategoriNama('');
      setKategoriUrutan(String(kategoriList.length + 2));
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal menyimpan kategori menu.'));
    } finally {
      setSavingKategori(false);
    }
  };

  const handleConfirmDeleteCategory = async () => {
    if (!deleteKategoriTarget) return;
    setDeletingKategori(true);
    try {
      const nowIso = new Date().toISOString();
      const linkedMenus = menus.filter(
        (m) =>
          m.kategori_id === deleteKategoriTarget.id ||
          (deleteKategoriTarget.local_id &&
            m.kategori_local_id === deleteKategoriTarget.local_id)
      );
      for (const m of linkedMenus) {
        await adaptiveMutate(
          'update',
          'menus',
          { kategori_id: null, kategori_local_id: null, updated_at: nowIso },
          { eq: { id: m.id, user_id: userId } }
        );
      }

      await deleteRecord('kategori', deleteKategoriTarget, userId);

      await onRefresh();
      onNotify('success', `Kategori "${deleteKategoriTarget.nama}" berhasil dihapus.`);
      if (selectedCategory === deleteKategoriTarget.nama) {
        setSelectedCategory('ALL');
      }
      setDeleteKategoriTarget(null);
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal menghapus kategori.'));
    } finally {
      setDeletingKategori(false);
    }
  };

  // Add-on CRUD Handlers
  const openAddonManager = () => {
    setEditingAddon(null);
    setAddonNama('');
    setAddonHarga('');
    setAddonRecipes([]);
    setAddonModalOpen(true);
  };

  const startEditAddon = (ao: AddOn) => {
    setEditingAddon(ao);
    setAddonNama(ao.nama || '');
    setAddonHarga(String(ao.harga_tambahan ?? ao.harga ?? 0));
    const related = resepAddOn.filter(
      (ra) => ra.add_on_id === ao.id || (ao.local_id && ra.add_on_local_id === ao.local_id)
    );
    setAddonRecipes(
      related
        .map((ra) => {
          const b = bahanBaku.find(
            (item) =>
              item.id === ra.bahan_id ||
              item.id === ra.bahan_baku_id ||
              (ra.bahan_local_id && item.local_id === ra.bahan_local_id) ||
              (ra.bahan_baku_local_id && item.local_id === ra.bahan_baku_local_id)
          );
          if (!b) return null;
          return {
            bahanId: b.id,
            jumlah: String(ra.jumlah_pakai ?? ra.jumlah ?? ra.takaran ?? 0),
          };
        })
        .filter((r): r is RecipeDraftRow => Boolean(r))
    );
  };

  const handleSaveAddon = async (e: FormEvent) => {
    e.preventDefault();
    const nama = addonNama.trim();
    const hargaTambahan = Math.max(0, Math.round(Number(addonHarga) || 0));
    if (!nama) {
      onNotify('error', 'Nama add-on tidak boleh kosong.');
      return;
    }

    setSavingAddon(true);
    try {
      const nowIso = new Date().toISOString();
      const aoCloudId = editingAddon?.cloud_id || editingAddon?.id || generateCloudId();
      let targetId = editingAddon?.id ?? aoCloudId;
      let localId = editingAddon?.local_id ?? generateLocalId();

      if (editingAddon) {
        const updatedAddon = await updateRecordExact('add_ons', editingAddon, userId, {
          cloud_id: aoCloudId,
          local_id: localId,
          nama,
          harga_tambahan: hargaTambahan,
          updated_at: nowIso,
        });
        targetId = String(updatedAddon.id || targetId);
        if (updatedAddon.local_id !== undefined && updatedAddon.local_id !== null) {
          localId = Number(updatedAddon.local_id);
        }
      } else {
        await adaptiveMutate('insert', 'add_ons', {
          id: targetId,
          cloud_id: aoCloudId,
          local_id: localId,
          user_id: userId,
          nama,
          harga_tambahan: hargaTambahan,
          updated_at: nowIso,
        });
      }

      const oldAoRecipes = resepAddOn.filter(
        (ra) => ra.add_on_id === targetId || (localId && ra.add_on_local_id === localId)
      );
      for (const oldR of oldAoRecipes) {
        await deleteRecord('resep_add_on', oldR, userId);
      }
      await deleteByForeignKeys('resep_add_on', userId, [
        { column: 'add_on_id', value: targetId },
        { column: 'add_on_local_id', value: localId },
      ]);

      for (const row of addonRecipes) {
        const qty = Number(row.jumlah);
        if (!row.bahanId || !Number.isFinite(qty) || qty <= 0) continue;
        const bahan = bahanBaku.find((b) => b.id === row.bahanId);
        if (!bahan) continue;

        const rCloudId = generateCloudId();
        await adaptiveMutate('insert', 'resep_add_on', {
          id: rCloudId,
          cloud_id: rCloudId,
          local_id: generateLocalId(),
          user_id: userId,
          add_on_id: targetId,
          add_on_local_id: localId,
          bahan_id: bahan.id,
          bahan_baku_id: bahan.id,
          bahan_local_id: bahan.local_id ?? null,
          jumlah_pakai: qty,
          updated_at: nowIso,
        });
      }

      await onRefresh();
      onNotify(
        'success',
        editingAddon ? `Add-on "${nama}" diperbarui.` : `Add-on "${nama}" ditambahkan.`
      );
      setEditingAddon(null);
      setAddonNama('');
      setAddonHarga('');
      setAddonRecipes([]);
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal menyimpan add-on.'));
    } finally {
      setSavingAddon(false);
    }
  };

  const handleConfirmDeleteAddon = async () => {
    if (!deleteAddonTarget) return;
    setDeletingAddon(true);
    try {
      await deleteByForeignKeys('resep_add_on', userId, [
        { column: 'add_on_id', value: deleteAddonTarget.id },
        { column: 'add_on_local_id', value: deleteAddonTarget.local_id },
      ]);
      await deleteByForeignKeys('menu_add_on_cross_ref', userId, [
        { column: 'add_on_id', value: deleteAddonTarget.id },
        { column: 'add_on_local_id', value: deleteAddonTarget.local_id },
      ]);
      await deleteRecord('add_ons', deleteAddonTarget, userId);

      await onRefresh();
      onNotify('success', `Add-on "${deleteAddonTarget.nama}" berhasil dihapus.`);
      setDeleteAddonTarget(null);
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal menghapus add-on.'));
    } finally {
      setDeletingAddon(false);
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
              kategori: 'BAHAN',
              keterangan: `Kulakan ${restockTarget.nama} (+${formatNumber(qty)} pcs)`,
              jumlah: totalExpense,
              oleh: 'Owner (Backoffice)',
              waktu: Date.now(),
              cloudId: generateCloudId(),
            });
          } catch (kasErr: unknown) {
            const kasMsg = getErrorMessage(kasErr, 'Gagal mencatat pengeluaran kas kulakan.');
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
      onNotify('error', getErrorMessage(err, 'Gagal menambah stok produk jadi.'));
    } finally {
      setSavingRestock(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteByForeignKeys('resep_menu', userId, [
        { column: 'menu_id', value: deleteTarget.id },
        { column: 'menu_local_id', value: deleteTarget.local_id },
      ]);
      await deleteByForeignKeys('menu_add_on_cross_ref', userId, [
        { column: 'menu_id', value: deleteTarget.id },
        { column: 'menu_local_id', value: deleteTarget.local_id },
      ]);
      await deleteRecord('menus', deleteTarget, userId);

      await onRefresh();
      onNotify('success', `Menu "${deleteTarget.nama}" berhasil dihapus.`);
      setDeleteTarget(null);
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal menghapus menu.'));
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
            Manajemen Menu &amp; Kategori
          </h1>
          <p className="text-sm text-[#475569] mt-1">
            Kelola daftar menu, kategori, resep racikan, add-on, dan stok produk jadi yang tersinkron ke kasir Android.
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
            onClick={openCategoryModal}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 bg-white hover:bg-[#E8F7FE] text-[#0077AD] border border-[#CBD9E6] text-xs sm:text-sm font-semibold rounded-xl transition-colors whitespace-nowrap"
          >
            <FolderKanban className="w-4 h-4 text-[#00A2E8]" />
            Kelola Kategori ({kategoriList.length})
          </button>

          <button
            type="button"
            onClick={openAddonManager}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 bg-white hover:bg-[#E8F7FE] text-[#0077AD] border border-[#CBD9E6] text-xs sm:text-sm font-semibold rounded-xl transition-colors whitespace-nowrap"
          >
            <Sparkles className="w-4 h-4 text-[#00A2E8]" />
            Kelola Add-On ({addOns.length})
          </button>

          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#00A2E8] hover:bg-[#008AC7] text-white text-xs sm:text-sm font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Tambah Menu Baru
          </button>
        </div>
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
                  const recipeCount = resepMenu.filter(
                    (r) =>
                      r.menu_id === menu.id ||
                      (menu.local_id && r.menu_local_id === menu.local_id)
                  ).length;
                  const addonCount = menuAddOns.filter(
                    (ref) =>
                      ref.menu_id === menu.id ||
                      (Boolean(menu.cloud_id) && ref.menu_id === menu.cloud_id) ||
                      (menu.local_id !== null &&
                        menu.local_id !== undefined &&
                        ref.menu_local_id === menu.local_id)
                  ).length;

                  return (
                    <tr key={menu.id} className="hover:bg-[#F4F8FB] transition-colors">
                      <td className="py-3.5 px-5 font-semibold text-[#0F172A] whitespace-nowrap">
                        <span>{menu.nama}</span>
                        {addonCount > 0 && (
                          <span className="ml-2 px-1.5 py-0.5 text-[11px] font-medium bg-[#E8F7FE] text-[#0077AD] border border-[#CBEAF9] rounded">
                            +{addonCount} add-on
                          </span>
                        )}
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
                          <span className="text-[#64748B]">
                            Racikan Resep{recipeCount > 0 ? ` (${recipeCount} bahan)` : ''}
                          </span>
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

                  {form.is_produk_jadi ? (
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
                  ) : (
                    <div className="mt-4 p-3.5 rounded-xl bg-[#F4F8FB] border border-[#E6EEF5] space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
                          <Layers className="w-3.5 h-3.5 text-[#00A2E8]" />
                          <span>Resep Bahan Baku ({recipeRows.length})</span>
                        </div>
                        {bahanBaku.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setRecipeRows((prev) => [
                                ...prev,
                                { bahanId: bahanBaku[0].id, jumlah: '10' },
                              ])
                            }
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#0077AD] hover:underline"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Tambah Bahan
                          </button>
                        )}
                      </div>

                      {recipeRows.length === 0 ? (
                        <p className="text-xs text-[#64748B]">
                          Belum ada komposisi bahan baku.{' '}
                          {bahanBaku.length === 0 && 'Tambahkan bahan baku terlebih dahulu di tab Stok.'}
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {recipeRows.map((row, idx) => {
                            const selectedB = bahanBaku.find((b) => b.id === row.bahanId);
                            return (
                              <div key={idx} className="flex items-center gap-2">
                                <select
                                  value={row.bahanId}
                                  onChange={(e) =>
                                    setRecipeRows((prev) =>
                                      prev.map((r, i) =>
                                        i === idx ? { ...r, bahanId: e.target.value } : r
                                      )
                                    )
                                  }
                                  className="flex-1 px-2.5 py-1.5 bg-white border border-[#CBD9E6] rounded-lg text-xs text-[#0F172A]"
                                >
                                  {bahanBaku.map((b) => (
                                    <option key={b.id} value={b.id}>
                                      {b.nama} ({b.satuan})
                                    </option>
                                  ))}
                                </select>
                                <input
                                  type="number"
                                  min="0.01"
                                  step="any"
                                  value={row.jumlah}
                                  onChange={(e) =>
                                    setRecipeRows((prev) =>
                                      prev.map((r, i) =>
                                        i === idx ? { ...r, jumlah: e.target.value } : r
                                      )
                                    )
                                  }
                                  placeholder="Takaran"
                                  className="w-20 px-2.5 py-1.5 bg-white border border-[#CBD9E6] rounded-lg text-xs font-mono"
                                />
                                <span className="text-[11px] text-[#64748B] w-10 truncate">
                                  {selectedB?.satuan || ''}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRecipeRows((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  aria-label="Hapus baris resep"
                                  className="p-1 text-[#64748B] hover:text-red-600"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Add-On / Topping Selection */}
                <div className="pt-3 border-t border-[#E6EEF5] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-[#00A2E8]" />
                      <span className="text-sm font-semibold text-[#0F172A]">
                        Add-On / Topping ({selectedAddonIds.length} dipilih)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setQuickAddonOpen((v) => !v)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#0077AD] hover:underline"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {quickAddonOpen ? 'Tutup Form' : 'Buat Add-On Baru'}
                    </button>
                  </div>

                  {quickAddonOpen && (
                    <div className="p-3 rounded-xl bg-[#E8F7FE]/60 border border-[#CBEAF9] space-y-2.5">
                      <span className="text-xs font-semibold text-[#0077AD] block">
                        Tambah Add-On Baru Langsung
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={quickAddonNama}
                          onChange={(e) => setQuickAddonNama(e.target.value)}
                          placeholder="Nama add-on (misal: Oat Milk)"
                          className="sm:col-span-2 px-3 py-1.5 bg-white border border-[#CBD9E6] rounded-lg text-xs text-[#0F172A]"
                        />
                        <input
                          type="number"
                          min="0"
                          step="100"
                          value={quickAddonHarga}
                          onChange={(e) => setQuickAddonHarga(e.target.value)}
                          placeholder="Harga (Rp)"
                          className="px-3 py-1.5 bg-white border border-[#CBD9E6] rounded-lg text-xs font-mono text-[#0F172A]"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={handleQuickCreateAddon}
                          disabled={savingQuickAddon}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#00A2E8] hover:bg-[#008AC7] rounded-lg disabled:opacity-60"
                        >
                          {savingQuickAddon && <Loader2 className="w-3 h-3 animate-spin" />}
                          Simpan &amp; Pasang ke Menu
                        </button>
                      </div>
                    </div>
                  )}

                  {addOns.length === 0 ? (
                    <p className="text-xs text-[#64748B] bg-[#F4F8FB] border border-[#E6EEF5] rounded-xl p-3">
                      Belum ada add-on tersedia. Klik &ldquo;Buat Add-On Baru&rdquo; di atas untuk menambahkan topping atau varian.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto pr-0.5">
                      {addOns.map((ao) => {
                        const checked = selectedAddonIds.includes(ao.id);
                        const harga = Number(ao.harga_tambahan ?? ao.harga ?? 0);
                        return (
                          <label
                            key={ao.id}
                            className={`flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl border text-xs cursor-pointer transition-colors ${
                              checked
                                ? 'bg-[#E8F7FE] border-[#00A2E8] text-[#0F172A]'
                                : 'bg-[#F4F8FB] border-[#E6EEF5] text-[#475569] hover:bg-white'
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => handleToggleMenuAddon(ao.id)}
                                className="rounded border-[#CBD9E6] text-[#00A2E8] focus:ring-[#00A2E8]"
                              />
                              <span className="font-medium text-[#0F172A] truncate">{ao.nama}</span>
                            </span>
                            <span className="font-mono text-[11px] font-semibold text-[#0077AD] shrink-0">
                              +{formatRupiah(harga)}
                            </span>
                          </label>
                        );
                      })}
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

      {/* Kelola Kategori Menu Modal */}
      {categoryModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="category-modal-title"
        >
          <div className="w-full max-w-lg bg-white border border-[#DCE7F0] rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E6EEF5]">
              <div>
                <h2 id="category-modal-title" className="text-lg font-bold text-[#0F172A]">
                  Kelola Kategori Menu
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Tambah, ubah urutan, atau hapus kategori kasir dengan <code className="font-mono">local_id</code> otomatis.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCategoryModalOpen(false)}
                aria-label="Tutup kelola kategori"
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F4F8FB]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              <form onSubmit={handleSaveCategory} className="p-4 rounded-xl bg-[#F4F8FB] border border-[#DCE7F0] space-y-3">
                <span className="text-xs font-bold text-[#0F172A] block">
                  {editingKategori ? `Edit Kategori: ${editingKategori.nama}` : 'Tambah Kategori Baru'}
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    required
                    value={kategoriNama}
                    onChange={(e) => setKategoriNama(e.target.value)}
                    placeholder="Nama kategori..."
                    className="sm:col-span-2 px-3 py-2 bg-white border border-[#CBD9E6] rounded-lg text-sm text-[#0F172A]"
                  />
                  <input
                    type="number"
                    min="0"
                    value={kategoriUrutan}
                    onChange={(e) => setKategoriUrutan(e.target.value)}
                    placeholder="Urutan"
                    aria-label="Urutan kategori"
                    className="px-3 py-2 bg-white border border-[#CBD9E6] rounded-lg text-sm font-mono text-[#0F172A]"
                  />
                </div>
                <div className="flex items-center justify-end gap-2">
                  {editingKategori && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingKategori(null);
                        setKategoriNama('');
                        setKategoriUrutan(String(kategoriList.length + 1));
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-[#475569] bg-white border border-[#CBD9E6] rounded-lg"
                    >
                      Batal Edit
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={savingKategori}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#00A2E8] hover:bg-[#008AC7] rounded-lg disabled:opacity-60"
                  >
                    {savingKategori && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {editingKategori ? 'Perbarui Kategori' : 'Tambah Kategori'}
                  </button>
                </div>
              </form>

              <div className="divide-y divide-[#EAF1F7] border border-[#E6EEF5] rounded-xl overflow-hidden">
                {kategoriList.length === 0 ? (
                  <p className="p-6 text-center text-xs text-[#64748B]">
                    Belum ada data di tabel kategori. Tambahkan kategori pertama di atas.
                  </p>
                ) : (
                  kategoriList.map((kat) => (
                    <div
                      key={kat.id}
                      className="px-4 py-3 flex items-center justify-between gap-3 bg-white hover:bg-[#F4F8FB]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="px-2 py-0.5 text-[11px] font-mono font-bold bg-[#F4F8FB] border border-[#DCE7F0] rounded text-[#0077AD]">
                          #{kat.urutan ?? '-'}
                        </span>
                        <span className="text-sm font-semibold text-[#0F172A] truncate">
                          {kat.nama}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingKategori(kat);
                            setKategoriNama(kat.nama);
                            setKategoriUrutan(String(kat.urutan ?? 1));
                          }}
                          className="p-1.5 text-[#0077AD] hover:bg-[#E8F7FE] rounded-lg"
                          aria-label={`Edit kategori ${kat.nama}`}
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteKategoriTarget(kat)}
                          className="p-1.5 text-[#64748B] hover:text-red-600 hover:bg-red-50 rounded-lg"
                          aria-label={`Hapus kategori ${kat.nama}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Kelola Add-On Modal */}
      {addonModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="addon-modal-title"
        >
          <div className="w-full max-w-lg bg-white border border-[#DCE7F0] rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E6EEF5]">
              <div>
                <h2 id="addon-modal-title" className="text-lg font-bold text-[#0F172A]">
                  Kelola Add-On / Topping
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Tersinkron ke kasir Android beserta komposisi bahan bakunya (<code className="font-mono">resep_add_on</code>).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddonModalOpen(false)}
                aria-label="Tutup kelola add-on"
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F4F8FB]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              <form onSubmit={handleSaveAddon} className="p-4 rounded-xl bg-[#F4F8FB] border border-[#DCE7F0] space-y-3">
                <span className="text-xs font-bold text-[#0F172A] block">
                  {editingAddon ? `Edit Add-On: ${editingAddon.nama}` : 'Tambah Add-On Baru'}
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    required
                    value={addonNama}
                    onChange={(e) => setAddonNama(e.target.value)}
                    placeholder="Contoh: Extra Espresso Shot"
                    className="sm:col-span-2 px-3 py-2 bg-white border border-[#CBD9E6] rounded-lg text-sm text-[#0F172A]"
                  />
                  <input
                    type="number"
                    min="0"
                    step="100"
                    required
                    value={addonHarga}
                    onChange={(e) => setAddonHarga(e.target.value)}
                    placeholder="Harga (Rp)"
                    className="px-3 py-2 bg-white border border-[#CBD9E6] rounded-lg text-sm font-mono text-[#0F172A]"
                  />
                </div>

                {bahanBaku.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#475569]">Resep Bahan Add-On</span>
                      <button
                        type="button"
                        onClick={() =>
                          setAddonRecipes((prev) => [
                            ...prev,
                            { bahanId: bahanBaku[0].id, jumlah: '10' },
                          ])
                        }
                        className="text-[#0077AD] font-semibold hover:underline"
                      >
                        + Tambah Bahan
                      </button>
                    </div>
                    {addonRecipes.map((row, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <select
                          value={row.bahanId}
                          onChange={(e) =>
                            setAddonRecipes((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, bahanId: e.target.value } : r))
                            )
                          }
                          className="flex-1 px-2.5 py-1.5 bg-white border border-[#CBD9E6] rounded-lg text-xs"
                        >
                          {bahanBaku.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.nama} ({b.satuan})
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min="0.01"
                          step="any"
                          value={row.jumlah}
                          onChange={(e) =>
                            setAddonRecipes((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, jumlah: e.target.value } : r))
                            )
                          }
                          className="w-20 px-2.5 py-1.5 bg-white border border-[#CBD9E6] rounded-lg text-xs font-mono"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setAddonRecipes((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="p-1 text-[#64748B] hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2">
                  {editingAddon && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingAddon(null);
                        setAddonNama('');
                        setAddonHarga('');
                        setAddonRecipes([]);
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-[#475569] bg-white border border-[#CBD9E6] rounded-lg"
                    >
                      Batal Edit
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={savingAddon}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#00A2E8] hover:bg-[#008AC7] rounded-lg disabled:opacity-60"
                  >
                    {savingAddon && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {editingAddon ? 'Perbarui Add-On' : 'Simpan Add-On'}
                  </button>
                </div>
              </form>

              <div className="divide-y divide-[#EAF1F7] border border-[#E6EEF5] rounded-xl overflow-hidden">
                {addOns.length === 0 ? (
                  <p className="p-6 text-center text-xs text-[#64748B]">
                    Belum ada add-on atau topping terdaftar.
                  </p>
                ) : (
                  addOns.map((ao) => (
                    <div
                      key={ao.id}
                      className="px-4 py-3 flex items-center justify-between gap-3 bg-white hover:bg-[#F4F8FB]"
                    >
                      <div className="min-w-0">
                        <span className="text-sm font-semibold text-[#0F172A] block truncate">
                          {ao.nama}
                        </span>
                        <span className="text-xs font-mono text-[#0077AD]">
                          +{formatRupiah(ao.harga_tambahan ?? ao.harga ?? 0)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEditAddon(ao)}
                          className="p-1.5 text-[#0077AD] hover:bg-[#E8F7FE] rounded-lg"
                          aria-label={`Edit add-on ${ao.nama}`}
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteAddonTarget(ao)}
                          className="p-1.5 text-[#64748B] hover:text-red-600 hover:bg-red-50 rounded-lg"
                          aria-label={`Hapus add-on ${ao.nama}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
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
                    Catat juga sebagai <span className="font-semibold text-[#0F172A]">Pengeluaran Kas Kulakan</span> (otomatis menyertakan <code className="font-mono">cloud_id</code> &amp; <code className="font-mono">local_id</code>).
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

      {/* Delete Menu Confirmation Modal */}
      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Hapus Menu?"
        description={`Menu "${deleteTarget?.nama ?? ''}" akan dihapus permanen dari daftar menu dan kasir Android.`}
        confirmLabel="Ya, Hapus Menu"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* Delete Category Confirmation Modal */}
      <ConfirmModal
        open={Boolean(deleteKategoriTarget)}
        title="Hapus Kategori Menu?"
        description={`Kategori "${deleteKategoriTarget?.nama ?? ''}" akan dihapus dari daftar kategori.`}
        confirmLabel="Ya, Hapus Kategori"
        loading={deletingKategori}
        onConfirm={handleConfirmDeleteCategory}
        onCancel={() => setDeleteKategoriTarget(null)}
      />

      {/* Delete Add-on Confirmation Modal */}
      <ConfirmModal
        open={Boolean(deleteAddonTarget)}
        title="Hapus Add-On?"
        description={`Add-on "${deleteAddonTarget?.nama ?? ''}" akan dihapus dari daftar topping kasir.`}
        confirmLabel="Ya, Hapus Add-On"
        loading={deletingAddon}
        onConfirm={handleConfirmDeleteAddon}
        onCancel={() => setDeleteAddonTarget(null)}
      />
    </div>
  );
}
