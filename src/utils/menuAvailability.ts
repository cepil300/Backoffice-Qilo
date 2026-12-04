import type {
  AddOn,
  BahanBaku,
  MenuAddOnCrossRef,
  MenuItem,
  ResepMenu,
} from '../lib/supabase';

export interface MenuAvailabilityInfo {
  isRacikan: boolean;
  isAvailable: boolean;
  availablePortions: number;
  hasRecipe: boolean;
}

export function getRecipesForMenu(menu: MenuItem, resepMenu: ResepMenu[]): ResepMenu[] {
  return resepMenu.filter(
    (r) =>
      r.menu_id === menu.id ||
      (Boolean(menu.cloud_id) && r.menu_id === menu.cloud_id) ||
      (menu.local_id !== null &&
        menu.local_id !== undefined &&
        r.menu_local_id === menu.local_id)
  );
}

export function findBahanForRecipe(
  recipe: {
    bahan_id?: string | null;
    bahan_baku_id?: string | null;
    bahan_local_id?: number | null;
    bahan_baku_local_id?: number | null;
  },
  bahanBaku: Pick<BahanBaku, 'id' | 'cloud_id' | 'local_id' | 'stok'>[]
) {
  return bahanBaku.find(
    (item) =>
      (Boolean(recipe.bahan_id) &&
        (item.id === recipe.bahan_id || item.cloud_id === recipe.bahan_id)) ||
      (Boolean(recipe.bahan_baku_id) &&
        (item.id === recipe.bahan_baku_id || item.cloud_id === recipe.bahan_baku_id)) ||
      (recipe.bahan_local_id !== null &&
        recipe.bahan_local_id !== undefined &&
        item.local_id === recipe.bahan_local_id) ||
      (recipe.bahan_baku_local_id !== null &&
        recipe.bahan_baku_local_id !== undefined &&
        item.local_id === recipe.bahan_baku_local_id)
  );
}

export function computeMenuAvailability(
  menu: MenuItem,
  resepMenu: ResepMenu[],
  bahanBaku: Pick<BahanBaku, 'id' | 'cloud_id' | 'local_id' | 'stok'>[]
): MenuAvailabilityInfo {
  const isProdukJadi = Boolean(menu.is_produk_jadi);
  if (isProdukJadi) {
    const stok = Math.max(0, Math.floor(Number(menu.stok_langsung ?? menu.stok ?? 0)));
    return {
      isRacikan: false,
      isAvailable: stok > 0,
      availablePortions: stok,
      hasRecipe: false,
    };
  }

  const linkedRecipes = getRecipesForMenu(menu, resepMenu);
  if (linkedRecipes.length === 0) {
    return {
      isRacikan: true,
      isAvailable: true,
      availablePortions: 0,
      hasRecipe: false,
    };
  }

  const aggregated = new Map<string, { stok: number; totalQty: number }>();
  let matchedAny = false;

  for (const r of linkedRecipes) {
    const qty = Number(r.jumlah ?? r.jumlah_pakai ?? r.takaran ?? 0);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const bahan = findBahanForRecipe(r, bahanBaku);
    if (!bahan) continue;
    matchedAny = true;
    const prev = aggregated.get(bahan.id);
    if (prev) {
      prev.totalQty += qty;
    } else {
      aggregated.set(bahan.id, { stok: Number(bahan.stok ?? 0), totalQty: qty });
    }
  }

  if (!matchedAny || aggregated.size === 0) {
    return {
      isRacikan: true,
      isAvailable: true,
      availablePortions: 0,
      hasRecipe: false,
    };
  }

  let minPortions = Infinity;
  for (const { stok, totalQty } of aggregated.values()) {
    const p = stok > 0 && totalQty > 0 ? Math.floor(stok / totalQty) : 0;
    if (p < minPortions) minPortions = p;
  }

  const availablePortions = Number.isFinite(minPortions) ? Math.max(0, minPortions) : 0;
  return {
    isRacikan: true,
    isAvailable: availablePortions > 0,
    availablePortions,
    hasRecipe: true,
  };
}

export function getAddOnsForMenu(
  menu: MenuItem,
  addOns: AddOn[],
  menuAddOns: MenuAddOnCrossRef[]
): AddOn[] {
  const refs = menuAddOns.filter(
    (ref) =>
      ref.menu_id === menu.id ||
      (Boolean(menu.cloud_id) && ref.menu_id === menu.cloud_id) ||
      (menu.local_id !== null &&
        menu.local_id !== undefined &&
        ref.menu_local_id === menu.local_id)
  );

  const resolved: AddOn[] = [];
  const seen = new Set<string>();

  for (const ref of refs) {
    const matched = addOns.find(
      (ao) =>
        (Boolean(ref.add_on_id) && (ao.id === ref.add_on_id || ao.cloud_id === ref.add_on_id)) ||
        (ref.add_on_local_id !== null &&
          ref.add_on_local_id !== undefined &&
          ao.local_id === ref.add_on_local_id)
    );
    if (matched && !seen.has(matched.id)) {
      seen.add(matched.id);
      resolved.push(matched);
    }
  }

  return resolved;
}

