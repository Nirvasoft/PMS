/**
 * Lightweight Shop Directory constants, search matcher, and offline cache helpers.
 * Kept separate from `shopMapLayout.ts` / `shopMapRouting.ts` so the default Grid/List
 * view of `ShopDirectoryPage` does not eagerly bundle the ~300 KB floor-map engine.
 */

export const SHOP_CATEGORIES = [
  'ATMs',
  'Beauty & Wellness',
  'Dining',
  'Education',
  'Fashion & Accessories',
  'Health/Pharmacy',
  'Services',
  'Sports & Lifestyle',
  'Supermarket',
  'Watches & Jewellery',
  'Other',
] as const;

export interface SearchableShop {
  brandName?: string | null;
  shopNumber?: string | null;
  tradeCategory?: string | null;
  franchiseGroup?: string | null;
  unit?: { unitNumber?: string | null } | null;
}

export function matchesShopQuery(shop: SearchableShop | null | undefined, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    (shop?.brandName || '').toLowerCase().includes(q) ||
    (shop?.shopNumber || '').toLowerCase().includes(q) ||
    (shop?.tradeCategory || '').toLowerCase().includes(q) ||
    (shop?.franchiseGroup || '').toLowerCase().includes(q) ||
    (shop?.unit?.unitNumber || '').toLowerCase().includes(q)
  );
}

const DIRECTORY_CACHE_PREFIX = 'pms_mall_dir_v1:';

function readLocalJson<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeLocalJson(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

export interface CachedDirectoryPayload<TProperty = Record<string, unknown>, TShop = Record<string, unknown>> {
  property?: TProperty | null;
  shops: TShop[];
  updatedAt?: number;
}

export function getCachedDirectory<TProperty = Record<string, unknown>, TShop = Record<string, unknown>>(
  propertyId: string | null | undefined,
): CachedDirectoryPayload<TProperty, TShop> | null {
  if (!propertyId) return null;
  const parsed = readLocalJson<CachedDirectoryPayload<TProperty, TShop>>(
    `${DIRECTORY_CACHE_PREFIX}${propertyId}`,
  );
  return parsed && Array.isArray(parsed.shops) ? parsed : null;
}

export function saveCachedDirectory<TProperty = unknown, TShop = unknown>(
  propertyId: string | null | undefined,
  payload: { property?: TProperty | null; shops: TShop[] },
): void {
  if (!propertyId || !Array.isArray(payload?.shops)) return;
  const existing = getCachedDirectory<TProperty, TShop>(propertyId);
  writeLocalJson(`${DIRECTORY_CACHE_PREFIX}${propertyId}`, {
    property: payload.property ?? existing?.property ?? null,
    shops: payload.shops,
    updatedAt: Date.now(),
  });
}
