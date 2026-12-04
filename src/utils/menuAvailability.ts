import type {
  AddOn,
  BahanBaku,
  Kategori,
  MenuAddOnCrossRef,
  MenuItem,
  Profile,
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
  const isProdukJadi =
    typeof menu.is_produk_jadi === 'boolean'
      ? menu.is_produk_jadi
      : menu.pakai_resep === false;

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
        ao.aktif !== false &&
        ((Boolean(ref.add_on_id) &&
          (ao.id === ref.add_on_id || ao.cloud_id === ref.add_on_id)) ||
          (ref.add_on_local_id !== null &&
            ref.add_on_local_id !== undefined &&
            ao.local_id === ref.add_on_local_id))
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

interface CompactCatalogPayload {
  v: 1;
  s: string;
  g?: string;
  a?: string;
  p?: string;
  pj?: number;
  sv?: number;
  c: string[];
  ao: Array<[string, number]>;
  m: Array<[string, number, number, 0 | 1, number[]?]>;
}

export interface DecodedCatalogSnapshot {
  profile: Profile;
  kategoriList: Kategori[];
  menus: MenuItem[];
  addOns: AddOn[];
  menuAddOns: MenuAddOnCrossRef[];
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function encodeCatalogSnapshot(input: {
  profile: Profile | null;
  kategoriList: Kategori[];
  menus: MenuItem[];
  addOns: AddOn[];
  menuAddOns: MenuAddOnCrossRef[];
  resepMenu: ResepMenu[];
  bahanBaku: Pick<BahanBaku, 'id' | 'cloud_id' | 'local_id' | 'stok'>[];
}): Promise<string> {
  const activeMenus = input.menus.filter((m) => m.aktif !== false);
  const activeAddOns = input.addOns.filter((ao) => ao.aktif !== false);

  const catList: string[] = [];
  const catIdxMap = new Map<string, number>();
  const ensureCatIdx = (name: string) => {
    const clean = name.trim() || 'Umum';
    const existing = catIdxMap.get(clean);
    if (existing !== undefined) return existing;
    const idx = catList.length;
    catList.push(clean);
    catIdxMap.set(clean, idx);
    return idx;
  };

  input.kategoriList.forEach((k) => {
    if (k.nama?.trim()) ensureCatIdx(k.nama);
  });

  const addonIdxMap = new Map<string, number>();
  const aoTuples: Array<[string, number]> = activeAddOns.map((ao, idx) => {
    addonIdxMap.set(ao.id, idx);
    return [ao.nama, Math.max(0, Math.round(Number(ao.harga_tambahan ?? ao.harga ?? 0)))];
  });

  const menuTuples: CompactCatalogPayload['m'] = activeMenus.map((m) => {
    const catIdx = ensureCatIdx(m.kategori || 'Umum');
    const avail = computeMenuAvailability(m, input.resepMenu, input.bahanBaku);
    const linked = getAddOnsForMenu(m, activeAddOns, input.menuAddOns)
      .map((ao) => addonIdxMap.get(ao.id))
      .filter((i): i is number => i !== undefined);

    const tuple: CompactCatalogPayload['m'][number] = [
      m.nama,
      catIdx,
      Math.max(0, Math.round(Number(m.harga_jual ?? 0))),
      avail.isAvailable ? 1 : 0,
    ];
    if (linked.length > 0) tuple.push(linked);
    return tuple;
  });

  const payload: CompactCatalogPayload = {
    v: 1,
    s: input.profile?.nama_toko?.trim() || 'Kedai Qilo',
    ...(input.profile?.tagline_toko?.trim() ? { g: input.profile.tagline_toko.trim() } : {}),
    ...(input.profile?.alamat_toko?.trim() ? { a: input.profile.alamat_toko.trim() } : {}),
    ...(input.profile?.telepon_toko?.trim() ? { p: input.profile.telepon_toko.trim() } : {}),
    ...(input.profile?.pajak_aktif
      ? { pj: Math.max(0, Number(input.profile.pajak_persen ?? 0)) }
      : {}),
    ...(input.profile?.service_aktif
      ? { sv: Math.max(0, Number(input.profile.service_persen ?? 0)) }
      : {}),
    c: catList,
    ao: aoTuples,
    m: menuTuples,
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(payload));
  if (typeof CompressionStream !== 'undefined') {
    try {
      const cs = new CompressionStream('deflate-raw');
      const writer = cs.writable.getWriter();
      await writer.write(jsonBytes);
      await writer.close();
      const compressedBuf = await new Response(cs.readable).arrayBuffer();
      return `z.${bytesToBase64Url(new Uint8Array(compressedBuf))}`;
    } catch {
      // Fall back to plain base64url JSON
    }
  }
  return `j.${bytesToBase64Url(jsonBytes)}`;
}

export async function decodeCatalogSnapshot(
  encoded: string,
  storeId: string
): Promise<DecodedCatalogSnapshot | null> {
  if (!encoded || encoded.length < 3) return null;
  try {
    let jsonStr = '';
    if (encoded.startsWith('z.') && typeof DecompressionStream !== 'undefined') {
      const bytes = base64UrlToBytes(encoded.slice(2));
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      await writer.write(new Uint8Array(bytes));
      await writer.close();
      const decompressedBuf = await new Response(ds.readable).arrayBuffer();
      jsonStr = new TextDecoder().decode(decompressedBuf);
    } else if (encoded.startsWith('j.')) {
      const bytes = base64UrlToBytes(encoded.slice(2));
      jsonStr = new TextDecoder().decode(bytes);
    } else {
      return null;
    }

    const parsed = JSON.parse(jsonStr) as CompactCatalogPayload;
    if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.m)) return null;

    const profile: Profile = {
      id: storeId,
      nama_toko: parsed.s || 'Kedai Qilo',
      tagline_toko: parsed.g ?? null,
      alamat_toko: parsed.a ?? null,
      telepon_toko: parsed.p ?? null,
      pajak_aktif: typeof parsed.pj === 'number' && parsed.pj > 0,
      pajak_persen: typeof parsed.pj === 'number' ? parsed.pj : 0,
      service_aktif: typeof parsed.sv === 'number' && parsed.sv > 0,
      service_persen: typeof parsed.sv === 'number' ? parsed.sv : 0,
      owner_pin: null,
      updated_at: null,
    };

    const kategoriList: Kategori[] = (parsed.c ?? []).map((name, idx) => ({
      id: `snap-cat-${idx}`,
      local_id: idx + 1,
      user_id: storeId,
      nama: name,
      urutan: idx + 1,
    }));

    const addOns: AddOn[] = (parsed.ao ?? []).map(([nama, harga], idx) => ({
      id: `snap-ao-${idx}`,
      local_id: idx + 1,
      user_id: storeId,
      nama,
      harga_tambahan: harga,
      aktif: true,
    }));

    const menus: MenuItem[] = [];
    const menuAddOns: MenuAddOnCrossRef[] = [];

    parsed.m.forEach(([nama, catIdx, harga, avail, linkedAddOnIdxs], idx) => {
      const menuId = `snap-menu-${idx}`;
      const catName = parsed.c?.[catIdx] || 'Umum';
      menus.push({
        id: menuId,
        local_id: idx + 1,
        user_id: storeId,
        nama,
        kategori: catName,
        kategori_local_id: catIdx + 1,
        harga_jual: harga,
        hpp: 0,
        pakai_resep: false,
        has_add_on: Boolean(linkedAddOnIdxs && linkedAddOnIdxs.length > 0),
        is_produk_jadi: true,
        stok_langsung: avail ? 999 : 0,
        stok: avail ? 999 : 0,
        aktif: true,
        updated_at: null,
      });

      (linkedAddOnIdxs ?? []).forEach((aoIdx, refIdx) => {
        const ao = addOns[aoIdx];
        if (!ao) return;
        menuAddOns.push({
          id: `snap-ref-${idx}-${refIdx}`,
          user_id: storeId,
          menu_id: menuId,
          menu_local_id: idx + 1,
          add_on_id: ao.id,
          add_on_local_id: ao.local_id,
        });
      });
    });

    return {
      profile,
      kategoriList,
      menus,
      addOns,
      menuAddOns,
    };
  } catch {
    return null;
  }
}