export function normalizeWhatsappPhone(rawPhone: string | null | undefined): string | null {
  if (!rawPhone) return null;
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length < 8) return null;
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

export const PUBLIC_ONLINE_MENU_SQL = `-- Jalankan script ini sekali di Supabase SQL Editor agar pelanggan eksternal (tanpa login)
-- dapat membaca katalog menu publik dan mengirim pesanan langsung ke antrean kasir.
-- Data sensitif seperti PIN Owner, HPP, dan transaksi tetap terlindungi oleh RLS.

CREATE OR REPLACE FUNCTION public.get_public_online_menu(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile jsonb;
  v_kategori jsonb;
  v_menus jsonb;
  v_add_ons jsonb;
  v_menu_add_ons jsonb;
  v_resep_menu jsonb;
  v_bahan_baku jsonb;
BEGIN
  SELECT jsonb_build_object(
    'id', p.id,
    'nama_toko', p.nama_toko,
    'tagline_toko', p.tagline_toko,
    'alamat_toko', p.alamat_toko,
    'telepon_toko', p.telepon_toko,
    'pajak_aktif', COALESCE(p.pajak_aktif, false),
    'pajak_persen', COALESCE(p.pajak_persen, 0),
    'service_aktif', COALESCE(p.service_aktif, false),
    'service_persen', COALESCE(p.service_persen, 0)
  )
  INTO v_profile
  FROM public.profiles p
  WHERE p.id = p_user_id;

  IF v_profile IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(k) ORDER BY COALESCE(k.urutan, 9999), k.nama), '[]'::jsonb)
  INTO v_kategori
  FROM public.kategori k
  WHERE k.user_id = p_user_id;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', m.id,
      'cloud_id', m.cloud_id,
      'local_id', m.local_id,
      'user_id', m.user_id,
      'nama', m.nama,
      'kategori', m.kategori,
      'kategori_id', m.kategori_id,
      'kategori_local_id', m.kategori_local_id,
      'harga_jual', m.harga_jual,
      'pakai_resep', m.pakai_resep,
      'has_add_on', m.has_add_on,
      'is_produk_jadi', m.is_produk_jadi,
      'stok_langsung', m.stok_langsung
    ) ORDER BY m.nama
  ), '[]'::jsonb)
  INTO v_menus
  FROM public.menus m
  WHERE m.user_id = p_user_id;

  SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.nama), '[]'::jsonb)
  INTO v_add_ons
  FROM public.add_ons a
  WHERE a.user_id = p_user_id;

  SELECT COALESCE(jsonb_agg(to_jsonb(ma)), '[]'::jsonb)
  INTO v_menu_add_ons
  FROM public.menu_add_on_cross_ref ma
  WHERE ma.user_id = p_user_id;

  SELECT COALESCE(jsonb_agg(to_jsonb(rm)), '[]'::jsonb)
  INTO v_resep_menu
  FROM public.resep_menu rm
  WHERE rm.user_id = p_user_id;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', b.id,
      'cloud_id', b.cloud_id,
      'local_id', b.local_id,
      'stok', b.stok
    )
  ), '[]'::jsonb)
  INTO v_bahan_baku
  FROM public.bahan_baku b
  WHERE b.user_id = p_user_id;

  RETURN jsonb_build_object(
    'profile', v_profile,
    'kategori', v_kategori,
    'menus', v_menus,
    'add_ons', v_add_ons,
    'menu_add_ons', v_menu_add_ons,
    'resep_menu', v_resep_menu,
    'bahan_baku', v_bahan_baku
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_online_menu(uuid) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.submit_online_order(
  p_user_id uuid,
  p_nama_pelanggan text,
  p_nomor_meja text,
  p_items_json text,
  p_total_estimasi bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id text := gen_random_uuid()::text;
  v_local_id bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
    RAISE EXCEPTION 'Toko tidak ditemukan';
  END IF;

  INSERT INTO public.hold_orders (
    id, cloud_id, local_id, user_id,
    nama_pelanggan, nomor_meja, items_json,
    total_estimasi, waktu_simpan, status, updated_at
  ) VALUES (
    v_id, v_id, v_local_id, p_user_id,
    COALESCE(NULLIF(trim(p_nama_pelanggan), ''), 'Pelanggan Online'),
    COALESCE(NULLIF(trim(p_nomor_meja), ''), 'Online'),
    p_items_json,
    GREATEST(0, COALESCE(p_total_estimasi, 0)),
    v_local_id,
    'ONLINE_ORDER',
    now()
  );

  RETURN jsonb_build_object('id', v_id, 'local_id', v_local_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_online_order(uuid, text, text, text, bigint) TO anon, authenticated;
`;
