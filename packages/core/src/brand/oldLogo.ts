/**
 * The old logos of the source: which image files may hold one, and the colours they are drawn in.
 * Logos decide the old palette, because code also carries colours of libraries and illustrations.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type { PathFilter } from '../files/pathFilter.js';
import { buildNameForms } from '../naming/nameForms.js';
import { deltaE, fromRgb255, toHex, type OklchColor } from './color.js';
import { sampleBackground, type RgbaImage } from './keying.js';
import { bufferToRgba, decodeIco, rasterizeSvg } from './logo.js';
import { TOOLING_FOLDER } from './oldPalette.js';

export const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.svg']);
/** Whole words only for the short ones: "mark" must not match "bookmark". */
export const LOGO_NAME =
  /logo|favicon|apple-touch|touch-icon|og-image|social-(?:card|image|share)|preloader|splash|signature|(?:^|[-_. ])(?:brand|mark)(?=[-_. \d]|$)/i;
const STANDARD_NAME = /^(?:favicon\.ico|apple-touch-icon\.png|og-image\..+)$/i;
/** Larger files are photos, not logos. */
const MAX_LOGO_BYTES = 2 * 1024 * 1024;

export const isStandardSlot = (path: string): boolean => STANDARD_NAME.test(basename(path));

export function oldNameForms(oldName?: string, aliases: readonly string[] = []): string[] {
  const names = [...(oldName ? [oldName] : []), ...aliases];
  return [...new Set(names.flatMap((n) => Object.values(buildNameForms(n))).map((f) => f.toLowerCase()))].filter((f) => f.length >= 3);
}

export const nameHoldsOldName = (path: string, forms: readonly string[]): boolean => {
  const base = basename(path).toLowerCase();
  return forms.some((f) => base.includes(f));
};

/** Any supported image as pixels; undefined when it cannot be decoded. */
export async function readImage(absolute: string): Promise<RgbaImage | undefined> {
  try {
    const bytes = readFileSync(absolute);
    const ext = extname(absolute).toLowerCase();
    if (ext === '.svg') return rasterizeSvg(bytes.toString('utf8'), 256);
    if (ext === '.ico') {
      const images = await decodeIco(bytes);
      return images.sort((a, b) => b.width * b.height - a.width * a.height)[0];
    }
    return await bufferToRgba(bytes);
  } catch {
    return undefined;
  }
}

/** Colour of an opaque backdrop, or 'transparent' when a corner is see-through or the corners differ. */
export function backdrop(img: RgbaImage): OklchColor | 'transparent' {
  const { width: w, height: h } = img;
  const corners: OklchColor[] = [];
  for (const [x, y] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]] as const) {
    const i = (y * w + x) * 4;
    if (img.data[i + 3]! < 200) return 'transparent';
    corners.push(fromRgb255(img.data[i]!, img.data[i + 1]!, img.data[i + 2]!));
  }
  if (corners.some((c) => deltaE(c, corners[0]!) > 12)) return 'transparent';
  return sampleBackground(img);
}

/** Visible pixels that are not backdrop (sampled). */
export function inkPixels(img: RgbaImage, background: OklchColor | 'transparent', max = 4000): OklchColor[] {
  const total = img.width * img.height;
  const stride = Math.max(1, Math.floor(total / max));
  const out: OklchColor[] = [];
  for (let i = 0; i < total; i += stride) {
    if (img.data[i * 4 + 3]! < 128) continue;
    const c = fromRgb255(img.data[i * 4]!, img.data[i * 4 + 1]!, img.data[i * 4 + 2]!);
    if (background !== 'transparent' && deltaE(c, background) < 12) continue;
    out.push(c);
  }
  return out;
}

/** Image files under the source, without excluded folders and assistant tooling. */
export function listImages(sourceRoot: string, filter: PathFilter): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    let entries;
    try {
      entries = readdirSync(join(sourceRoot, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = rel ? join(rel, entry.name) : entry.name;
      if (entry.isDirectory()) {
        if (!filter.isExcluded(path, true) && !TOOLING_FOLDER.test(path)) walk(path);
      } else if (entry.isFile() && IMAGE_EXT.has(extname(entry.name).toLowerCase()) && !filter.isExcluded(path, false)) out.push(path);
    }
  };
  walk('');
  return out;
}

/**
 * Colours of the old logos, weighted: every distinct image has one vote (more for a standard favicon /
 * touch / social image), shared between its colours by area. Images that carry the old name are the
 * brand for certain: when there are any, the logos of libraries and templates around them have no vote.
 */
export async function collectOldLogoInks(options: {
  sourceRoot: string;
  filter: PathFilter;
  oldName?: string;
  aliases?: string[];
}): Promise<Array<{ color: OklchColor; weight: number }>> {
  const forms = oldNameForms(options.oldName, options.aliases);
  const seen = new Set<string>();
  const own = new Map<string, { color: OklchColor; weight: number }>();
  const generic = new Map<string, { color: OklchColor; weight: number }>();

  for (const path of listImages(options.sourceRoot, options.filter)) {
    const ownName = nameHoldsOldName(path, forms);
    if (!ownName && !LOGO_NAME.test(basename(path))) continue;
    const absolute = join(options.sourceRoot, path);
    let bytes: Buffer;
    try {
      if (statSync(absolute).size > MAX_LOGO_BYTES) continue;
      bytes = readFileSync(absolute);
    } catch {
      continue;
    }
    const digest = createHash('sha1').update(bytes).digest('hex');
    if (seen.has(digest)) continue;
    seen.add(digest);

    const img = await readImage(absolute);
    if (!img) continue;
    const background = backdrop(img);
    // A coloured backdrop (app icon) is a brand colour itself; a white one is not ink.
    const pixels = inkPixels(img, background !== 'transparent' && background.c >= 0.04 ? 'transparent' : background, 2000);
    const chromatic = pixels.filter((c) => c.c >= 0.04 && c.l >= 0.15 && c.l <= 0.95);
    if (chromatic.length < pixels.length * 0.03 || chromatic.length < 10) continue;

    // A JPEG with the old name is as likely a banner photo, so it cannot outvote the logos.
    const inks = ownName && !/.jpe?g$/i.test(path) ? own : generic;
    const vote = ownName || isStandardSlot(path) ? 3 : 1;
    for (const c of chromatic) {
      const key = toHex(c);
      const entry = inks.get(key);
      const weight = vote / chromatic.length;
      if (entry) entry.weight += weight;
      else inks.set(key, { color: c, weight });
    }
  }
  return [...(own.size ? own : generic).values()];
}