export const PUBLIC_ONLINE_MENU_SQL = `-- OPSIONAL: Jalankan script ini di Supabase SQL Editor HANYA jika Anda ingin
-- pelanggan tanpa login membaca menu secara live dari database & mengirim pesanan ke hold_orders.
-- Tabel tetap Private-Only RLS; hanya dua fungsi SECURITY DEFINER ini yang diekspos ke publik.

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
      'local_id', m.local_id,
      'user_id', m.user_id,
      'nama', m.nama,
      'kategori_local_id', m.kategori_local_id,
      'harga_jual', m.harga_jual,
      'pakai_resep', m.pakai_resep,
      'has_add_on', m.has_add_on,
      'stok', m.stok,
      'aktif', m.aktif
    ) ORDER BY m.nama
  ), '[]'::jsonb)
  INTO v_menus
  FROM public.menus m
  WHERE m.user_id = p_user_id AND COALESCE(m.aktif, true) = true;

  SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.nama), '[]'::jsonb)
  INTO v_add_ons
  FROM public.add_ons a
  WHERE a.user_id = p_user_id AND COALESCE(a.aktif, true) = true;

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

DROP FUNCTION IF EXISTS public.submit_online_order(uuid, text, text, text, bigint);

CREATE OR REPLACE FUNCTION public.submit_online_order(
  p_user_id uuid,
  p_nama_pelanggan text,
  p_nomor_meja text,
  p_catatan text,
  p_items_json text,
  p_total_estimasi double precision
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid := gen_random_uuid();
  v_local_id bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
    RAISE EXCEPTION 'Toko tidak ditemukan';
  END IF;

  INSERT INTO public.hold_orders (
    id, cloud_id, local_id, user_id,
    nama_pelanggan, nomor_meja, catatan, items_json,
    total_estimasi, waktu_simpan, updated_at
  ) VALUES (
    v_id, v_id, v_local_id, p_user_id,
    COALESCE(NULLIF(trim(p_nama_pelanggan), ''), 'Pelanggan Online'),
    COALESCE(NULLIF(trim(p_nomor_meja), ''), 'Online'),
    NULLIF(trim(p_catatan), ''),
    p_items_json,
    GREATEST(0, COALESCE(p_total_estimasi, 0)),
    v_local_id,
    now()
  );

  RETURN jsonb_build_object('id', v_id, 'local_id', v_local_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_online_order(uuid, text, text, text, text, double precision) TO anon, authenticated;
`;
