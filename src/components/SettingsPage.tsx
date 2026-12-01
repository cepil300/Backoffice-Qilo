import { useEffect, useState, type FormEvent } from 'react';
import { DatabaseBackup, Download, Eye, EyeOff, KeyRound, Loader2, Save, Store } from 'lucide-react';
import {
  supabase,
  type BahanBaku,
  type HoldOrder,
  type LogStok,
  type MenuItem,
  type Profile,
  type ShiftKasir,
  type Transaksi,
} from '../lib/supabase';
import { downloadJsonBackup } from '../utils/format';

interface SettingsPageProps {
  userId: string;
  userEmail: string;
  profile: Profile | null;
  menus: MenuItem[];
  bahanBaku: BahanBaku[];
  transaksi: Transaksi[];
  shiftKasir?: ShiftKasir[];
  logStok?: LogStok[];
  holdOrders?: HoldOrder[];
  onProfileUpdated: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

export function SettingsPage({
  userId,
  userEmail,
  profile,
  menus,
  bahanBaku,
  transaksi,
  shiftKasir = [],
  logStok = [],
  holdOrders = [],
  onProfileUpdated,
  onNotify,
}: SettingsPageProps) {
  const [namaToko, setNamaToko] = useState(profile?.nama_toko || '');
  const [ownerPin, setOwnerPin] = useState(profile?.owner_pin || '');
  const [showPin, setShowPin] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setNamaToko(profile?.nama_toko || '');
    setOwnerPin(profile?.owner_pin || '');
  }, [profile]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedStore = namaToko.trim();
    const trimmedPin = ownerPin.trim();

    if (!trimmedStore) {
      onNotify('error', 'Nama toko tidak boleh kosong.');
      return;
    }

    if (!/^\d{6}$/.test(trimmedPin)) {
      onNotify('error', 'PIN Owner harus terdiri dari tepat 6 digit angka.');
      return;
    }

    setSaving(true);
    try {
      const { error } = await supabase.from('profiles').upsert(
        {
          id: userId,
          nama_toko: trimmedStore,
          owner_pin: trimmedPin,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );

      if (error) throw error;
      await onProfileUpdated();
      onNotify('success', 'Pengaturan toko dan PIN Owner berhasil disimpan.');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan pengaturan toko.';
      onNotify('error', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleBackupJson = () => {
    downloadJsonBackup({
      exported_at: new Date().toISOString(),
      user_email: userEmail,
      profile,
      menus,
      bahan_baku: bahanBaku,
      transaksi,
      shift_kasir: shiftKasir,
      log_stok: logStok,
      hold_orders: holdOrders,
    });
    onNotify('success', 'File backup database JSON berhasil diunduh.');
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold text-[#0F172A] tracking-tight">Pengaturan Toko</h1>
        <p className="text-sm text-[#475569] mt-1">
          Kelola identitas toko, keamanan PIN Owner kasir, dan cadangkan seluruh data ke format JSON.
        </p>
      </div>

      {/* Store Profile Form */}
      <section className="bg-white border border-[#DCE7F0] rounded-2xl p-6">
        <h2 className="text-base font-semibold text-[#0F172A]">Identitas &amp; Keamanan Toko</h2>
        <p className="text-xs text-[#475569] mt-0.5 mb-5">
          Perubahan nama toko dan PIN Owner akan langsung disinkronkan ke aplikasi kasir Android.
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="settings-email" className="block text-sm font-medium text-[#0F172A] mb-1.5">
              Email Pemilik
            </label>
            <input
              id="settings-email"
              type="email"
              disabled
              value={userEmail}
              className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#DCE7F0] rounded-xl text-sm text-[#64748B] cursor-not-allowed"
            />
          </div>

          <div>
            <label htmlFor="settings-nama-toko" className="block text-sm font-medium text-[#0F172A] mb-1.5">
              Nama Toko / Kedai
            </label>
            <div className="relative">
              <Store className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="settings-nama-toko"
                type="text"
                required
                value={namaToko}
                onChange={(e) => setNamaToko(e.target.value)}
                placeholder="Nama kedai kopi Anda"
                className="w-full pl-10 pr-4 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
              />
            </div>
          </div>

          <div>
            <label htmlFor="settings-pin" className="block text-sm font-medium text-[#0F172A] mb-1.5">
              PIN Owner (6 Digit Angka)
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="settings-pin"
                type={showPin ? 'text' : 'password'}
                inputMode="numeric"
                maxLength={6}
                required
                value={ownerPin}
                onChange={(e) => {
                  const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 6);
                  setOwnerPin(digitsOnly);
                }}
                placeholder="Contoh: 123456"
                className="w-full pl-10 pr-11 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tracking-widest text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
              />
              <button
                type="button"
                onClick={() => setShowPin((prev) => !prev)}
                aria-label={showPin ? 'Sembunyikan PIN' : 'Tampilkan PIN'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#64748B] hover:text-[#0077AD] rounded-lg transition-colors"
              >
                {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="mt-1.5 text-xs text-[#64748B]">
              Digunakan untuk otorisasi void transaksi, ubah harga, atau akses menu sensitif di perangkat kasir.
            </p>
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#00A2E8] hover:bg-[#008AC7] text-white text-sm font-semibold rounded-xl transition-colors disabled:opacity-60"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              Simpan Pengaturan
            </button>
          </div>
        </form>
      </section>

      {/* JSON Database Backup */}
      <section className="bg-white border border-[#DCE7F0] rounded-2xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-[#E8F7FE] border border-[#CBEAF9] flex items-center justify-center shrink-0 text-[#00A2E8]">
              <DatabaseBackup className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#0F172A]">
                Backup Database ke JSON
              </h2>
              <p className="text-xs text-[#475569] mt-1 leading-relaxed">
                Unduh salinan lengkap seluruh data toko Anda ({menus.length} menu,{' '}
                {bahanBaku.length} bahan baku, dan {transaksi.length} transaksi) dalam satu file JSON terstruktur.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleBackupJson}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#F4F8FB] hover:bg-[#E8F7FE] text-[#0077AD] border border-[#CBD9E6] text-sm font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 self-start sm:self-center"
          >
            <Download className="w-4 h-4" />
            Unduh Backup JSON
          </button>
        </div>
      </section>
    </div>
  );
}
