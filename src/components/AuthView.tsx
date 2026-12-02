import { useState, type FormEvent } from 'react';
import { Coffee, Eye, EyeOff, Loader2, Store, Mail, Lock, AlertCircle, CheckCircle2 } from 'lucide-react';
import { getErrorMessage, supabase } from '../lib/supabase';
import coffeeBarInterior from '../assets/images/coffee_bar_interior_1796096032911.jpg';

interface AuthViewProps {
  onAuthSuccess: () => void;
}

export function AuthView({ onAuthSuccess }: AuthViewProps) {
  const [activeTab, setActiveTab] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [namaToko, setNamaToko] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMsg('Mohon isi email dan kata sandi dengan lengkap.');
      return;
    }

    if (activeTab === 'register') {
      if (!namaToko.trim()) {
        setErrorMsg('Mohon masukkan nama kedai atau toko Anda.');
        return;
      }
      if (password.length < 6) {
        setErrorMsg('Kata sandi minimal 6 karakter.');
        return;
      }
    }

    setLoading(true);
    try {
      if (activeTab === 'login') {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        });
        if (error) throw error;

        if (data.user) {
          // Ensure profile exists if user registered earlier when email confirmation was pending
          const { data: existingProfile } = await supabase
            .from('profiles')
            .select('id')
            .eq('id', data.user.id)
            .maybeSingle();

          if (!existingProfile) {
            const fallbackStoreName =
              (data.user.user_metadata?.nama_toko as string | undefined) ||
              trimmedEmail.split('@')[0] ||
              'Kedai Qilo';
            await supabase.from('profiles').upsert({
              id: data.user.id,
              nama_toko: fallbackStoreName,
              owner_pin: '123456',
              updated_at: new Date().toISOString(),
            });
          }
          onAuthSuccess();
        }
      } else {
        const storeName = namaToko.trim();
        const { data, error } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
          options: {
            data: {
              nama_toko: storeName,
            },
          },
        });
        if (error) throw error;

        if (data.user && data.session) {
          const { error: profileError } = await supabase.from('profiles').upsert({
            id: data.user.id,
            nama_toko: storeName,
            owner_pin: '123456',
            updated_at: new Date().toISOString(),
          });
          if (profileError) {
            throw profileError;
          }
          onAuthSuccess();
        } else {
          setInfoMsg(
            'Akun toko berhasil didaftarkan. Silakan cek kotak masuk email Anda untuk konfirmasi sebelum masuk, atau langsung login jika konfirmasi email tidak diwajibkan.'
          );
          setActiveTab('login');
        }
      }
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Terjadi kesalahan autentikasi.');
      if (msg.toLowerCase().includes('invalid login credentials')) {
        setErrorMsg('Email atau kata sandi salah. Silakan periksa kembali.');
      } else if (msg.toLowerCase().includes('already registered')) {
        setErrorMsg('Email ini sudah terdaftar. Silakan masuk melalui tab Masuk.');
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F8FB] flex items-center justify-center p-4 md:p-8">
      <div className="w-full max-w-5xl bg-white border border-[#DCE7F0] rounded-3xl overflow-hidden shadow-sm grid grid-cols-1 lg:grid-cols-12 items-stretch">
        {/* Left Atmospheric Visual Panel */}
        <div className="lg:col-span-5 relative bg-[#0B253C] text-white min-h-[220px] lg:min-h-[620px] flex flex-col justify-between overflow-hidden">
          {!imgFailed ? (
            <img
              src={coffeeBarInterior}
              alt="Suasana kedai kopi modern Qilo POS"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="absolute inset-0 w-full h-full object-cover"
            />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-[#0B253C] via-[#093354] to-[#005B85]" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#061A2B]/90 via-[#082238]/55 to-[#082238]/30" />

          <div className="relative z-10 p-7 md:p-9 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#00A2E8] flex items-center justify-center shadow-sm shrink-0">
              <Coffee className="w-5 h-5 text-white" />
            </div>
            <div>
              <span className="text-lg font-bold tracking-tight text-white block leading-none">
                Qilo POS
              </span>
              <span className="text-xs text-white/80 mt-1 block">Backoffice Web</span>
            </div>
          </div>

          <div className="relative z-10 p-7 md:p-9">
            <h2 className="text-2xl md:text-[28px] font-bold leading-tight text-white text-balance">
              Kendali Penjualan &amp; Stok Kedai dalam Satu Dasbor
            </h2>
            <p className="mt-3 text-sm text-white/85 leading-relaxed max-w-sm">
              Pantau omzet harian, kelola harga menu, serta kontrol stok bahan baku yang tersinkron ke cloud bersama kasir Android Anda.
            </p>
          </div>
        </div>

        {/* Right Form Panel */}
        <div className="lg:col-span-7 p-7 sm:p-10 md:p-12 flex flex-col justify-center">
          <div className="max-w-md w-full mx-auto">
            <div className="mb-7">
              <h1 className="text-2xl font-bold text-[#0F172A] tracking-tight">
                {activeTab === 'login' ? 'Selamat Datang Kembali' : 'Daftarkan Kedai Baru'}
              </h1>
              <p className="mt-1.5 text-sm text-[#475569]">
                {activeTab === 'login'
                  ? 'Masuk dengan akun pemilik untuk mengakses laporan dan inventori.'
                  : 'Buat akun owner Qilo POS dan mulai kelola operasional toko.'}
              </p>
            </div>

            {/* Segmented Tab Switcher */}
            <div
              className="grid grid-cols-2 gap-1 p-1 bg-[#F4F8FB] border border-[#DCE7F0] rounded-xl mb-6"
              role="tablist"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'login'}
                onClick={() => {
                  setActiveTab('login');
                  setErrorMsg(null);
                  setInfoMsg(null);
                }}
                className={`py-2.5 px-3 text-sm font-semibold rounded-lg transition-all whitespace-nowrap ${
                  activeTab === 'login'
                    ? 'bg-white text-[#0077AD] shadow-xs border border-[#DCE7F0]'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Masuk (Login)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'register'}
                onClick={() => {
                  setActiveTab('register');
                  setErrorMsg(null);
                  setInfoMsg(null);
                }}
                className={`py-2.5 px-3 text-sm font-semibold rounded-lg transition-all whitespace-nowrap ${
                  activeTab === 'register'
                    ? 'bg-white text-[#0077AD] shadow-xs border border-[#DCE7F0]'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Daftar Toko Baru
              </button>
            </div>

            {errorMsg && (
              <div className="mb-5 flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{errorMsg}</span>
              </div>
            )}

            {infoMsg && (
              <div className="mb-5 flex items-start gap-2.5 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                <span>{infoMsg}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {activeTab === 'register' && (
                <div>
                  <label htmlFor="nama_toko" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                    Nama Toko / Kedai
                  </label>
                  <div className="relative">
                    <Store className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="nama_toko"
                      type="text"
                      value={namaToko}
                      onChange={(e) => setNamaToko(e.target.value)}
                      placeholder="Contoh: Kopi Senja Roastery"
                      required={activeTab === 'register'}
                      className="w-full pl-10 pr-4 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:bg-white focus:border-[#00A2E8] focus:ring-2 focus:ring-[#00A2E8]/20 transition-all"
                    />
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="email" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                  Email Akun
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="owner@kedaianda.com"
                    required
                    className="w-full pl-10 pr-4 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:bg-white focus:border-[#00A2E8] focus:ring-2 focus:ring-[#00A2E8]/20 transition-all"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="password" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                  Kata Sandi
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={activeTab === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={activeTab === 'register' ? 'Minimal 6 karakter' : 'Masukkan kata sandi'}
                    required
                    className="w-full pl-10 pr-11 py-2.5 bg-[#F4F8FB] border border-[#CBD9E6] rounded-xl text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:bg-white focus:border-[#00A2E8] focus:ring-2 focus:ring-[#00A2E8]/20 transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#64748B] hover:text-[#0077AD] rounded-lg transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full mt-2 inline-flex items-center justify-center gap-2 px-5 py-3 bg-[#00A2E8] hover:bg-[#008AC7] text-white text-sm font-semibold rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00A2E8] focus-visible:ring-offset-2 disabled:opacity-60"
              >
                {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                {activeTab === 'login' ? 'Masuk ke Backoffice' : 'Buat Akun & Masuk'}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
