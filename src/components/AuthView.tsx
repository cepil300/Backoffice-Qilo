import { useState, type FormEvent } from 'react';
import { Coffee, Eye, EyeOff, Loader2, Lock, User, AlertCircle } from 'lucide-react';
import { getErrorMessage, supabase } from '../lib/supabase';
import coffeeBarInterior from '../assets/images/coffee_bar_interior_1796096032911.jpg';

interface AuthViewProps {
  onAuthSuccess: () => void;
}

function extractEmailFromRpcResult(data: unknown): string | null {
  if (typeof data === 'string' && data.includes('@')) {
    return data.trim();
  }
  if (Array.isArray(data) && data.length > 0) {
    return extractEmailFromRpcResult(data[0]);
  }
  if (data && typeof data === 'object') {
    const obj = data as { email?: unknown };
    if (typeof obj.email === 'string' && obj.email.includes('@')) {
      return obj.email.trim();
    }
  }
  return null;
}

function escapeIlikePattern(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

async function resolveLoginEmail(identifier: string): Promise<string> {
  const trimmed = identifier.trim();
  if (trimmed.includes('@')) {
    return trimmed;
  }

  // 1. Try optional SECURITY DEFINER RPC (works even when profiles table uses Private-Only RLS)
  const rpcNames = ['get_email_by_username', 'resolve_email_by_username'];
  for (const fnName of rpcNames) {
    const { data, error } = await supabase.rpc(fnName, { p_username: trimmed });
    if (!error) {
      const resolved = extractEmailFromRpcResult(data);
      if (resolved) return resolved;
      throw new Error('Username tidak ditemukan. Periksa kembali username atau masuk dengan email.');
    }
    const isMissingFn =
      error.code === 'PGRST202' ||
      error.message?.toLowerCase().includes('could not find the function');
    if (!isMissingFn) {
      // Fall through to direct table query if RPC exists but failed differently
      break;
    }
  }

  // 2. Fallback to direct query on profiles.username -> profiles.email
  const { data: exactRow, error: exactErr } = await supabase
    .from('profiles')
    .select('email')
    .eq('username', trimmed)
    .maybeSingle();

  if (exactErr) {
    const msg = exactErr.message?.toLowerCase() ?? '';
    if (exactErr.code === '42501' || msg.includes('permission') || msg.includes('rls')) {
      throw new Error(
        'Lookup username belum diizinkan oleh kebijakan database. Silakan masuk menggunakan email akun Anda.'
      );
    }
    throw exactErr;
  }

  if (exactRow?.email && typeof exactRow.email === 'string' && exactRow.email.trim()) {
    return exactRow.email.trim();
  }

  const { data: ilikeRows, error: ilikeErr } = await supabase
    .from('profiles')
    .select('email')
    .ilike('username', escapeIlikePattern(trimmed))
    .limit(1);

  if (ilikeErr) {
    throw ilikeErr;
  }

  const matchedEmail = ilikeRows?.[0]?.email;
  if (typeof matchedEmail === 'string' && matchedEmail.trim()) {
    return matchedEmail.trim();
  }

  if (exactRow || (ilikeRows && ilikeRows.length > 0)) {
    throw new Error(
      'Username ditemukan, tetapi belum memiliki email terhubung. Silakan masuk menggunakan email.'
    );
  }

  throw new Error(
    'Username tidak ditemukan. Pastikan username benar atau masuk menggunakan email akun Anda.'
  );
}

export function AuthView({ onAuthSuccess }: AuthViewProps) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const trimmedIdentifier = identifier.trim();
    if (!trimmedIdentifier || !password) {
      setErrorMsg('Mohon isi username/email dan kata sandi dengan lengkap.');
      return;
    }

    setLoading(true);
    try {
      const loginEmail = await resolveLoginEmail(trimmedIdentifier);

      const { data, error } = await supabase.auth.signInWithPassword({
        email: loginEmail,
        password,
      });
      if (error) throw error;

      if (data.user) {
        const { data: existingProfile } = await supabase
          .from('profiles')
          .select('id, email')
          .eq('id', data.user.id)
          .maybeSingle();

        if (!existingProfile) {
          const fallbackStoreName =
            (data.user.user_metadata?.nama_toko as string | undefined) ||
            loginEmail.split('@')[0] ||
            'Kedai Qilo';
          await supabase.from('profiles').upsert({
            id: data.user.id,
            email: data.user.email ?? loginEmail,
            ...(trimmedIdentifier.includes('@') ? {} : { username: trimmedIdentifier }),
            nama_toko: fallbackStoreName,
            owner_pin: '123456',
            updated_at: new Date().toISOString(),
          });
        } else if (!existingProfile.email && data.user.email) {
          await supabase
            .from('profiles')
            .update({ email: data.user.email, updated_at: new Date().toISOString() })
            .eq('id', data.user.id);
        }
        onAuthSuccess();
      }
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Terjadi kesalahan autentikasi.');
      if (msg.toLowerCase().includes('invalid login credentials')) {
        setErrorMsg('Username/email atau kata sandi salah. Silakan periksa kembali.');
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
                Selamat Datang Kembali
              </h1>
              <p className="mt-1.5 text-sm text-[#475569]">
                Masuk menggunakan username atau email akun pemilik untuk mengakses laporan dan inventori.
              </p>
            </div>

            {errorMsg && (
              <div className="mb-5 flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="login-identifier" className="block text-sm font-medium text-[#0F172A] mb-1.5">
                  Username atau Email
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-identifier"
                    type="text"
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="Contoh: owner_kedai atau owner@kedaianda.com"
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
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Masukkan kata sandi"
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
                Masuk ke Backoffice
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
