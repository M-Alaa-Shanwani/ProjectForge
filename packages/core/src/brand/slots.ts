/**
 * Find logo slots in the source and render replacements at the original
 * size/format with the right wordmark/mark and light/dark variant.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { deltaE, type OklchColor } from './color.js';
import { globToRegExp, type PathFilter } from '../files/pathFilter.js';
import { backdrop, inkPixels, isStandardSlot, listImages, LOGO_NAME, nameHoldsOldName, oldNameForms, readImage } from './oldLogo.js';
import { TOOLING_FOLDER, type ColorFamily, type OldPalette } from './oldPalette.js';
import {
  readIcoSizes,
  renderLogo,
  variantLogo,
  writeIco,
  wrapSvgLogo,
  type LoadedLogo,
  type LogoFormat,
  type LogoVariant,
} from './logo.js';
import type { RgbaImage } from './keying.js';

export type SlotKind = 'wordmark' | 'mark' | 'og';
export type SlotDecision = 'replace' | 'skip';

export interface LogoSlot {
  sourcePath: string;
  format: LogoFormat;
  width: number;
  height: number;
  icoSizes?: number[];
  viewBox?: string;
  kind: SlotKind;
  variant: LogoVariant;
  background: OklchColor | 'transparent';
  decision: SlotDecision;
  reason: string;
  /** Replacement bytes when decision is replace. */
  content?: Buffer;
  isSvgWrapper?: boolean;
}

export interface SlotFindOptions {
  sourceRoot: string;
  filter: PathFilter;
  oldName?: string;
  aliases?: string[];
  oldPalette: OldPalette;
  /** Force-replace globs (matched against source-relative path). */
  forceSlots?: string[];
  /** Exclude globs. */
  keepImages?: string[];
}

function formatOf(path: string): LogoFormat {
  const ext = extname(path).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'jpeg';
  if (ext === '.svg') return 'svg';
  if (ext === '.ico') return 'ico';
  if (ext === '.webp') return 'webp';
  if (ext === '.gif') return 'gif';
  return 'png';
}

interface ImageInfo {
  width: number;
  height: number;
  rgba?: RgbaImage;
  isWrapper?: boolean;
  viewBox?: string;
  icoSizes?: number[];
}

async function inspectImage(abs: string, format: LogoFormat): Promise<ImageInfo> {
  const rgba = await readImage(abs);
  if (format === 'svg') {
    const svg = readFileSync(abs, 'utf8');
    const isWrapper = /<image[\s>]/i.test(svg) && !/<(?:path|circle|rect|polygon|ellipse|text)[\s>]/i.test(svg);
    // Only the root element's attributes: a width="2" further down is a stroke or a shape.
    const root = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? '';
    const attr = (name: string): string | undefined => new RegExp(`\\s${name}\\s*=\\s*["']([^"']+)["']`, 'i').exec(root)?.[1];
    const viewBox = attr('viewBox');
    const box = viewBox?.trim().split(/[\s,]+/).map(Number) ?? [];
    const px = (v: string | undefined): number => (v && /^\s*[\d.]+(?:px)?\s*$/.test(v) ? parseFloat(v) : 0);
    return { width: px(attr('width')) || box[2] || 256, height: px(attr('height')) || box[3] || 256, rgba, isWrapper, viewBox };
  }
  if (!rgba) throw new Error('cannot decode the image');
  if (format === 'ico') {
    const sizes = readIcoSizes(readFileSync(abs));
    return { width: rgba.width, height: rgba.height, rgba, icoSizes: sizes.length ? sizes : undefined };
  }
  return { width: rgba.width, height: rgba.height, rgba };
}

/** A logo is flat: most of its coloured pixels sit on a brand colour (a photo in warm tones does not). */
export const BRAND_PIXEL_DISTANCE = 12;

export interface InkStats {
  /** Share of coloured pixels that sit on an old brand colour. */
  brandRatio: number;
  /** Share of ink pixels that are coloured at all. */
  chromaticShare: number;
  meanL: number;
  count: number;
}

