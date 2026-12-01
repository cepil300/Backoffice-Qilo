import { createClient } from '@supabase/supabase-js';

export const SUPABASE_URL = 'https://rlroqjbuhqgiifszoutz.supabase.co';
export const SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJscm9xamJ1aHFnaWlmc3pvdXR6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYwODE3OTgsImV4cCI6MjExMTY1Nzc5OH0.6DBM0D25-3onaILhnossbEwHL73hPha-2xjX9VA5GWs';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

export function generateCloudId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export interface Profile {
  id: string;
  nama_toko: string | null;
  owner_pin: string | null;
  updated_at: string | null;
}

export interface MenuItem {
  id: string;
  cloud_id?: string | null;
  user_id: string;
  nama: string;
  kategori: string;
  harga_jual: number;
  hpp: number;
  is_produk_jadi: boolean;
  stok_langsung: number;
  updated_at: string | null;
}

export interface BahanBaku {
  id: string;
  cloud_id?: string | null;
  user_id: string;
  nama: string;
  satuan: string;
  stok: number;
  harga_modal_satuan: number;
  updated_at: string | null;
}

export interface Transaksi {
  id: string;
  cloud_id?: string | null;
  user_id: string;
  nomor_struk: string;
  tanggal: number;
  total_bayar: number;
  total_hpp: number;
  metode_bayar: string;
  nama_kasir: string;
  items_json: string;
}

