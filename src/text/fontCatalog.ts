import type { FontSource, OflFontPreset } from '../types.js';

/**
 * Curated list of 3D-print & laser-cutting friendly SIL Open Font License 1.1 (OFL-1.1)
 * Google Fonts. No private CDN URLs are hardcoded — load custom `.ttf` / `.otf` buffers
 * directly from disk, user uploads, your own CDN, or Google Fonts.
 */
export const RECOMMENDED_OFL_FONTS: readonly OflFontPreset[] = [
  {
    id: 'fredoka-bold',
    name: 'Fredoka Bold',
    family: 'Fredoka',
    category: 'rounded-friendly',
    isScript: false,
    license: 'OFL-1.1',
    googleFontsUrl: 'https://fonts.google.com/specimen/Fredoka',
  },
  {
    id: 'montserrat-bold',
    name: 'Montserrat Bold',
    family: 'Montserrat',
    category: 'bold-display',
    isScript: false,
    license: 'OFL-1.1',
    googleFontsUrl: 'https://fonts.google.com/specimen/Montserrat',
  },
  {
    id: 'oswald-bold',
    name: 'Oswald Bold',
    family: 'Oswald',
    category: 'bold-display',
    isScript: false,
    license: 'OFL-1.1',
    googleFontsUrl: 'https://fonts.google.com/specimen/Oswald',
  },
  {
    id: 'archivo-black',
    name: 'Archivo Black',
    family: 'Archivo Black',
    category: 'bold-display',
    isScript: false,
    license: 'OFL-1.1',
    googleFontsUrl: 'https://fonts.google.com/specimen/Archivo+Black',
  },
  {
    id: 'bebas-neue',
    name: 'Bebas Neue',
    family: 'Bebas Neue',
    category: 'bold-display',
    isScript: false,
    license: 'OFL-1.1',
    googleFontsUrl: 'https://fonts.google.com/specimen/Bebas+Neue',
  },
  {
    id: 'nunito-extrabold',
    name: 'Nunito ExtraBold',
    family: 'Nunito',
    category: 'rounded-friendly',
    isScript: false,
    license: 'OFL-1.1',
    googleFontsUrl: 'https://fonts.google.com/specimen/Nunito',
  },
  {
    id: 'baloo2-bold',
    name: 'Baloo 2 Bold',
    family: 'Baloo 2',
    category: 'rounded-friendly',
    isScript: false,
    license: 'OFL-1.1',
    googleFontsUrl: 'https://fonts.google.com/specimen/Baloo+2',
  },
  {
    id: 'pacifico',
    name: 'Pacifico',
    family: 'Pacifico',
    category: 'script-cursive',
    isScript: true,
    license: 'OFL-1.1',
    googleFontsUrl: 'https://fonts.google.com/specimen/Pacifico',
  },
  {
    id: 'lobster',
    name: 'Lobster',
    family: 'Lobster',
    category: 'script-cursive',
    isScript: true,
    license: 'OFL-1.1',
    googleFontsUrl: 'https://fonts.google.com/specimen/Lobster',
  },
  {
    id: 'dancing-script-bold',
    name: 'Dancing Script Bold',
    family: 'Dancing Script',
    category: 'script-cursive',
    isScript: true,
    license: 'OFL-1.1',
    googleFontsUrl: 'https://fonts.google.com/specimen/Dancing+Script',
  },
  {
    id: 'orbitron-bold',
    name: 'Orbitron Bold',
    family: 'Orbitron',
    category: 'technical-playful',
    isScript: false,
    license: 'OFL-1.1',
    googleFontsUrl: 'https://fonts.google.com/specimen/Orbitron',
  },
  {
    id: 'press-start-2p',
    name: 'Press Start 2P',
    family: 'Press Start 2P',
    category: 'technical-playful',
    isScript: false,
    license: 'OFL-1.1',
    googleFontsUrl: 'https://fonts.google.com/specimen/Press+Start+2P',
  },
];

export function getRecommendedFontById(id: string): OflFontPreset | undefined {
  return RECOMMENDED_OFL_FONTS.find((f) => f.id === id);
}

/**
 * Normalizes any `ArrayBuffer` or `ArrayBufferView` (e.g. Node `Buffer`, `Uint8Array`)
 * into a clean standalone `ArrayBuffer` suitable for `opentype.parse()`.
 */
export function normalizeFontSource(source: FontSource): ArrayBuffer {
  if (source instanceof ArrayBuffer) {
    return source;
  }
  const bytes = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Fetches a `.ttf` / `.otf` font from any user-supplied URL (browser or Node 18+).
 */
export async function loadFontFromUrl(
  url: string,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<ArrayBuffer> {
  if (typeof fetchImpl !== 'function') {
    throw new Error('No fetch implementation available to load font URL.');
  }
  const res = await fetchImpl(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch font from "${url}": HTTP ${res.status} ${res.statusText}`);
  }
  return res.arrayBuffer();
}
