// Keyless stock-photo search backed by Lorem Picsum (https://picsum.photos).
//
// The render-agent's `stock_photo` tool expects a host-injected search that
// returns `{ url, width, height, provider, alt }[]`; the tool then downloads the
// bytes from `url` (browser fetch, CORS-clean) → `figma.createImage` → IMAGE
// fill. The proper path is the server BFF (`searchStockPhotos`, Pexels/Unsplash
// keys server-side), but that needs a provider key the user doesn't have. Picsum
// is a keyless, CORS-clean source of REAL — but RANDOM — photos: a seeded URL
// (`/seed/<seed>/<w>/<h>`) returns a stable image for a given seed, so the same
// query maps to the same photos across runs.

import type { StockPhotoResult, StockPhotoSearchRequest } from '@repo/ai/agent/render-agent';

type StockPhotoOrientation = StockPhotoSearchRequest['orientation'];

const PICSUM_BASE = 'https://picsum.photos';
const DEFAULT_PER_PAGE = 5;

/** Pixel dimensions per orientation. */
function dimensionsFor(orientation: StockPhotoOrientation | undefined): {
  width: number;
  height: number;
} {
  switch (orientation) {
    case 'portrait':
      return { width: 600, height: 800 };
    case 'square':
      return { width: 600, height: 600 };
    case 'landscape':
    default:
      return { width: 800, height: 600 };
  }
}

/**
 * Stable, URL-safe seed from a query string. A small deterministic hash keeps
 * the same query mapping to the same photos run-to-run (Picsum returns a fixed
 * image per seed). The raw query is folded into the seed too so distinct
 * queries never collide on the hash alone.
 */
function seedFor(query: string, index: number): string {
  let hash = 0;
  for (let i = 0; i < query.length; i++) {
    hash = (hash * 31 + query.charCodeAt(i)) | 0;
  }
  const safe = query.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'photo';
  return `${safe}-${(hash >>> 0).toString(36)}-${index}`;
}

/**
 * Pure Picsum search. Returns `perPage` (default 5) seeded photos for the query,
 * each with a distinct seed (`<query>-<hash>-<i>`) so the tool's `index` param
 * selects different images. Same query → same set of photos.
 */
export function picsumSearch(req: StockPhotoSearchRequest): StockPhotoResult[] {
  const { width, height } = dimensionsFor(req.orientation);
  const count = Math.max(1, req.perPage ?? DEFAULT_PER_PAGE);
  const photos: StockPhotoResult[] = [];
  for (let i = 0; i < count; i++) {
    const seed = seedFor(req.query, i);
    photos.push({
      url: `${PICSUM_BASE}/seed/${encodeURIComponent(seed)}/${width}/${height}`,
      width,
      height,
      provider: 'picsum',
      alt: req.query,
    });
  }
  return photos;
}
