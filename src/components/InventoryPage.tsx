import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowUpCircle,
  Boxes,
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
  catatWasteLog,
  deleteByForeignKeys,
  deleteRecord,
  generateCloudId,
  generateLocalId,
  getErrorMessage,
  normalizeBahanBakuFields,
  sesuaikanStokBahan,
  sesuaikanStokMenu,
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
const PACKAGING_SUGGESTIONS = ['Botol', 'Pack', 'Dus', 'Karton', 'Kaleng', 'Box', 'Pouch'];

interface BahanFormState {
  id: string | null;
  cloud_id: string | null;
  local_id: number | null;
  nama: string;
  satuan: string;
  pakai_kemasan: boolean;
  nama_kemasan: string;
  isi_per_kemasan: string;
  qty_beli: string;
  total_harga_beli: string;
  stok_curah: string;
  curah_cost_mode: 'total' | 'unit';
  total_harga_curah: string;
  harga_modal_satuan: string;
}

const EMPTY_BAHAN: BahanFormState = {
  id: null,
  cloud_id: null,
  local_id: null,
  nama: '',
  satuan: 'gram',
  pakai_kemasan: false,
  nama_kemasan: '',
  isi_per_kemasan: '1000',
  qty_beli: '1',
  total_harga_beli: '',
  stok_curah: '',
  curah_cost_mode: 'total',
  total_harga_curah: '',
  harga_modal_satuan: '',
};

function formatRupiahPrecise(amount: number | null | undefined): string {
  const num = Number(amount ?? 0);
  if (!Number.isFinite(num)) return 'Rp 0';
  const sign = num < 0 ? '-' : '';
  const rounded = Math.round(Math.abs(num) * 100) / 100;
  return `${sign}Rp ${rounded.toLocaleString('id-ID', { maximumFractionDigits: 2 })}`;
}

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

function findBahanForLog(log: LogStok, list: BahanBaku[]): BahanBaku | undefined {
  const logLocalId = log.bahan_local_id ?? log.bahan_baku_local_id ?? null;
  return list.find(
    (b) =>
      (Boolean(log.bahan_id) && (b.id === log.bahan_id || b.cloud_id === log.bahan_id)) ||
      (logLocalId !== null && logLocalId !== undefined && b.local_id === logLocalId) ||
      (Boolean(log.nama_item) &&
        (b.nama || '').trim().toLowerCase() === (log.nama_item || '').trim().toLowerCase())
  );
}

