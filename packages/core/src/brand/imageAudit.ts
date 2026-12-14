/**
 * Pictures that stay in the new project and probably still show the old brand. Two signals: the shape of
 * an old logo, and flat drawing in the old colours. Nothing is edited; the developer looks and decides.
 */
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import sharp from 'sharp';
import { globToRegExp, type PathFilter } from '../files/pathFilter.js';
import { deltaE, fromRgb255, type OklchColor } from './color.js';
import type { RgbaImage } from './keying.js';
import { decodeIco, rasterizeSvg } from './logo.js';
import { backdrop, inkPixels, listImages, nameHoldsOldName, oldNameForms } from './oldLogo.js';
import type { ColorFamily, OldPalette } from './oldPalette.js';
import { BRAND_PIXEL_DISTANCE, inkStats, type LogoSlot } from './slots.js';

export type ImageLevel =
  /** Shape or file name of an old logo. */
  | 'likely'
  /** Flat drawing in the old colours. */
  | 'byEye';

export interface FlaggedImage {
  /** Path in the source; the options below take this one. */
  path: string;
  /** Path in the new project, when it is known. */
  target?: string;
  level: ImageLevel;
  reason: 'logoShape' | 'logoNotReplaced' | 'oldColours' | 'oldName';
  /** Same picture under other paths. */
  copies?: string[];
}

export interface ImageAudit {
  checked: number;
  unreadable: number;
  tooLarge: number;
  flagged: FlaggedImage[];
}

const MAX_BYTES = 2 * 1024 * 1024;
const EDGE = 96;
const CONCURRENCY = 8;
/** Of 64 bits. */
const SAME_SHAPE = 7;
const FLAT = 0.8;
/** Closer than for logo slots, which a file name already vouches for. */
const OWN_COLOUR = 8;
const GRID_W = 9;
const GRID_H = 8;

