import { computeImageHash } from '@repo/shared';
import artCobaltUrl from '@/assets/img/welcome/art-cobalt.webp?url';
import artSmokeUrl from '@/assets/img/welcome/art-smoke.webp?url';
import lumenPricingUrl from '@/assets/img/welcome/lumen-pricing.webp?url';

/** The real images the welcome canvas shows, packed into its `.crystal` bundle. */
export const WELCOME_IMAGE_URLS = {
  artCobalt: artCobaltUrl,
  artSmoke: artSmokeUrl,
  lumenPricing: lumenPricingUrl,
} as const;

export type WelcomeImageName = keyof typeof WELCOME_IMAGE_URLS;
export type WelcomeImages = Readonly<Record<WelcomeImageName, Uint8Array>>;
/** Each image's key in the file: its content hash, as the editor keys every image. */
export type WelcomeImageKeys = Readonly<Record<WelcomeImageName, string>>;

const NAMES = Object.keys(WELCOME_IMAGE_URLS) as WelcomeImageName[];

async function bytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok)
    throw new Error(`Welcome image ${url} failed: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

export async function loadWelcomeImages(): Promise<WelcomeImages> {
  const loaded = await Promise.all(
    NAMES.map((name) => bytes(WELCOME_IMAGE_URLS[name])),
  );
  return Object.fromEntries(
    NAMES.map((name, i) => [name, loaded[i]]),
  ) as unknown as WelcomeImages;
}

export function welcomeImageKeys(images: WelcomeImages): WelcomeImageKeys {
  return Object.fromEntries(
    NAMES.map((name) => [name, computeImageHash(images[name])]),
  ) as unknown as WelcomeImageKeys;
}