export function inkStats(pixels: OklchColor[], families: ColorFamily[]): InkStats {
  let chromatic = 0;
  let brand = 0;
  let sumL = 0;
  for (const c of pixels) {
    sumL += c.l;
    if (c.c < 0.04) continue;
    chromatic++;
    if (families.some((f) => deltaE(c, f.center) < BRAND_PIXEL_DISTANCE)) brand++;
  }
  return {
    brandRatio: chromatic ? brand / chromatic : 0,
    chromaticShare: pixels.length ? chromatic / pixels.length : 0,
    meanL: pixels.length ? sumL / pixels.length : 0.5,
    count: pixels.length,
  };
}

function collectImageRefs(sourceRoot: string, filter: PathFilter): Set<string> {
  const refs = new Set<string>();
  const walk = (rel: string): void => {
    const abs = join(sourceRoot, rel);
    let entries;
    try {
      entries = readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = rel ? join(rel, entry.name) : entry.name;
      if (entry.isDirectory()) {
        if (!filter.isExcluded(path, true) && !TOOLING_FOLDER.test(path)) walk(path);
        continue;
      }
      if (!entry.isFile() || filter.isExcluded(path, false)) continue;
      if (!/\.(html?|cshtml|razor|vue|svelte|astro|php|twig|erb|hbs|ejs|tsx?|jsx?|scss|css)$/i.test(entry.name)) continue;
      let text: string;
      try {
        if (statSync(join(sourceRoot, path)).size > 1_000_000) continue;
        text = readFileSync(join(sourceRoot, path), 'utf8');
      } catch {
        continue;
      }
      for (const m of text.matchAll(/(?:href|src)\s*=\s*["']([^"']+\.(?:png|jpe?g|svg|ico|webp|gif))["']/gi)) {
        const ref = m[1]!.replace(/^\.?\/+/, '').replace(/\//g, '\\');
        if (LOGO_NAME.test(ref.split('\\').pop()!)) refs.add(ref.toLowerCase());
      }
      for (const m of text.matchAll(/rel\s*=\s*["'](?:icon|apple-touch-icon)["'][^>]*href\s*=\s*["']([^"']+)["']/gi)) {
        refs.add(m[1]!.replace(/^\.?\/+/, '').replace(/\//g, '\\').toLowerCase());
      }
    }
  };
  walk('');
  return refs;
}

export async function findLogoSlots(options: SlotFindOptions): Promise<LogoSlot[]> {
  const forms = oldNameForms(options.oldName, options.aliases);
  const refs = [...collectImageRefs(options.sourceRoot, options.filter)];
  const families = [options.oldPalette.primary, options.oldPalette.accent].filter(Boolean) as ColorFamily[];
  const force = (options.forceSlots ?? []).map(globToRegExp);
  const keep = (options.keepImages ?? []).map(globToRegExp);
  const slots: LogoSlot[] = [];

  for (const path of listImages(options.sourceRoot, options.filter)) {
    const slashed = path.replace(/\\/g, '/');
    const format = formatOf(path);
    const skipped = (reason: string): LogoSlot => ({
      sourcePath: path, format, width: 0, height: 0, kind: 'mark', variant: 'onLight', background: 'transparent', decision: 'skip', reason,
    });

    const forced = force.some((g) => g.test(slashed));
    const lower = path.toLowerCase();
    const candidate =
      forced ||
      isStandardSlot(path) ||
      LOGO_NAME.test(basename(path)) ||
      nameHoldsOldName(path, forms) ||
      refs.some((ref) => lower === ref || lower.endsWith('\\' + ref));
    if (keep.some((g) => g.test(slashed))) {
      if (candidate) slots.push(skipped('excluded by --keep-image'));
      continue;
    }
    if (!candidate) continue;

    let info: ImageInfo;
    try {
      info = await inspectImage(join(options.sourceRoot, path), format);
    } catch (e) {
      slots.push(skipped(`unreadable: ${(e as Error).message}`));
      continue;
    }

    const aspect = info.width / Math.max(1, info.height);
    const kind: SlotKind = /og-image|social/i.test(basename(path)) ? 'og' : aspect >= 1.6 ? 'wordmark' : 'mark';
    const background = info.rgba ? backdrop(info.rgba) : 'transparent';
    const stats = inkStats(info.rgba ? inkPixels(info.rgba, background) : [], families);
    const onBrandBackdrop = background !== 'transparent' && families.some((f) => deltaE(background, f.center) < BRAND_PIXEL_DISTANCE);
    const mono = stats.count > 0 && stats.chromaticShare < 0.03 && (stats.meanL >= 0.85 || stats.meanL <= 0.3);

    // On an opaque backdrop the backdrop decides; otherwise light ink was drawn for a dark place.
    const variant: LogoVariant =
      background !== 'transparent' ? (background.l < 0.6 ? 'onDark' : 'onLight') : stats.meanL >= 0.7 ? 'onDark' : 'onLight';

    let decision: SlotDecision = 'skip';
    let reason = 'possible logo, not replaced';
    if (forced) {
      decision = 'replace';
      reason = 'forced by --logo-slot';
    } else if (isStandardSlot(path)) {
      decision = 'replace';
      reason = 'standard slot (favicon/touch/og)';
    } else if (onBrandBackdrop || (stats.chromaticShare >= 0.1 && stats.brandRatio >= 0.6)) {
      decision = 'replace';
      reason = 'matches old brand colours';
    } else if (mono) {
      decision = 'replace';
      reason = 'single-colour silhouette';
    }

    slots.push({
      sourcePath: path,
      format,
      width: Math.max(1, Math.round(info.width)),
      height: Math.max(1, Math.round(info.height)),
      icoSizes: info.icoSizes,
      viewBox: info.viewBox,
      kind,
      variant,
      background,
      decision,
      reason,
      isSvgWrapper: info.isWrapper,
    });
  }
  return slots;
}

export interface RenderSlotOptions {
  wordmark: LoadedLogo;
  mark: LoadedLogo;
  /** Mapped background colour when the slot had an opaque backdrop. */
  mapBackground?: (c: OklchColor) => OklchColor;
  /** Where light logos sit in the new project (the new dark brand colour). */
  darkSurface?: OklchColor;
}

export async function renderSlotReplacement(slot: LogoSlot, options: RenderSlotOptions): Promise<Buffer> {
  const logo = slot.kind === 'mark' ? options.mark : options.wordmark;
  const background =
    slot.background === 'transparent' ? 'transparent' : (options.mapBackground?.(slot.background) ?? slot.background);
  // The new backdrop can be lighter or darker than the old one.
  const variant: LogoVariant = background === 'transparent' ? slot.variant : background.l < 0.6 ? 'onDark' : 'onLight';
  const varianted = background === 'transparent' ? variantLogo(logo, variant, options.darkSurface) : variantLogo(logo, variant, background);
  const { width, height } = slot;
  const padding = slot.kind === 'og' ? 0.2 : background === 'transparent' ? 0 : 0.1;

  if (slot.format === 'ico') {
    const sizes = slot.icoSizes?.length ? slot.icoSizes : [16, 32, 48, 64, 128, 256];
    const entries = [];
    for (const s of sizes) {
      entries.push({ width: s, height: s, png: await renderLogo(varianted, { width: s, height: s, format: 'png', background, padding }) });
    }
    return writeIco(entries);
  }
  if (slot.format === 'svg') {
    if (!slot.isSvgWrapper && varianted.svg && background === 'transparent') {
      return Buffer.from(wrapSvgLogo(varianted.svg, width, height), 'utf8');
    }
    // Twice the box, so the embedded picture stays sharp on high-density screens.
    const png = await renderLogo(varianted, { width: width * 2, height: height * 2, format: 'png', background, padding });
    return Buffer.from(wrapSvgLogo(`data:image/png;base64,${png.toString('base64')}`, width, height, true), 'utf8');
  }
  return renderLogo(varianted, { width, height, format: slot.format, background, padding });
}

export async function prepareSlotReplacements(
  slots: LogoSlot[],
  options: RenderSlotOptions,
): Promise<LogoSlot[]> {
  const out: LogoSlot[] = [];
  for (const slot of slots) {
    if (slot.decision !== 'replace') {
      out.push(slot);
      continue;
    }
    try {
      const content = await renderSlotReplacement(slot, options);
      out.push({ ...slot, content });
    } catch (e) {
      out.push({ ...slot, decision: 'skip', reason: `render failed: ${(e as Error).message}` });
    }
  }
  return out;
}
