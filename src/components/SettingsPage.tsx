import { useEffect, useState, type FormEvent } from 'react';
import {
  DatabaseBackup,
  Download,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Percent,
  Printer,
  Save,
  ShieldCheck,
  Store,
  Trash2,
  User,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  adaptiveMutate,
  deleteRecord,
  generateCloudId,
  generateLocalId,
  getErrorMessage,
  supabase,
  updateRecordExact,
  type AddOn,
  type BahanBaku,
  type HoldOrder,
  type Karyawan,
  type Kategori,
  type LogStok,
  type MenuAddOnCrossRef,
  type MenuItem,
  type PengeluaranKas,
  type Profile,
  type ResepAddOn,
  type ResepMenu,
  type ShiftKasir,
  type Transaksi,
  type WasteLog,
} from '../lib/supabase';
import { downloadJsonBackup } from '../utils/format';
import { ConfirmModal } from './ConfirmModal';

interface SettingsPageProps {
  userId: string;
  userEmail: string;
  profile: Profile | null;
  karyawan?: Karyawan[];
  kategoriList?: Kategori[];
  menus: MenuItem[];
  bahanBaku: BahanBaku[];
  resepMenu?: ResepMenu[];
  addOns?: AddOn[];
  resepAddOn?: ResepAddOn[];
  menuAddOns?: MenuAddOnCrossRef[];
  transaksi: Transaksi[];
  pengeluaranKas?: PengeluaranKas[];
  wasteLog?: WasteLog[];
  shiftKasir?: ShiftKasir[];
  logStok?: LogStok[];
  holdOrders?: HoldOrder[];
  onProfileUpdated: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

interface KaryawanFormState {
  id: string | null;
  cloud_id: string | null;
  local_id: number | null;
  nama: string;
  peran: 'KASIR' | 'ADMIN';
  pin: string;
  aktif: boolean;
}

const EMPTY_KARYAWAN: KaryawanFormState = {
  id: null,
  cloud_id: null,
  local_id: null,
  nama: '',
  peran: 'KASIR',
  pin: '',
  aktif: true,
};

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[#F4F8FB] border border-[#E6EEF5]">
      <span className="text-xs sm:text-sm font-medium text-[#0F172A]">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-10 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
          checked ? 'bg-[#00A2E8]' : 'bg-[#CBD5E1]'
        }`}
      >
        <span
          className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );
}

export function SettingsPage({
  userId,
  userEmail,
  profile,
  karyawan = [],
  kategoriList = [],
  menus,
  bahanBaku,
  resepMenu = [],
  addOns = [],
  resepAddOn = [],
  menuAddOns = [],
  transaksi,
  pengeluaranKas = [],
  wasteLog = [],
  shiftKasir = [],
  logStok = [],
  holdOrders = [],
  onProfileUpdated,
  onNotify,
}: SettingsPageProps) {
  // Identitas & Struk state
  const [namaPemilik, setNamaPemilik] = useState('');
  const [namaToko, setNamaToko] = useState('');
  const [taglineToko, setTaglineToko] = useState('');
  const [alamatToko, setAlamatToko] = useState('');
  const [teleponToko, setTeleponToko] = useState('');
  const [footerStruk, setFooterStruk] = useState('');
  const [lebarKertas, setLebarKertas] = useState<'58mm' | '80mm'>('58mm');

  const [tampilkanLogo, setTampilkanLogo] = useState(true);
  const [tampilkanTagline, setTampilkanTagline] = useState(true);
  const [tampilkanAlamat, setTampilkanAlamat] = useState(true);
  const [tampilkanTelepon, setTampilkanTelepon] = useState(true);
  const [tampilkanKasir, setTampilkanKasir] = useState(true);
  const [tampilkanFooter, setTampilkanFooter] = useState(true);

  // Pajak & Service Charge state
  const [pajakAktif, setPajakAktif] = useState(false);
  const [pajakPersen, setPajakPersen] = useState('10');
  const [serviceAktif, setServiceAktif] = useState(false);
  const [servicePersen, setServicePersen] = useState('5');

  // Keamanan Owner state
  const [pinOwner, setPinOwner] = useState('');
  const [pertanyaanKeamanan, setPertanyaanKeamanan] = useState('');
  const [jawabanKeamanan, setJawabanKeamanan] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [saving, setSaving] = useState(false);

  // Karyawan & Kasir CRUD state
  const [empModalOpen, setEmpModalOpen] = useState(false);
  const [empForm, setEmpForm] = useState<KaryawanFormState>(EMPTY_KARYAWAN);
  const [savingEmp, setSavingEmp] = useState(false);
  const [togglingEmpId, setTogglingEmpId] = useState<string | null>(null);
  const [deleteEmpTarget, setDeleteEmpTarget] = useState<Karyawan | null>(null);
  const [deletingEmp, setDeletingEmp] = useState(false);

  useEffect(() => {
    setNamaPemilik(profile?.nama_pemilik || '');
    setNamaToko(profile?.nama_toko || '');
    setTaglineToko(profile?.tagline_toko || '');
    setAlamatToko(profile?.alamat_toko || '');
    setTeleponToko(profile?.telepon_toko || '');
    setFooterStruk(profile?.footer_struk || '');
    setLebarKertas(
      String(profile?.lebar_kertas_struk ?? '').includes('80') ? '80mm' : '58mm'
    );

    setTampilkanLogo(profile?.tampilkan_logo ?? true);
    setTampilkanTagline(profile?.tampilkan_tagline ?? true);
    setTampilkanAlamat(profile?.tampilkan_alamat ?? true);
    setTampilkanTelepon(profile?.tampilkan_telepon ?? true);
    setTampilkanKasir(profile?.tampilkan_kasir ?? true);
    setTampilkanFooter(profile?.tampilkan_footer ?? true);

    setPajakAktif(Boolean(profile?.pajak_aktif));
    setPajakPersen(String(profile?.pajak_persen ?? 10));
    setServiceAktif(Boolean(profile?.service_aktif));
    setServicePersen(String(profile?.service_persen ?? 5));

    setPinOwner(profile?.pin_owner || profile?.owner_pin || '');
    setPertanyaanKeamanan(profile?.pertanyaan_keamanan || '');
    setJawabanKeamanan(profile?.jawaban_keamanan || '');
  }, [profile]);

  const handleSubmitProfile = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedStore = namaToko.trim();
    const trimmedPin = pinOwner.trim();

    if (!trimmedStore) {
      onNotify('error', 'Nama toko tidak boleh kosong.');
      return;
    }

    if (!/^\d{6}$/.test(trimmedPin)) {
      onNotify('error', 'PIN Owner harus terdiri dari tepat 6 digit angka.');
      return;
    }

    const pajakVal = Math.max(0, Math.min(100, Number(pajakPersen) || 0));
    const serviceVal = Math.max(0, Math.min(100, Number(servicePersen) || 0));
    const lebarKertasValue =
      typeof profile?.lebar_kertas_struk === 'number'
        ? lebarKertas === '80mm'
          ? 80
          : 58
        : lebarKertas;

    const profileFields: Record<string, unknown> = {
      ...(userEmail ? { email: userEmail } : {}),
      nama_pemilik: namaPemilik.trim() || null,
      nama_toko: trimmedStore,
      tagline_toko: taglineToko.trim() || null,
      alamat_toko: alamatToko.trim() || null,
      telepon_toko: teleponToko.trim() || null,
      footer_struk: footerStruk.trim() || null,
      lebar_kertas_struk: lebarKertasValue,
      tampilkan_logo: tampilkanLogo,
      tampilkan_tagline: tampilkanTagline,
      tampilkan_alamat: tampilkanAlamat,
      tampilkan_telepon: tampilkanTelepon,
      tampilkan_kasir: tampilkanKasir,
      tampilkan_footer: tampilkanFooter,
      pajak_aktif: pajakAktif,
      pajak_persen: pajakVal,
      service_aktif: serviceAktif,
      service_persen: serviceVal,
      pin_owner: trimmedPin,
      owner_pin: trimmedPin,
      pertanyaan_keamanan: pertanyaanKeamanan.trim() || null,
      jawaban_keamanan: jawabanKeamanan.trim() || null,
      updated_at: new Date().toISOString(),
    };

    setSaving(true);
    try {
      const { data: existingRow, error: checkErr } = await supabase
        .from('profiles')
        .select('id')
        .eq('id', userId)
        .maybeSingle();
      if (checkErr) throw checkErr;

      if (existingRow) {
        await adaptiveMutate('update', 'profiles', profileFields, { eq: { id: userId } });
      } else {
        await adaptiveMutate(
          'upsert',
          'profiles',
          { id: userId, ...profileFields },
          { onConflict: 'id' }
        );
      }

      await onProfileUpdated();
      onNotify('success', 'Pengaturan toko, struk, pajak, dan keamanan berhasil disimpan.');
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal menyimpan pengaturan toko.'));
    } finally {
      setSaving(false);
    }
  };

  // Karyawan CRUD handlers
  const openAddEmployee = () => {
    setEmpForm(EMPTY_KARYAWAN);
    setEmpModalOpen(true);
  };

  const openEditEmployee = (emp: Karyawan) => {
    const roleUpper = (emp.peran ?? 'KASIR').toUpperCase();
    setEmpForm({
      id: emp.id,
      cloud_id: emp.cloud_id ?? null,
      local_id: emp.local_id ?? null,
      nama: emp.nama || '',
      peran: roleUpper === 'ADMIN' ? 'ADMIN' : 'KASIR',
      pin: emp.pin || '',
      aktif: emp.aktif ?? emp.is_active ?? true,
    });
    setEmpModalOpen(true);
  };

  const handleSaveEmployee = async (e: FormEvent) => {
    e.preventDefault();
    const nama = empForm.nama.trim();
    const pin = empForm.pin.trim();
    if (!nama) {
      onNotify('error', 'Nama karyawan tidak boleh kosong.');
      return;
    }
    if (!/^\d{4,6}$/.test(pin)) {
      onNotify('error', 'PIN akses kasir harus 4 hingga 6 digit angka.');
      return;
    }

    setSavingEmp(true);
    try {
      const nowIso = new Date().toISOString();
      const cloudId = empForm.cloud_id || empForm.id || generateCloudId();
      const localId = empForm.local_id ?? generateLocalId();
      const targetId = empForm.id ?? cloudId;

      if (empForm.id) {
        await updateRecordExact(
          'karyawan',
          { id: empForm.id, cloud_id: empForm.cloud_id, local_id: empForm.local_id },
          userId,
          {
            cloud_id: cloudId,
            local_id: localId,
            nama,
            peran: empForm.peran,
            pin,
            aktif: empForm.aktif,
            is_active: empForm.aktif,
            updated_at: nowIso,
          }
        );
      } else {
        await adaptiveMutate('insert', 'karyawan', {
          id: targetId,
          cloud_id: cloudId,
          local_id: localId,
          user_id: userId,
          nama,
          peran: empForm.peran,
          pin,
          aktif: empForm.aktif,
          is_active: empForm.aktif,
          updated_at: nowIso,
        });
      }

      await onProfileUpdated();
      setEmpModalOpen(false);
      onNotify(
        'success',
        empForm.id
          ? `Data karyawan "${nama}" berhasil diperbarui.`
          : `Karyawan "${nama}" berhasil ditambahkan.`
      );
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal menyimpan data karyawan.'));
    } finally {
      setSavingEmp(false);
    }
  };

  const handleToggleEmployeeActive = async (emp: Karyawan) => {
    const currentActive = emp.aktif ?? emp.is_active ?? true;
    const nextActive = !currentActive;
    setTogglingEmpId(emp.id);
    try {
      await adaptiveMutate(
        'update',
        'karyawan',
        {
          cloud_id: emp.cloud_id ?? emp.id,
          local_id: emp.local_id ?? generateLocalId(),
          aktif: nextActive,
          is_active: nextActive,
          updated_at: new Date().toISOString(),
        },
        { eq: { id: emp.id, user_id: userId } }
      );
      await onProfileUpdated();
      onNotify(
        'success',
        `Akses kasir "${emp.nama}" ${nextActive ? 'diaktifkan' : 'dinonaktifkan'}.`
      );
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal mengubah status karyawan.'));
    } finally {
      setTogglingEmpId(null);
    }
  };

  const handleConfirmDeleteEmployee = async () => {
    if (!deleteEmpTarget) return;
    setDeletingEmp(true);
    try {
      await deleteRecord('karyawan', deleteEmpTarget, userId);

      await onProfileUpdated();
      onNotify('success', `Karyawan "${deleteEmpTarget.nama}" berhasil dihapus.`);
      setDeleteEmpTarget(null);
    } catch (err: unknown) {
      onNotify('error', getErrorMessage(err, 'Gagal menghapus karyawan.'));
    } finally {
      setDeletingEmp(false);
    }
  };

  const handleBackupJson = () => {
    downloadJsonBackup({
      exported_at: new Date().toISOString(),
      user_email: userEmail,
      profile,
      karyawan,
      kategori: kategoriList,
      menus,
      bahan_baku: bahanBaku,
      resep_menu: resepMenu,
      add_ons: addOns,
      resep_add_on: resepAddOn,
      menu_add_on_cross_ref: menuAddOns,
      transaksi,
      pengeluaran_kas: pengeluaranKas,
      waste_log: wasteLog,
      shift_kasir: shiftKasir,
      log_stok: logStok,
      hold_orders: holdOrders,
    });
    onNotify('success', 'File backup database JSON lengkap berhasil diunduh.');
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold text-[#0F172A] tracking-tight">Pengaturan Toko &amp; Tim</h1>
        <p className="text-sm text-[#475569] mt-1">
          Kelola karyawan kasir, profil struk, pajak &amp; service charge, keamanan owner, dan backup database.
        </p>
      </div>

      {/* Karyawan & PIN Kasir Management */}
      <section className="bg-white border border-[#DCE7F0] rounded-2xl overflow-hidden">
        <div className="p-6 border-b border-[#E6EEF5] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#E8F7FE] border border-[#CBEAF9] flex items-center justify-center shrink-0 text-[#00A2E8]">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#0F172A]">Karyawan &amp; PIN Kasir</h2>
              <p className="text-xs text-[#475569] mt-0.5">
                Atur akses login PIN kasir di aplikasi Android Qilo POS (<code className="font-mono">local_id</code> tersinkron otomatis).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={openAddEmployee}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#00A2E8] hover:bg-[#008AC7] text-white text-xs sm:text-sm font-semibold rounded-xl transition-colors whitespace-nowrap self-start sm:self-center"
          >
            <UserPlus className="w-4 h-4" />
            Tambah Karyawan
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E6EEF5] bg-[#F4F8FB]/70 text-xs font-semibold text-[#475569]">
                <th className="py-3 px-5 whitespace-nowrap">Nama Karyawan</th>
                <th className="py-3 px-4 whitespace-nowrap">Peran</th>
                <th className="py-3 px-4 whitespace-nowrap">PIN Akses</th>
                <th className="py-3 px-4 whitespace-nowrap">Status</th>
                <th className="py-3 px-5 text-right whitespace-nowrap">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAF1F7] text-sm">
              {karyawan.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 px-6 text-center text-xs text-[#64748B]">
                    Belum ada karyawan terdaftar. Tambahkan kasir atau admin agar dapat login dengan PIN masing-masing.
                  </td>
                </tr>
              ) : (
                karyawan.map((emp) => {
                  const isActive = emp.aktif ?? emp.is_active ?? true;
                  const role = (emp.peran ?? 'KASIR').toUpperCase();
                  return (
                    <tr key={emp.id} className="hover:bg-[#F4F8FB] transition-colors">
                      <td className="py-3 px-5 font-semibold text-[#0F172A] whitespace-nowrap">
                        {emp.nama}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 text-xs font-semibold rounded-md border ${
                            role === 'ADMIN'
                              ? 'bg-[#E8F7FE] text-[#0077AD] border-[#CBEAF9]'
                              : 'bg-[#F4F8FB] text-[#475569] border-[#DCE7F0]'
                          }`}
                        >
                          {role}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#475569] whitespace-nowrap">
                        ••••{emp.pin ? emp.pin.slice(-2) : ''}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleToggleEmployeeActive(emp)}
                          disabled={togglingEmpId === emp.id}
                          className={`px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors ${
                            isActive
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                              : 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100'
                          }`}
                        >
                          {togglingEmpId === emp.id
                            ? 'Menyimpan...'
                            : isActive
                              ? 'Aktif'
                              : 'Nonaktif'}
                        </button>
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditEmployee(emp)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0077AD] bg-[#F4F8FB] hover:bg-[#E8F7FE] border border-[#CBD9E6] rounded-lg"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Edit / Reset PIN
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteEmpTarget(emp)}
                            aria-label={`Hapus karyawan ${emp.nama}`}
                            className="p-1.5 text-[#64748B] hover:text-red-600 hover:bg-red-50 rounded-lg"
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
      </section>

      {/* Complete Store Profile, Receipt, Tax/Service & Security Form */}
      <form onSubmit={handleSubmitProfile} className="space-y-6">
        {/* Identitas & Struk */}
        <section className="bg-white border border-[#DCE7F0] rounded-2xl p-6 space-y-5">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#E8F7FE] border border-[#CBEAF9] flex items-center justify-center shrink-0 text-[#00A2E8]">
              <Printer className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#0F172A]">Identitas Toko &amp; Layout Struk</h2>
              <p className="text-xs text-[#475569] mt-0.5">
                Informasi yang tampil pada header/footer struk thermal kasir Android.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
              <label htmlFor="settings-nama-pemilik" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                Nama Pemilik Toko
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="settings-nama-pemilik"
                  type="text"
                  value={namaPemilik}
                  onChange={(e) => setNamaPemilik(e.target.value)}
                  placeholder="Contoh: Budi Santoso"
                  className="w-full pl-10 pr-4 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
                />
              </div>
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
              <label htmlFor="settings-tagline" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                Tagline Toko
              </label>
              <input
                id="settings-tagline"
                type="text"
                value={taglineToko}
                onChange={(e) => setTaglineToko(e.target.value)}
                placeholder="Contoh: Specialty Coffee & Eatery"
                className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="settings-alamat" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                Alamat Toko
              </label>
              <input
                id="settings-alamat"
                type="text"
                value={alamatToko}
                onChange={(e) => setAlamatToko(e.target.value)}
                placeholder="Jl. Merdeka No. 12, Bandung"
                className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
              />
            </div>

            <div>
              <label htmlFor="settings-telepon" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                Nomor Telepon / WhatsApp
              </label>
              <input
                id="settings-telepon"
                type="text"
                value={teleponToko}
                onChange={(e) => setTeleponToko(e.target.value)}
                placeholder="Contoh: 0812-3456-7890"
                className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
              />
            </div>

            <div>
              <label htmlFor="settings-kertas" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                Lebar Kertas Printer Thermal
              </label>
              <select
                id="settings-kertas"
                value={lebarKertas}
                onChange={(e) => setLebarKertas(e.target.value === '80mm' ? '80mm' : '58mm')}
                className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
              >
                <option value="58mm">58mm (Standar Bluetooth Thermal)</option>
                <option value="80mm">80mm (Lebar Kasir Meja)</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="settings-footer" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                Catatan Footer Struk
              </label>
              <input
                id="settings-footer"
                type="text"
                value={footerStruk}
                onChange={(e) => setFooterStruk(e.target.value)}
                placeholder="Terima kasih telah berkunjung!"
                className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
              />
            </div>
          </div>

          <div>
            <span className="text-xs font-semibold text-[#475569] block mb-2.5">
              Elemen yang Ditampilkan di Struk Cetak
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              <ToggleRow label="Tampilkan Logo" checked={tampilkanLogo} onChange={setTampilkanLogo} />
              <ToggleRow
                label="Tampilkan Tagline"
                checked={tampilkanTagline}
                onChange={setTampilkanTagline}
              />
              <ToggleRow
                label="Tampilkan Alamat"
                checked={tampilkanAlamat}
                onChange={setTampilkanAlamat}
              />
              <ToggleRow
                label="Tampilkan Telepon"
                checked={tampilkanTelepon}
                onChange={setTampilkanTelepon}
              />
              <ToggleRow
                label="Tampilkan Nama Kasir"
                checked={tampilkanKasir}
                onChange={setTampilkanKasir}
              />
              <ToggleRow
                label="Tampilkan Footer"
                checked={tampilkanFooter}
                onChange={setTampilkanFooter}
              />
            </div>
          </div>
        </section>

        {/* Pajak & Service Charge */}
        <section className="bg-white border border-[#DCE7F0] rounded-2xl p-6 space-y-5">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#E8F7FE] border border-[#CBEAF9] flex items-center justify-center shrink-0 text-[#00A2E8]">
              <Percent className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#0F172A]">Pajak &amp; Service Charge</h2>
              <p className="text-xs text-[#475569] mt-0.5">
                Otomatis diterapkan pada perhitungan total pembayaran di aplikasi kasir Android.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-[#F4F8FB] border border-[#DCE7F0] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-[#0F172A]">Aktifkan Pajak (PB1 / PPN)</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={pajakAktif}
                  onClick={() => setPajakAktif((v) => !v)}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                    pajakAktif ? 'bg-[#00A2E8]' : 'bg-[#CBD5E1]'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                      pajakAktif ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
              <div>
                <label htmlFor="settings-pajak-persen" className="block text-xs font-medium text-[#475569] mb-1">
                  Persentase Pajak (%)
                </label>
                <input
                  id="settings-pajak-persen"
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  disabled={!pajakAktif}
                  value={pajakPersen}
                  onChange={(e) => setPajakPersen(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-[#CBD9E6] rounded-lg text-sm font-mono disabled:opacity-50"
                />
              </div>
            </div>

            <div className="p-4 rounded-xl bg-[#F4F8FB] border border-[#DCE7F0] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-[#0F172A]">Aktifkan Service Charge</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={serviceAktif}
                  onClick={() => setServiceAktif((v) => !v)}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                    serviceAktif ? 'bg-[#00A2E8]' : 'bg-[#CBD5E1]'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                      serviceAktif ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
              <div>
                <label htmlFor="settings-service-persen" className="block text-xs font-medium text-[#475569] mb-1">
                  Persentase Service (%)
                </label>
                <input
                  id="settings-service-persen"
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  disabled={!serviceAktif}
                  value={servicePersen}
                  onChange={(e) => setServicePersen(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-[#CBD9E6] rounded-lg text-sm font-mono disabled:opacity-50"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Keamanan Owner */}
        <section className="bg-white border border-[#DCE7F0] rounded-2xl p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#E8F7FE] border border-[#CBEAF9] flex items-center justify-center shrink-0 text-[#00A2E8]">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#0F172A]">Keamanan Owner &amp; Pemulihan PIN</h2>
              <p className="text-xs text-[#475569] mt-0.5">
                Digunakan untuk otorisasi void transaksi, tutup shift, dan pemulihan akses owner di tablet kasir.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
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
                  value={pinOwner}
                  onChange={(e) => {
                    const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 6);
                    setPinOwner(digitsOnly);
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
            </div>

            <div>
              <label htmlFor="settings-sec-q" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                Pertanyaan Keamanan
              </label>
              <input
                id="settings-sec-q"
                type="text"
                value={pertanyaanKeamanan}
                onChange={(e) => setPertanyaanKeamanan(e.target.value)}
                placeholder="Contoh: Nama kota cabang pertama?"
                className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
              />
            </div>

            <div>
              <label htmlFor="settings-sec-a" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                Jawaban Keamanan
              </label>
              <input
                id="settings-sec-a"
                type="text"
                value={jawabanKeamanan}
                onChange={(e) => setJawabanKeamanan(e.target.value)}
                placeholder="Jawaban pemulihan PIN"
                className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#00A2E8]"
              />
            </div>
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#00A2E8] hover:bg-[#008AC7] text-white text-sm font-semibold rounded-xl transition-colors disabled:opacity-60"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              Simpan Semua Pengaturan Toko
            </button>
          </div>
        </section>
      </form>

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
                Unduh salinan lengkap seluruh data toko ({karyawan.length} karyawan,{' '}
                {menus.length} menu, {bahanBaku.length} bahan baku, {transaksi.length} transaksi,
                pengeluaran &amp; log stok) dalam satu file JSON terstruktur.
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

      {/* Add / Edit Karyawan Modal */}
      {empModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="emp-modal-title"
        >
          <div className="w-full max-w-md bg-white border border-[#DCE7F0] rounded-2xl shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#E6EEF5]">
              <h2 id="emp-modal-title" className="text-lg font-bold text-[#0F172A]">
                {empForm.id ? 'Edit Karyawan / Reset PIN' : 'Tambah Karyawan Baru'}
              </h2>
              <button
                type="button"
                onClick={() => setEmpModalOpen(false)}
                disabled={savingEmp}
                aria-label="Tutup form karyawan"
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F4F8FB]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEmployee}>
              <div className="p-6 space-y-4">
                <div>
                  <label htmlFor="emp-nama" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Nama Karyawan
                  </label>
                  <input
                    id="emp-nama"
                    type="text"
                    required
                    value={empForm.nama}
                    onChange={(e) => setEmpForm((f) => ({ ...f, nama: e.target.value }))}
                    placeholder="Contoh: Budi (Kasir Shift Pagi)"
                    className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="emp-peran" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                      Peran
                    </label>
                    <select
                      id="emp-peran"
                      value={empForm.peran}
                      onChange={(e) =>
                        setEmpForm((f) => ({
                          ...f,
                          peran: e.target.value === 'ADMIN' ? 'ADMIN' : 'KASIR',
                        }))
                      }
                      className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A]"
                    >
                      <option value="KASIR">KASIR</option>
                      <option value="ADMIN">ADMIN</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="emp-pin" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                      PIN Akses (4–6 Digit)
                    </label>
                    <input
                      id="emp-pin"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={empForm.pin}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                        setEmpForm((f) => ({ ...f, pin: digits }));
                      }}
                      placeholder="1234"
                      className="w-full px-3.5 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm font-mono tracking-widest text-[#0F172A]"
                    />
                  </div>
                </div>

                <ToggleRow
                  label="Status Karyawan Aktif"
                  checked={empForm.aktif}
                  onChange={(next) => setEmpForm((f) => ({ ...f, aktif: next }))}
                />
              </div>

              <div className="px-6 py-4 bg-[#F4F8FB] border-t border-[#E6EEF5] flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setEmpModalOpen(false)}
                  disabled={savingEmp}
                  className="px-4 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#CBD9E6] rounded-xl"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingEmp}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-[#00A2E8] hover:bg-[#008AC7] rounded-xl disabled:opacity-60"
                >
                  {savingEmp && <Loader2 className="w-4 h-4 animate-spin" />}
                  {empForm.id ? 'Simpan Perubahan' : 'Simpan Karyawan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Employee Confirmation */}
      <ConfirmModal
        open={Boolean(deleteEmpTarget)}
        title="Hapus Karyawan?"
        description={`Karyawan "${deleteEmpTarget?.nama ?? ''}" tidak akan bisa lagi mengakses aplikasi kasir Android.`}
        confirmLabel="Ya, Hapus Karyawan"
        loading={deletingEmp}
        onConfirm={handleConfirmDeleteEmployee}
        onCancel={() => setDeleteEmpTarget(null)}
      />
    </div>
  );
}