function formatLogQuantityDisplay(
  log: LogStok,
  bahanList: BahanBaku[]
): { baseText: string; packagingText: string | null } {
  const delta = getLogDelta(log);
  const matchedBahan = findBahanForLog(log, bahanList);
  const satuan = (log.satuan || matchedBahan?.satuan || '').trim();
  const baseText = `${delta >= 0 ? '+' : ''}${formatNumber(delta)}${satuan ? ` ${satuan}` : ''}`;

  const qtyKemasan = Number(log.qty_kemasan ?? 0);
  const isiPerKemasan = Number(log.isi_per_kemasan ?? 0);
  if (Number.isFinite(qtyKemasan) && qtyKemasan > 0 && Number.isFinite(isiPerKemasan) && isiPerKemasan > 0) {
    const namaKemasan = (matchedBahan?.nama_kemasan || '').trim() || 'Kemasan';
    const packagingText = `${formatNumber(qtyKemasan)} ${namaKemasan} @ ${formatNumber(isiPerKemasan)}${satuan ? ` ${satuan}` : ''}`;
    return { baseText, packagingText };
  }

  return { baseText, packagingText: null };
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
  const [restockPakaiKemasan, setRestockPakaiKemasan] = useState(false);
  const [restockQtyKemasan, setRestockQtyKemasan] = useState('');
  const [restockQtyLangsung, setRestockQtyLangsung] = useState('');
  const [restockTotalHargaBeli, setRestockTotalHargaBeli] = useState('');
  const [catatKasKulakan, setCatatKasKulakan] = useState(false);
  const [savingRestock, setSavingRestock] = useState(false);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<BahanBaku | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Waste Log modal
  const [wasteOpen, setWasteOpen] = useState(false);
  const [wasteSourceType, setWasteSourceType] = useState<'manual' | 'bahan' | 'menu'>('bahan');
  const [wasteSourceId, setWasteSourceId] = useState('');
  const [wasteNamaItem, setWasteNamaItem] = useState('');
  const [wasteJumlah, setWasteJumlah] = useState('1');
  const [wasteSatuan, setWasteSatuan] = useState('gram');
  const [wasteKerugian, setWasteKerugian] = useState('');
  const [wasteKeterangan, setWasteKeterangan] = useState('');
  const [wasteDeductStock, setWasteDeductStock] = useState(true);
  const [savingWaste, setSavingWaste] = useState(false);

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
        (item.satuan || '').toLowerCase().includes(q) ||
        (item.pakai_kemasan && (item.nama_kemasan || '').toLowerCase().includes(q))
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

  const formPreview = useMemo(() => {
    const satuanLabel = form.satuan.trim() || 'pcs';
    if (form.pakai_kemasan) {
      const isiParsed = Number(form.isi_per_kemasan);
      const isiValid = Number.isFinite(isiParsed) && isiParsed > 0;
      const isi = isiValid ? isiParsed : 1;
      const qtyParsed = Number(form.qty_beli);
      const qty = Number.isFinite(qtyParsed) ? qtyParsed : 0;
      const totalHarga = Math.max(0, Number(form.total_harga_beli) || 0);
      const totalStok = qty * isi;
      const modalSatuan =
        totalStok > 0 ? Math.max(0, Number((totalHarga / totalStok).toFixed(2))) : 0;

      return {
        satuanLabel,
        isi,
        isiValid,
        qty,
        totalStok,
        totalHarga,
        modalSatuan,
      };
    }

    const stokParsed = Number(form.stok_curah);
    const totalStok = Number.isFinite(stokParsed) ? stokParsed : 0;
    if (form.curah_cost_mode === 'total') {
      const totalHarga = Math.max(0, Number(form.total_harga_curah) || 0);
      const modalSatuan =
        totalStok > 0 ? Math.max(0, Number((totalHarga / totalStok).toFixed(2))) : 0;
      return {
        satuanLabel,
        isi: 1,
        isiValid: true,
        qty: totalStok,
        totalStok,
        totalHarga,
        modalSatuan,
      };
    }

    const unitCost = Math.max(0, Number(form.harga_modal_satuan) || 0);
    const modalSatuan = Number(unitCost.toFixed(2));
    return {
      satuanLabel,
      isi: 1,
      isiValid: true,
      qty: totalStok,
      totalStok,
      totalHarga: Math.max(0, totalStok * modalSatuan),
      modalSatuan,
    };
  }, [form]);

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
      'Mode Kemasan',
      'Harga Modal / Satuan (Rp)',
      'Nilai Aset (Rp)',
      'Status Stok',
    ];

    const rows: (string | number)[][] = [];
    for (const item of bahanBaku) {
      const stok = Number(item.stok ?? 0);
      const modal = Number(item.harga_modal_satuan ?? 0);
      const kemasanInfo =
        item.pakai_kemasan && item.isi_per_kemasan > 1
          ? `1 ${item.nama_kemasan || 'Kemasan'} = ${formatNumber(item.isi_per_kemasan)} ${item.satuan}`
          : 'Curah / Satuan Dasar';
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
        kemasanInfo,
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
        'Produk Jadi',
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
      'Detail Kemasan',
      'Stok Sebelum',
      'Stok Sesudah',
      'Oleh',
      'Catatan',
    ];

    const rows = logStok.map((log) => {
      const qtyDisplay = formatLogQuantityDisplay(log, bahanBaku);
      return [
        formatDateTime(getLogTime(log)),
        log.nama_item || '-',
        getLogActivity(log),
        qtyDisplay.baseText,
        qtyDisplay.packagingText || '-',
        log.stok_sebelum ?? '-',
        log.stok_sesudah ?? '-',
        log.oleh || '-',
        getLogNote(log),
      ];
    });

    const stamp = new Date().toISOString().slice(0, 10);
    downloadCsv(`log-pergerakan-stok-qilo-${stamp}.csv`, headers, rows);
    onNotify('success', `Berhasil mengekspor ${logStok.length} baris log stok ke CSV.`);
  };

  const openAddModal = () => {
    setForm(EMPTY_BAHAN);
    setFormOpen(true);
  };

  const openEditModal = (item: BahanBaku) => {
    const normalizedPkg = normalizeBahanBakuFields(item);
    const currentStok = Number(item.stok ?? 0);
    const currentCost = Math.max(0, Number(item.harga_modal_satuan ?? 0));
    const isi = normalizedPkg.isi_per_kemasan > 0 ? normalizedPkg.isi_per_kemasan : 1;
    const qtyFromStok = Number((currentStok / isi).toFixed(4));
    const totalNilai = Math.max(0, Math.round(currentStok * currentCost));

    setForm({
      id: item.id,
      cloud_id: item.cloud_id ?? null,
      local_id: item.local_id ?? null,
      nama: item.nama || '',
      satuan: item.satuan || 'gram',
      pakai_kemasan: normalizedPkg.pakai_kemasan,
      nama_kemasan: normalizedPkg.pakai_kemasan ? normalizedPkg.nama_kemasan : '',
      isi_per_kemasan: String(normalizedPkg.pakai_kemasan ? isi : 1000),
      qty_beli: String(qtyFromStok),
      total_harga_beli: String(totalNilai),
      stok_curah: String(currentStok),
      curah_cost_mode: 'unit',
      total_harga_curah: String(totalNilai),
      harga_modal_satuan: String(currentCost),
    });
    setFormOpen(true);
  };

  const handleToggleFormKemasan = (nextChecked: boolean) => {
    setForm((prev) => {
      if (nextChecked === prev.pakai_kemasan) return prev;
      if (nextChecked) {
        const isiNum = Number(prev.isi_per_kemasan);
        const isi = Number.isFinite(isiNum) && isiNum > 0 ? isiNum : 1000;
        const curahStok = Number(prev.stok_curah);
        const hasCurahStok = prev.stok_curah.trim() !== '' && Number.isFinite(curahStok);
        const derivedQty = hasCurahStok ? String(Number((curahStok / isi).toFixed(4))) : prev.qty_beli || '1';
        const curahTotal =
          prev.curah_cost_mode === 'total'
            ? prev.total_harga_curah
            : hasCurahStok && Number(prev.harga_modal_satuan) > 0
              ? String(Math.round(curahStok * Number(prev.harga_modal_satuan)))
              : prev.total_harga_beli;

        return {
          ...prev,
          pakai_kemasan: true,
          isi_per_kemasan: String(isi),
          qty_beli: derivedQty,
          total_harga_beli: curahTotal || prev.total_harga_beli,
        };
      }

      // Switching OFF -> Curah
      const isiNum = Number(prev.isi_per_kemasan);
      const isi = Number.isFinite(isiNum) && isiNum > 0 ? isiNum : 1;
      const qtyNum = Number(prev.qty_beli);
      const hasQty = prev.qty_beli.trim() !== '' && Number.isFinite(qtyNum);
      const derivedStok = hasQty ? qtyNum * isi : Number(prev.stok_curah) || 0;
      const totalHarga = Number(prev.total_harga_beli) || 0;
      const derivedUnitCost =
        derivedStok > 0 && totalHarga > 0
          ? String(Number((totalHarga / derivedStok).toFixed(2)))
          : prev.harga_modal_satuan;

      return {
        ...prev,
        pakai_kemasan: false,
        stok_curah: hasQty ? String(derivedStok) : prev.stok_curah,
        total_harga_curah: prev.total_harga_beli || prev.total_harga_curah,
        harga_modal_satuan: derivedUnitCost,
      };
    });
  };

  const openRestockModal = (item: BahanBaku) => {
    const normalizedPkg = normalizeBahanBakuFields(item);
    setRestockTarget(item);
    setRestockPakaiKemasan(normalizedPkg.pakai_kemasan);
    setRestockQtyKemasan('');
    setRestockQtyLangsung('');
    setRestockTotalHargaBeli('');
    setCatatKasKulakan(false);
  };

  const handleSaveBahan = async (e: FormEvent) => {
    e.preventDefault();
    const nama = form.nama.trim();
    const satuan = form.satuan.trim() || 'pcs';

    if (!nama) {
      onNotify('error', 'Nama bahan baku tidak boleh kosong.');
      return;
    }

    if (form.pakai_kemasan && !formPreview.isiValid) {
      onNotify('error', 'Isi per kemasan harus lebih dari 0.');
      return;
    }

    const pkgFields = normalizeBahanBakuFields({
      pakai_kemasan: form.pakai_kemasan,
      nama_kemasan: form.nama_kemasan,
      isi_per_kemasan: form.pakai_kemasan ? formPreview.isi : 1,
    });

    const stok = Number.isFinite(formPreview.totalStok) ? formPreview.totalStok : 0;
    const hargaModal = Math.max(0, formPreview.modalSatuan);

    setSavingForm(true);
    try {
      const existingItem = form.id ? bahanBaku.find((b) => b.id === form.id) : undefined;
      const cloudId = form.cloud_id || existingItem?.cloud_id || form.id || generateCloudId();
      const localId = form.local_id ?? existingItem?.local_id ?? generateLocalId();
      const targetId = form.id ?? cloudId;
      const nowIso = new Date().toISOString();

      if (form.id) {
        const existingStok = Number(existingItem?.stok ?? 0);
        const stockChanged =
          Boolean(existingItem) && Math.abs(stok - existingStok) > 1e-6;

        const updatePayload: Record<string, unknown> = {
          cloud_id: cloudId,
          local_id: localId,
          nama,
          satuan,
          harga_modal_satuan: hargaModal,
          pakai_kemasan: pkgFields.pakai_kemasan,
          nama_kemasan: pkgFields.nama_kemasan,
          isi_per_kemasan: pkgFields.isi_per_kemasan,
          updated_at: nowIso,
        };
        if (!stockChanged) {
          updatePayload.stok = existingItem ? existingStok : stok;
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
          const delta = stok - existingStok;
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
          pakai_kemasan: pkgFields.pakai_kemasan,
          nama_kemasan: pkgFields.nama_kemasan,
          isi_per_kemasan: pkgFields.isi_per_kemasan,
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
    const pkg = normalizeBahanBakuFields(restockTarget);
    const stokLama = Number(restockTarget.stok ?? 0);
    const hargaModalLama = Math.max(0, Number(restockTarget.harga_modal_satuan ?? 0));
    const isiPerKemasan = pkg.isi_per_kemasan > 0 ? pkg.isi_per_kemasan : 1;
    const namaKemasan = pkg.nama_kemasan || 'Kemasan';

    const qtyKemasan = Math.max(0, Number(restockQtyKemasan) || 0);
    const qtyLangsung = Math.max(0, Number(restockQtyLangsung) || 0);
    const totalHargaBeliBaru = Math.max(0, Number(restockTotalHargaBeli) || 0);

    const totalStokMasuk = restockPakaiKemasan ? qtyKemasan * isiPerKemasan : qtyLangsung;
    const stokLamaEfektif = Math.max(0, stokLama);
    const wacRaw =
      totalStokMasuk > 0
        ? (stokLamaEfektif * hargaModalLama + totalHargaBeliBaru) /
          (stokLamaEfektif + totalStokMasuk)
        : hargaModalLama;
    const wacBaru = Math.max(0, Number(wacRaw.toFixed(2)));
    const stokBaru = stokLama + totalStokMasuk;
    const modalMasukSatuan =
      totalStokMasuk > 0 ? Math.max(0, Number((totalHargaBeliBaru / totalStokMasuk).toFixed(2))) : 0;

    return {
      isItemPakaiKemasan: pkg.pakai_kemasan,
      stokLama,
      hargaModalLama,
      isiPerKemasan,
      namaKemasan,
      qtyKemasan,
      qtyLangsung,
      totalHargaBeliBaru,
      totalStokMasuk,
      wacBaru,
      stokBaru,
      modalMasukSatuan,
    };
  }, [
    restockTarget,
    restockPakaiKemasan,
    restockQtyKemasan,
    restockQtyLangsung,
    restockTotalHargaBeli,
  ]);

  const handleSaveRestock = async (e: FormEvent) => {
    e.preventDefault();
    if (!restockTarget || !restockPreview) return;

    if (restockPreview.totalStokMasuk <= 0) {
      onNotify(
        'error',
        restockPakaiKemasan
          ? `Qty beli ${restockPreview.namaKemasan} harus lebih dari 0.`
          : 'Jumlah tambahan stok harus lebih dari 0.'
      );
      return;
    }

    const logNote = restockPakaiKemasan
      ? `Kulakan ${formatNumber(restockPreview.qtyKemasan)} ${restockPreview.namaKemasan} (@ ${formatNumber(restockPreview.isiPerKemasan)} ${restockTarget.satuan})`
      : `Kulakan ${restockTarget.nama} (+${formatNumber(restockPreview.totalStokMasuk)} ${restockTarget.satuan})`;

    setSavingRestock(true);
    try {
      const restockCloudId = generateCloudId();
      await sesuaikanStokBahan({
        userId,
        bahanId: restockTarget.id,
        delta: restockPreview.totalStokMasuk,
        hargaModalBaru: restockPreview.wacBaru,
        qtyKemasan: restockPakaiKemasan ? restockPreview.qtyKemasan : null,
        isiPerKemasan: restockPakaiKemasan ? restockPreview.isiPerKemasan : null,
        cloudId: restockCloudId,
        keterangan: logNote,
      });

      if (catatKasKulakan && restockPreview.totalHargaBeliBaru > 0) {
        const kasNote = restockPakaiKemasan
          ? `Kulakan ${restockTarget.nama} (${formatNumber(restockPreview.qtyKemasan)} ${restockPreview.namaKemasan} @ ${formatNumber(restockPreview.isiPerKemasan)} ${restockTarget.satuan})`
          : `Kulakan ${restockTarget.nama} (+${formatNumber(restockPreview.totalStokMasuk)} ${restockTarget.satuan})`;

        try {
          await catatPengeluaranKas({
            userId,
            kategori: 'BAHAN',
            keterangan: kasNote,
            jumlah: Math.round(restockPreview.totalHargaBeliBaru),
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
        `Stok "${restockTarget.nama}" bertambah +${formatNumber(restockPreview.totalStokMasuk)} ${restockTarget.satuan}.`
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

  const openWasteModal = (targetBahan?: BahanBaku) => {
    const bahanItem = targetBahan ?? bahanBaku[0];
    if (bahanItem) {
      setWasteSourceType('bahan');
      setWasteSourceId(bahanItem.id);
      setWasteNamaItem(bahanItem.nama);
      setWasteSatuan(bahanItem.satuan || 'gram');
      setWasteJumlah('1');
      setWasteKerugian(String(Math.round(Number(bahanItem.harga_modal_satuan ?? 0))));
    } else {
      setWasteSourceType('manual');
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

      await onRefresh();
      onNotify('success', `Waste "${namaItem}" (${formatRupiah(kerugian)}) berhasil dicatat.`);
      setWasteOpen(false);
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal mencatat waste log.'));
    } finally {
      setSavingWaste(false);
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
            Pantau sisa bahan baku, konversi kemasan, kulakan WAC, nilai aset inventori, dan ekspor laporan stok CSV.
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
            onClick={() => openWasteModal()}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs sm:text-sm font-semibold rounded-xl transition-colors whitespace-nowrap"
          >
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            Catat Waste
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
            placeholder="Cari nama bahan baku, satuan, atau kemasan..."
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
                  const pkg = normalizeBahanBakuFields(item);
                  const showPkgInfo = pkg.pakai_kemasan && pkg.isi_per_kemasan > 1;
                  const sisaKemasan = (stok / pkg.isi_per_kemasan).toFixed(1);

                  return (
                    <tr key={item.id} className="hover:bg-[#F4F8FB] transition-colors">
                      <td className="py-3.5 px-5 font-semibold text-[#0F172A] whitespace-nowrap">
                        <div>{item.nama}</div>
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
                        {showPkgInfo && (
                          <div className="mt-1 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#F4F8FB] border border-[#DCE7F0] text-[11px] font-medium text-[#475569]">
                            <Boxes className="w-3 h-3 text-[#00A2E8] shrink-0" />
                            <span>
                              1 {pkg.nama_kemasan} = {formatNumber(pkg.isi_per_kemasan)} {item.satuan} • Sisa ≈ {sisaKemasan} {pkg.nama_kemasan}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[#475569] whitespace-nowrap">
                        {formatRupiahPrecise(hargaModal)} / {item.satuan}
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
                            onClick={() => openWasteModal(item)}
                            title={`Catat waste ${item.nama}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors whitespace-nowrap"
                          >
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                            Waste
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
              const qtyDisplay = formatLogQuantityDisplay(log, bahanBaku);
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
                  <div className="flex flex-wrap items-center gap-3 sm:gap-4 shrink-0">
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
                      {qtyDisplay.baseText}
                      {qtyDisplay.packagingText && (
                        <span className="ml-1.5 font-sans text-xs font-medium text-[#475569]">
                          ({qtyDisplay.packagingText})
                        </span>
                      )}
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
          <div className="w-full max-w-lg bg-white border border-[#DCE7F0] rounded-2xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E6EEF5] shrink-0">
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

            <form onSubmit={handleSaveBahan} className="flex-1 overflow-y-auto">
              <div className="p-6 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="sm:col-span-2">
                    <label htmlFor="bahan-nama" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                      Nama Bahan Baku
                    </label>
                    <input
                      id="bahan-nama"
                      type="text"
                      required
                      value={form.nama}
                      onChange={(e) => setForm((f) => ({ ...f, nama: e.target.value }))}
                      placeholder="Contoh: Sirup Vanilla / Susu UHT"
                      className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                    />
                  </div>
                  <div>
                    <label htmlFor="bahan-satuan" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                      Satuan Dasar
                    </label>
                    <input
                      id="bahan-satuan"
                      type="text"
                      list="unit-suggestions"
                      required
                      value={form.satuan}
                      onChange={(e) => setForm((f) => ({ ...f, satuan: e.target.value }))}
                      placeholder="ml / gram"
                      className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                    />
                    <datalist id="unit-suggestions">
                      {UNIT_SUGGESTIONS.map((u) => (
                        <option key={u} value={u} />
                      ))}
                    </datalist>
                  </div>
                </div>

                {/* Toggle Switch: Beli per Kemasan */}
                <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-[#F4F8FB] border border-[#DCE7F0]">
                  <div className="min-w-0">
                    <span className="text-sm font-semibold text-[#0F172A] block">
                      Beli per Kemasan (Botol / Pack / Dus)
                    </span>
                    <span className="text-xs text-[#64748B] block mt-0.5">
                      {form.pakai_kemasan
                        ? 'Aktif: stok & modal otomatis dikonversi dari qty kemasan ke satuan dasar.'
                        : 'Nonaktif: input langsung stok & modal dalam satuan dasar (curah/timbangan).'}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.pakai_kemasan}
                    aria-label="Beli per Kemasan"
                    onClick={() => handleToggleFormKemasan(!form.pakai_kemasan)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-[#00A2E8] focus:ring-offset-2 ${
                      form.pakai_kemasan ? 'bg-[#00A2E8]' : 'bg-[#CBD5E1]'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                        form.pakai_kemasan ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {form.pakai_kemasan ? (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="bahan-nama-kemasan" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                          Nama Kemasan <span className="text-xs font-normal text-[#64748B]">(opsional)</span>
                        </label>
                        <input
                          id="bahan-nama-kemasan"
                          type="text"
                          list="packaging-suggestions"
                          value={form.nama_kemasan}
                          onChange={(e) => setForm((f) => ({ ...f, nama_kemasan: e.target.value }))}
                          placeholder="Botol / Pack / Dus"
                          className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                        />
                        <datalist id="packaging-suggestions">
                          {PACKAGING_SUGGESTIONS.map((p) => (
                            <option key={p} value={p} />
                          ))}
                        </datalist>
                      </div>
                      <div>
                        <label htmlFor="bahan-isi-kemasan" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                          Isi per {form.nama_kemasan.trim() || 'Kemasan'} ({formPreview.satuanLabel})
                        </label>
                        <input
                          id="bahan-isi-kemasan"
                          type="number"
                          min="0.01"
                          step="any"
                          required
                          value={form.isi_per_kemasan}
                          onChange={(e) => setForm((f) => ({ ...f, isi_per_kemasan: e.target.value }))}
                          placeholder="1000"
                          className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="bahan-qty-beli" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                          Qty Beli ({form.nama_kemasan.trim() || 'Kemasan'})
                        </label>
                        <input
                          id="bahan-qty-beli"
                          type="number"
                          step="any"
                          required
                          value={form.qty_beli}
                          onChange={(e) => setForm((f) => ({ ...f, qty_beli: e.target.value }))}
                          placeholder="1"
                          className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                        />
                      </div>
                      <div>
                        <label htmlFor="bahan-total-harga" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                          Total Harga Beli (Rp)
                        </label>
                        <input
                          id="bahan-total-harga"
                          type="number"
                          min="0"
                          step="1"
                          required
                          value={form.total_harga_beli}
                          onChange={(e) => setForm((f) => ({ ...f, total_harga_beli: e.target.value }))}
                          placeholder="30000"
                          className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="bahan-stok" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                          {form.id ? `Stok Saat Ini (${formPreview.satuanLabel})` : `Stok Awal (${formPreview.satuanLabel})`}
                        </label>
                        <input
                          id="bahan-stok"
                          type="number"
                          step="any"
                          required
                          value={form.stok_curah}
                          onChange={(e) => setForm((f) => ({ ...f, stok_curah: e.target.value }))}
                          placeholder="1000"
                          className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label
                            htmlFor="bahan-harga-curah"
                            className="block text-sm font-medium text-[#0F172A]"
                          >
                            {form.curah_cost_mode === 'total'
                              ? 'Total Harga Beli Awal (Rp)'
                              : `Harga Modal / ${formPreview.satuanLabel} (Rp)`}
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              setForm((f) => ({
                                ...f,
                                curah_cost_mode: f.curah_cost_mode === 'total' ? 'unit' : 'total',
                              }))
                            }
                            className="text-[11px] font-semibold text-[#0077AD] hover:underline"
                          >
                            {form.curah_cost_mode === 'total' ? 'Isi Modal/Satuan' : 'Isi Total Beli'}
                          </button>
                        </div>

                        {form.curah_cost_mode === 'total' ? (
                          <input
                            id="bahan-harga-curah"
                            type="number"
                            min="0"
                            step="1"
                            required
                            value={form.total_harga_curah}
                            onChange={(e) =>
                              setForm((f) => ({ ...f, total_harga_curah: e.target.value }))
                            }
                            placeholder="25000"
                            className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                          />
                        ) : (
                          <input
                            id="bahan-harga-curah"
                            type="number"
                            min="0"
                            step="any"
                            required
                            value={form.harga_modal_satuan}
                            onChange={(e) =>
                              setForm((f) => ({ ...f, harga_modal_satuan: e.target.value }))
                            }
                            placeholder="250"
                            className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                          />
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Real-time Calculation Preview Box */}
                <div className="p-3.5 rounded-xl bg-[#E8F7FE]/70 border border-[#CBEAF9] space-y-1.5 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-[#475569]">Total Stok Tercatat</span>
                    <span className="font-mono tabular-nums font-bold text-[#0F172A]">
                      {formatNumber(formPreview.totalStok)} {formPreview.satuanLabel}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-[#475569]">Modal Satuan</span>
                    <span className="font-mono tabular-nums font-bold text-[#0077AD]">
                      {formatRupiahPrecise(formPreview.modalSatuan)} / {formPreview.satuanLabel}
                    </span>
                  </div>
                </div>
              </div>

              <div className="px-6 py-4 bg-[#F4F8FB] border-t border-[#E6EEF5] flex items-center justify-end gap-2.5 shrink-0">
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

      {/* Restock Cepat / Kulakan Modal */}
      {restockTarget && restockPreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="restock-modal-title"
        >
          <div className="w-full max-w-md bg-white border border-[#DCE7F0] rounded-2xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-[#E6EEF5] shrink-0">
              <div>
                <h2 id="restock-modal-title" className="text-lg font-bold text-[#0F172A]">
                  Restock / Kulakan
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

            <form onSubmit={handleSaveRestock} className="flex-1 overflow-y-auto">
              <div className="p-6 space-y-4">
                <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-[#F4F8FB] border border-[#E6EEF5] text-xs">
                  <div>
                    <span className="text-[#64748B] block">Stok Lama</span>
                    <span className="font-mono font-semibold text-[#0F172A] text-sm">
                      {formatNumber(restockPreview.stokLama)} {restockTarget.satuan}
                    </span>
                    {restockPreview.isItemPakaiKemasan && restockPreview.isiPerKemasan > 1 && (
                      <span className="text-[11px] text-[#64748B] block mt-0.5">
                        ≈ {(restockPreview.stokLama / restockPreview.isiPerKemasan).toFixed(1)}{' '}
                        {restockPreview.namaKemasan}
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="text-[#64748B] block">Modal Rata-Rata Lama</span>
                    <span className="font-mono font-semibold text-[#0F172A] text-sm">
                      {formatRupiahPrecise(restockPreview.hargaModalLama)} / {restockTarget.satuan}
                    </span>
                  </div>
                </div>

                {/* Toggle kemasan vs eceran/curah if item has packaging enabled */}
                {restockPreview.isItemPakaiKemasan && (
                  <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#F4F8FB] border border-[#DCE7F0]">
                    <div className="min-w-0">
                      <span className="text-xs font-semibold text-[#0F172A] block">
                        Beli dalam Kemasan ({restockPreview.namaKemasan})
                      </span>
                      <span className="text-[11px] text-[#64748B] block">
                        {restockPakaiKemasan
                          ? `1 ${restockPreview.namaKemasan} = ${formatNumber(restockPreview.isiPerKemasan)} ${restockTarget.satuan}`
                          : `Mode eceran/curah: input langsung dalam ${restockTarget.satuan}`}
                      </span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={restockPakaiKemasan}
                      aria-label="Beli dalam kemasan"
                      onClick={() => setRestockPakaiKemasan((prev) => !prev)}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-[#00A2E8] focus:ring-offset-2 ${
                        restockPakaiKemasan ? 'bg-[#00A2E8]' : 'bg-[#CBD5E1]'
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                          restockPakaiKemasan ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                )}

                {restockPakaiKemasan ? (
                  <div>
                    <label htmlFor="restock-qty-kemasan" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                      Qty Beli Kemasan ({restockPreview.namaKemasan})
                    </label>
                    <input
                      id="restock-qty-kemasan"
                      type="number"
                      min="0.01"
                      step="any"
                      required
                      value={restockQtyKemasan}
                      onChange={(e) => setRestockQtyKemasan(e.target.value)}
                      placeholder="Contoh: 2"
                      className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                    />
                    <p className="text-[11px] text-[#64748B] mt-1">
                      Stok masuk:{' '}
                      <span className="font-mono font-semibold text-[#0F172A]">
                        +{formatNumber(restockPreview.totalStokMasuk)} {restockTarget.satuan}
                      </span>{' '}
                      ({formatNumber(restockPreview.qtyKemasan)} × {formatNumber(restockPreview.isiPerKemasan)}{' '}
                      {restockTarget.satuan})
                    </p>
                  </div>
                ) : (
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
                      value={restockQtyLangsung}
                      onChange={(e) => setRestockQtyLangsung(e.target.value)}
                      placeholder="Contoh: 1000"
                      className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="restock-cost" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Total Harga Beli Baru (Rp)
                  </label>
                  <input
                    id="restock-cost"
                    type="number"
                    min="0"
                    step="1"
                    required
                    value={restockTotalHargaBeli}
                    onChange={(e) => setRestockTotalHargaBeli(e.target.value)}
                    placeholder="Contoh: 60000"
                    className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tabular-nums text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                  />
                  {restockPreview.totalStokMasuk > 0 && (
                    <p className="text-[11px] text-[#64748B] mt-1">
                      Harga beli batch ini:{' '}
                      <span className="font-mono font-semibold text-[#0F172A]">
                        {formatRupiahPrecise(restockPreview.modalMasukSatuan)} / {restockTarget.satuan}
                      </span>
                    </p>
                  )}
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
                    ({formatRupiah(restockPreview.totalHargaBeliBaru)}) dengan <code className="font-mono">cloud_id</code> &amp; <code className="font-mono">local_id</code>.
                  </span>
                </label>

                {/* Preview Stok & WAC Comparison */}
                <div className="p-3.5 rounded-xl bg-[#E8F7FE]/70 border border-[#CBEAF9] space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#475569]">Stok Lama → Stok Baru</span>
                    <span className="font-mono tabular-nums font-bold text-[#0F172A] text-right">
                      {formatNumber(restockPreview.stokLama)} → {formatNumber(restockPreview.stokBaru)}{' '}
                      {restockTarget.satuan}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#475569]">Modal Lama → Modal Baru (WAC)</span>
                    <span className="font-mono tabular-nums font-bold text-[#0077AD] text-right">
                      {formatRupiahPrecise(restockPreview.hargaModalLama)} →{' '}
                      {formatRupiahPrecise(restockPreview.wacBaru)} / {restockTarget.satuan}
                    </span>
                  </div>
                </div>
              </div>

              <div className="px-6 py-4 bg-[#F4F8FB] border-t border-[#E6EEF5] flex items-center justify-end gap-2.5 shrink-0">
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

      {/* Waste Log Modal */}
      {wasteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="inv-waste-modal-title"
        >
          <div className="w-full max-w-md bg-white border border-[#DCE7F0] rounded-2xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E6EEF5] shrink-0">
              <div>
                <h2 id="inv-waste-modal-title" className="text-lg font-bold text-[#0F172A]">
                  Catat Waste / Barang Rusak
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Tersinkron ke <code className="font-mono">waste_log</code> &amp;{' '}
                  <code className="font-mono">log_stok</code>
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

            <form onSubmit={handleSaveWaste} className="flex-1 overflow-y-auto">
              <div className="p-6 space-y-4">
                <div>
                  <label htmlFor="inv-waste-source-type" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Sumber Item
                  </label>
                  <select
                    id="inv-waste-source-type"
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
                    <label htmlFor="inv-waste-bahan-select" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                      Pilih Bahan Baku
                    </label>
                    <select
                      id="inv-waste-bahan-select"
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
                    <label htmlFor="inv-waste-menu-select" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                      Pilih Produk Jadi
                    </label>
                    <select
                      id="inv-waste-menu-select"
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
                  <label htmlFor="inv-waste-nama" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Nama Item
                  </label>
                  <input
                    id="inv-waste-nama"
                    type="text"
                    required
                    value={wasteNamaItem}
                    onChange={(e) => setWasteNamaItem(e.target.value)}
                    placeholder="Contoh: Susu Segar Basi / Biji Kopi Tumpah"
                    className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="inv-waste-qty" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                      Jumlah
                    </label>
                    <input
                      id="inv-waste-qty"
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
                    <label htmlFor="inv-waste-satuan" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                      Satuan
                    </label>
                    <input
                      id="inv-waste-satuan"
                      type="text"
                      required
                      value={wasteSatuan}
                      onChange={(e) => setWasteSatuan(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A]"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="inv-waste-kerugian" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Estimasi Kerugian (Rp)
                  </label>
                  <input
                    id="inv-waste-kerugian"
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
                  <label htmlFor="inv-waste-keterangan" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Keterangan / Penyebab
                  </label>
                  <input
                    id="inv-waste-keterangan"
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

              <div className="px-6 py-4 bg-[#F4F8FB] border-t border-[#E6EEF5] flex items-center justify-end gap-2.5 shrink-0">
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
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-xl transition-colors disabled:opacity-60"
                >
                  {savingWaste && <Loader2 className="w-4 h-4 animate-spin" />}
                  Simpan Waste Log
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