export interface ShiftKasir {
  id: string;
  cloud_id?: string | null;
  user_id: string;
  nama_kasir?: string | null;
  modal_awal?: number | null;
  total_penjualan?: number | null;
  status?: string | null;
  waktu_buka?: string | number | null;
  waktu_tutup?: string | number | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface LogStok {
  id: string;
  cloud_id?: string | null;
  user_id: string;
  bahan_id?: string | null;
  menu_id?: string | null;
  nama_item?: string | null;
  perubahan?: number | null;
  stok_sebelum?: number | null;
  stok_sesudah?: number | null;
  tipe?: string | null;
  keterangan?: string | null;
  tanggal?: number | string | null;
  created_at?: string | null;
}

export interface HoldOrder {
  id: string;
  cloud_id?: string | null;
  user_id: string;
  nama_pelanggan?: string | null;
  meja?: string | null;
  items_json?: string | null;
  total?: number | null;
  status?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface PengeluaranKas {
  id: string;
  cloud_id: string;
  user_id: string;
  shift_id?: string | null;
  kategori: string;
  keterangan: string;
  jumlah: number;
  tanggal: number;
  updated_at?: string | null;
}

export interface AdjustBahanStockParams {
  userId: string;
  bahanId: string;
  delta: number;
  hargaModalBaru?: number;
  cloudId?: string;
  keterangan?: string;
}

export async function sesuaikanStokBahan(params: AdjustBahanStockParams): Promise<{
  cloudId: string;
  usedFallback: boolean;
}> {
  const cloudId = params.cloudId ?? generateCloudId();
  const keterangan = params.keterangan ?? 'Penyesuaian stok dari Web Backoffice';

  const rpcCandidates: Array<Record<string, unknown>> = [
    {
      p_bahan_id: params.bahanId,
      p_user_id: params.userId,
      p_delta: params.delta,
      p_harga_modal_baru: params.hargaModalBaru ?? null,
      p_cloud_id: cloudId,
      p_keterangan: keterangan,
    },
    {
      p_bahan_id: params.bahanId,
      p_delta: params.delta,
      p_harga_modal_satuan: params.hargaModalBaru ?? null,
      p_cloud_id: cloudId,
    },
    {
      p_bahan_id: params.bahanId,
      p_jumlah: params.delta,
      p_cloud_id: cloudId,
    },
    {
      bahan_id: params.bahanId,
      delta: params.delta,
      cloud_id: cloudId,
    },
  ];

  let lastNotFoundError: unknown = null;

  for (const args of rpcCandidates) {
    const { error } = await supabase.rpc('sesuaikan_stok_bahan', args);
    if (!error) {
      return { cloudId, usedFallback: false };
    }
    const isSignatureMismatch =
      error.code === 'PGRST202' ||
      error.message?.toLowerCase().includes('could not find the function');
    if (!isSignatureMismatch) {
      throw error;
    }
    lastNotFoundError = error;
  }

  console.warn(
    '[Qilo Backoffice] RPC sesuaikan_stok_bahan tidak ditemukan di schema cache, menjalankan fallback kondisional.',
    lastNotFoundError
  );

  const { data: currentRow, error: readErr } = await supabase
    .from('bahan_baku')
    .select('id, nama, stok, harga_modal_satuan')
    .eq('id', params.bahanId)
    .eq('user_id', params.userId)
    .single();
  if (readErr) throw readErr;

  const currentStock = Number(currentRow?.stok ?? 0);
  const nextStock = currentStock + params.delta;

  const updatePayload: Record<string, unknown> = {
    stok: nextStock,
    cloud_id: cloudId,
    updated_at: new Date().toISOString(),
  };
  if (params.hargaModalBaru !== undefined && Number.isFinite(params.hargaModalBaru)) {
    updatePayload.harga_modal_satuan = Math.round(params.hargaModalBaru);
  }

  const { error: updateErr } = await supabase
    .from('bahan_baku')
    .update(updatePayload)
    .eq('id', params.bahanId)
    .eq('user_id', params.userId);
  if (updateErr) throw updateErr;

  await supabase.from('log_stok').insert({
    id: generateCloudId(),
    cloud_id: cloudId,
    user_id: params.userId,
    bahan_id: params.bahanId,
    nama_item: currentRow?.nama ?? null,
    perubahan: params.delta,
    stok_sebelum: currentStock,
    stok_sesudah: nextStock,
    tipe: params.delta >= 0 ? 'masuk' : 'keluar',
    keterangan,
    tanggal: Date.now(),
  });

  return { cloudId, usedFallback: true };
}

export interface AdjustMenuStockParams {
  userId: string;
  menuId: string;
  delta: number;
  cloudId?: string;
  keterangan?: string;
}

export async function sesuaikanStokMenu(params: AdjustMenuStockParams): Promise<{
  cloudId: string;
  usedFallback: boolean;
}> {
  const cloudId = params.cloudId ?? generateCloudId();
  const keterangan = params.keterangan ?? 'Penyesuaian stok produk jadi dari Web Backoffice';

  const rpcCandidates: Array<Record<string, unknown>> = [
    {
      p_menu_id: params.menuId,
      p_user_id: params.userId,
      p_delta: params.delta,
      p_cloud_id: cloudId,
      p_keterangan: keterangan,
    },
    {
      p_menu_id: params.menuId,
      p_delta: params.delta,
      p_cloud_id: cloudId,
    },
    {
      p_menu_id: params.menuId,
      p_jumlah: params.delta,
      p_cloud_id: cloudId,
    },
    {
      menu_id: params.menuId,
      delta: params.delta,
      cloud_id: cloudId,
    },
  ];

  let lastNotFoundError: unknown = null;

  for (const args of rpcCandidates) {
    const { error } = await supabase.rpc('sesuaikan_stok_menu', args);
    if (!error) {
      return { cloudId, usedFallback: false };
    }
    const isSignatureMismatch =
      error.code === 'PGRST202' ||
      error.message?.toLowerCase().includes('could not find the function');
    if (!isSignatureMismatch) {
      throw error;
    }
    lastNotFoundError = error;
  }

  console.warn(
    '[Qilo Backoffice] RPC sesuaikan_stok_menu tidak ditemukan di schema cache, menjalankan fallback kondisional.',
    lastNotFoundError
  );

  const { data: currentRow, error: readErr } = await supabase
    .from('menus')
    .select('id, nama, stok_langsung')
    .eq('id', params.menuId)
    .eq('user_id', params.userId)
    .single();
  if (readErr) throw readErr;

  const currentStock = Number(currentRow?.stok_langsung ?? 0);
  const nextStock = currentStock + params.delta;

  const { error: updateErr } = await supabase
    .from('menus')
    .update({
      stok_langsung: nextStock,
      cloud_id: cloudId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', params.menuId)
    .eq('user_id', params.userId);
  if (updateErr) throw updateErr;

  await supabase.from('log_stok').insert({
    id: generateCloudId(),
    cloud_id: cloudId,
    user_id: params.userId,
    menu_id: params.menuId,
    nama_item: currentRow?.nama ?? null,
    perubahan: params.delta,
    stok_sebelum: currentStock,
    stok_sesudah: nextStock,
    tipe: params.delta >= 0 ? 'masuk' : 'keluar',
    keterangan,
    tanggal: Date.now(),
  });

  return { cloudId, usedFallback: true };
}

export async function catatPengeluaranKas(params: {
  userId: string;
  kategori: string;
  keterangan: string;
  jumlah: number;
  cloudId?: string;
  shiftId?: string | null;
}): Promise<{ cloudId: string }> {
  const cloudId = params.cloudId ?? generateCloudId();
  const payload: PengeluaranKas = {
    id: generateCloudId(),
    cloud_id: cloudId,
    user_id: params.userId,
    shift_id: params.shiftId ?? null,
    kategori: params.kategori.trim() || 'Operasional',
    keterangan: params.keterangan.trim(),
    jumlah: Math.max(0, Math.round(params.jumlah)),
    tanggal: Date.now(),
    updated_at: new Date().toISOString(),
  };

  const { error } = await supabase.from('pengeluaran_kas').insert(payload);
  if (error) throw error;
  return { cloudId };
}