async function readSmall(bytes: Buffer, path: string): Promise<RgbaImage | undefined> {
  try {
    const ext = extname(path).toLowerCase();
    if (ext === '.svg') return rasterizeSvg(bytes.toString('utf8'), EDGE);
    if (ext === '.ico') return (await decodeIco(bytes)).sort((a, b) => b.width * b.height - a.width * a.height)[0];
    const { data, info } = await sharp(bytes, { limitInputPixels: 100_000_000 })
      .resize(EDGE, EDGE, { fit: 'inside', withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return { width: info.width, height: info.height, data: new Uint8ClampedArray(data) };
  } catch {
    return undefined;
  }
}

interface Shape {
  bits: bigint;
  aspect: number;
}

/** Difference hash of where the ink is, inside its own box: size, colour and margins do not matter. */
function shapeOf(img: RgbaImage, background: OklchColor | 'transparent'): Shape | undefined {
  const { width: w, height: h } = img;
  const ink = new Uint8Array(w * h);
  let left = w, right = -1, top = h, bottom = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (img.data[i + 3]! < 128) continue;
      if (background !== 'transparent' && deltaE(fromRgb255(img.data[i]!, img.data[i + 1]!, img.data[i + 2]!), background) < 12) continue;
      ink[y * w + x] = 1;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  const bw = right - left + 1;
  const bh = bottom - top + 1;
  if (bw < 12 || bh < 8) return undefined;
  const cells: number[] = [];
  for (let gy = 0; gy < GRID_H; gy++) {
    for (let gx = 0; gx < GRID_W; gx++) {
      const x0 = left + Math.floor((gx * bw) / GRID_W);
      const x1 = Math.max(x0 + 1, left + Math.floor(((gx + 1) * bw) / GRID_W));
      const y0 = top + Math.floor((gy * bh) / GRID_H);
      const y1 = Math.max(y0 + 1, top + Math.floor(((gy + 1) * bh) / GRID_H));
      let n = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) n += ink[y * w + x]!;
      cells.push(n / ((x1 - x0) * (y1 - y0)));
    }
  }
  let bits = 0n;
  let set = 0;
  for (let gy = 0; gy < GRID_H; gy++) {
    for (let gx = 0; gx < GRID_W - 1; gx++) {
      const on = cells[gy * GRID_W + gx + 1]! > cells[gy * GRID_W + gx]! + 0.02;
      bits = (bits << 1n) | (on ? 1n : 0n);
      if (on) set++;
    }
  }
  // A filled box or a photo has no outline to compare.
  const filled = cells.reduce((a, b) => a + b, 0) / cells.length;
  return set < 10 || set > 54 || filled > 0.92 ? undefined : { bits, aspect: bw / bh };
}

function sameShape(a: Shape, b: Shape): boolean {
  if (Math.abs(Math.log(a.aspect / b.aspect)) > 0.2) return false;
  let diff = a.bits ^ b.bits;
  let n = 0;
  for (; diff; diff &= diff - 1n) n++;
  return n <= SAME_SHAPE;
}

/** Share of the pixels that its three commonest colours cover. A drawing is near 1, a photo in warm tones is not. */
function flatness(pixels: readonly OklchColor[]): number {
  const bins = new Map<string, { n: number; color: OklchColor }>();
  for (const c of pixels) {
    const a = c.c * Math.cos((c.h * Math.PI) / 180);
    const b = c.c * Math.sin((c.h * Math.PI) / 180);
    const id = `${Math.round(c.l * 25)},${Math.round(a * 25)},${Math.round(b * 25)}`;
    const bin = bins.get(id);
    if (bin) bin.n++;
    else bins.set(id, { n: 1, color: c });
  }
  const top = [...bins.values()].sort((x, y) => y.n - x.n).slice(0, 3);
  return pixels.length ? pixels.filter((c) => top.some((t) => deltaE(c, t.color) < 5)).length / pixels.length : 0;
}

export interface AuditOptions {
  sourceRoot: string;
  filter: PathFilter;
  oldPalette: OldPalette;
  slots: readonly LogoSlot[];
  /** Images the user decided to keep. */
  keepImages?: string[];
  oldName?: string;
  aliases?: string[];
}

export async function auditImages(options: AuditOptions): Promise<ImageAudit> {
  const families = [options.oldPalette.primary, options.oldPalette.accent].filter(Boolean) as ColorFamily[];
  const forms = oldNameForms(options.oldName, options.aliases);
  const keep = (options.keepImages ?? []).map(globToRegExp);
  const key = (p: string): string => p.replace(/\\/g, '/').toLowerCase();
  const replaced = new Set(options.slots.filter((s) => s.content).map((s) => key(s.sourcePath)));
  const audit: ImageAudit = { checked: 0, unreadable: 0, tooLarge: 0, flagged: [] };

  // The outlines of the old logos, taken from the slots that were recognised as one.
  const logoShapes: Shape[] = [];
  for (const slot of options.slots.filter((s) => s.decision === 'replace' && s.reason !== 'standard slot (favicon/touch/og)')) {
    try {
      const img = await readSmall(readFileSync(join(options.sourceRoot, slot.sourcePath)), slot.sourcePath);
      const shape = img && shapeOf(img, backdrop(img));
      if (shape && !logoShapes.some((s) => s.bits === shape.bits && s.aspect === shape.aspect)) logoShapes.push(shape);
    } catch {
      /* unreadable slots are in the brand report */
    }
  }

  const notReplaced = new Set(options.slots.filter((s) => s.decision === 'replace' && !s.content).map((s) => key(s.sourcePath)));
  const byDigest = new Map<string, string[]>();
  for (const path of listImages(options.sourceRoot, options.filter)) {
    if (replaced.has(key(path)) || keep.some((g) => g.test(path.replace(/\\/g, '/')))) continue;
    try {
      if (statSync(join(options.sourceRoot, path)).size > MAX_BYTES) {
        audit.tooLarge++;
        continue;
      }
      const digest = createHash('sha1').update(readFileSync(join(options.sourceRoot, path))).digest('hex');
      const same = byDigest.get(digest);
      if (same) same.push(path);
      else byDigest.set(digest, [path]);
    } catch {
      audit.unreadable++;
    }
  }

  const judge = async (paths: string[]): Promise<void> => {
    const path = paths[0]!;
    const img = await readSmall(readFileSync(join(options.sourceRoot, path)), path);
    if (!img) {
      audit.unreadable += paths.length;
      return;
    }
    audit.checked += paths.length;
    const flag = (level: ImageLevel, reason: FlaggedImage['reason']): void => {
      audit.flagged.push({ path, level, reason, copies: paths.length > 1 ? paths.slice(1) : undefined });
    };
    if (paths.some((p) => notReplaced.has(key(p)))) return flag('likely', 'logoNotReplaced');

    const background = backdrop(img);
    const onBrand = background !== 'transparent' && families.some((f) => deltaE(background, f.center) < BRAND_PIXEL_DISTANCE);
    const pixels = inkPixels(img, background, 2500);
    const stats = inkStats(pixels, families);
    const mono = stats.count > 0 && stats.chromaticShare < 0.03;
    const inBrandColours = onBrand || (stats.chromaticShare >= 0.1 && stats.brandRatio >= 0.4);
    const shape = inBrandColours || mono ? shapeOf(img, background) : undefined;
    if (shape && logoShapes.some((s) => sameShape(s, shape))) return flag('likely', 'logoShape');
    if (paths.some((p) => nameHoldsOldName(basename(p), forms))) return flag('byEye', 'oldName');
    // Coloured pixels only, backdrop included: a white sheet behind a product would look flat.
    const all = inkPixels(img, 'transparent', 2500);
    const coloured = all.filter((c) => c.c >= 0.04);
    const ownColour = coloured.filter((c) => families.some((f) => deltaE(c, f.center) < OWN_COLOUR)).length;
    if (coloured.length >= 40 && coloured.length >= all.length * 0.1 && ownColour >= coloured.length * 0.6 && flatness(coloured) >= FLAT) flag('byEye', 'oldColours');
  };

  const queue = [...byDigest.values()];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let next = queue.pop(); next; next = queue.pop()) await judge(next);
    }),
  );
  audit.flagged.sort((a, b) => (a.level === b.level ? a.path.localeCompare(b.path) : a.level === 'likely' ? -1 : 1));
  return audit;
}
