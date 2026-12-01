import type {
  BahanBaku,
  HoldOrder,
  LogStok,
  MenuItem,
  Profile,
  ShiftKasir,
  Transaksi,
} from '../lib/supabase';

export function formatRupiah(amount: number | null | undefined): string {
  const num = Number(amount ?? 0);
  if (!Number.isFinite(num)) return 'Rp 0';
  const sign = num < 0 ? '-' : '';
  const abs = Math.round(Math.abs(num));
  return `${sign}Rp ${abs.toLocaleString('id-ID')}`;
}

export function formatNumber(amount: number | null | undefined): string {
  const num = Number(amount ?? 0);
  if (!Number.isFinite(num)) return '0';
  return num.toLocaleString('id-ID', { maximumFractionDigits: 2 });
}

/**
 * Normalizes Unix timestamp (supports both seconds and milliseconds from Android POS)
 */
export function normalizeTimestamp(ts: number | string | null | undefined): number {
  const num = Number(ts ?? 0);
  if (!Number.isFinite(num) || num <= 0) return 0;
  // Timestamps < 1 trillion are in seconds
  return num < 1_000_000_000_000 ? num * 1000 : num;
}

export function formatDateTime(ts: number | string | null | undefined): string {
  const ms = normalizeTimestamp(ts);
  if (!ms) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));
}

export function formatDateKey(ts: number | string | null | undefined): string {
  const ms = normalizeTimestamp(ts);
  if (!ms) return '';
  const d = new Date(ms);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatShortDateLabel(dateKey: string): string {
  if (!dateKey) return '';
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
  }).format(new Date(y, m - 1, d));
}

export interface ParsedReceiptItem {
  nama: string;
  qty: number;
  harga: number;
  subtotal: number;
  hpp?: number;
  catatan?: string;
}

export function parseTransaksiItems(itemsJson: string | null | undefined): {
  items: ParsedReceiptItem[];
  parseError: boolean;
} {
  if (!itemsJson || !itemsJson.trim()) {
    return { items: [], parseError: false };
  }
  try {
    const parsed = JSON.parse(itemsJson);
    const arr = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.items)
        ? parsed.items
        : [];
    const items: ParsedReceiptItem[] = arr.map((raw: Record<string, unknown>) => {
      const qty = Number(raw.qty ?? raw.jumlah ?? raw.quantity ?? 1) || 1;
      const harga = Number(
        raw.harga ?? raw.harga_jual ?? raw.hargaJual ?? raw.price ?? raw.unit_price ?? 0
      );
      const subtotalRaw = Number(raw.subtotal ?? raw.total ?? raw.total_harga ?? 0);
      const subtotal = subtotalRaw > 0 ? subtotalRaw : harga * qty;
      const nama = String(
        raw.nama ?? raw.nama_menu ?? raw.namaMenu ?? raw.menu_name ?? raw.name ?? 'Menu'
      );
      const hppVal = raw.hpp !== undefined ? Number(raw.hpp) : undefined;
      const catatan = raw.catatan ?? raw.note ?? raw.notes;

      return {
        nama,
        qty,
        harga: harga > 0 ? harga : qty > 0 ? Math.round(subtotal / qty) : 0,
        subtotal,
        hpp: Number.isFinite(hppVal) ? hppVal : undefined,
        catatan: typeof catatan === 'string' && catatan.trim() ? catatan.trim() : undefined,
      };
    });
    return { items, parseError: false };
  } catch {
    return { items: [], parseError: true };
  }
}

export function getLowStockThreshold(satuan: string): number {
  const unit = (satuan || '').trim().toLowerCase();
  if (['gram', 'gr', 'g', 'ml', 'cc'].includes(unit)) return 500;
  if (['kg', 'kilogram', 'l', 'liter', 'ltr', 'galon'].includes(unit)) return 2;
  if (['pack', 'pak', 'botol', 'btl', 'kaleng', 'dus', 'box', 'karton'].includes(unit)) return 3;
  return 10;
}

export function isLowStock(stok: number, satuan: string): boolean {
  return Number(stok ?? 0) <= getLowStockThreshold(satuan);
}

export function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]): void {
  const escapeCell = (cell: string | number) => {
    const str = String(cell ?? '');
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvContent =
    '\uFEFF' +
    [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function downloadJsonBackup(payload: {
  exported_at: string;
  user_email: string;
  profile: Profile | null;
  menus: MenuItem[];
  bahan_baku: BahanBaku[];
  transaksi: Transaksi[];
  shift_kasir?: ShiftKasir[];
  log_stok?: LogStok[];
  hold_orders?: HoldOrder[];
}): void {
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const dateStamp = new Date().toISOString().slice(0, 10);
  const storeSlug = (payload.profile?.nama_toko || 'qilo-pos')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', `backup-${storeSlug || 'qilo-pos'}-${dateStamp}.json`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
