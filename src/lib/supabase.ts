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

export interface Profile {
  id: string;
  nama_toko: string | null;
  owner_pin: string | null;
  updated_at: string | null;
}

export interface MenuItem {
  id: string;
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
  user_id: string;
  nama: string;
  satuan: string;
  stok: number;
  harga_modal_satuan: number;
  updated_at: string | null;
}

export interface Transaksi {
  id: string;
  user_id: string;
  nomor_struk: string;
  tanggal: number;
  total_bayar: number;
  total_hpp: number;
  metode_bayar: string;
  nama_kasir: string;
  items_json: string;
}
