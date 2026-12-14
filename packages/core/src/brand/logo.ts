/**
 * Load SVG / raster logos, produce light/dark variants, render to size/format,
 * read/write multi-size ICO (PNG-in-ICO), and wrap SVG around a PNG.
 */
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';
import { contrast, deltaE, findColorLiterals, fromHex, fromRgb255, toHex, type OklchColor } from './color.js';
import { despeckle, keyLogoRaster, trimTransparent, type RgbaImage } from './keying.js';

export type LogoFormat = 'png' | 'jpeg' | 'webp' | 'gif' | 'ico' | 'svg';

export interface LoadedLogo {
  /** Original SVG text when the source was SVG. */
  svg?: string;
  /** Keyed / trimmed raster master (RGBA). */
  raster: RgbaImage;
  /** Exact ink colours (from SVG fills or keying). */
  inks: OklchColor[];
  sourceFormat: LogoFormat;
  rasterWarned: boolean;
}

export type LogoVariant = 'onLight' | 'onDark' | 'mono-light' | 'mono-dark';

const DARK_SURFACE = fromHex('#0a0a0a');
const LIGHT_INK = fromHex('#FAFAFA');

function formatFromPath(path: string): LogoFormat {
  const ext = extname(path).toLowerCase().replace('.', '');
  if (ext === 'jpg' || ext === 'jpeg') return 'jpeg';
  if (ext === 'svg') return 'svg';
  if (ext === 'ico') return 'ico';
  if (ext === 'webp') return 'webp';
  if (ext === 'gif') return 'gif';
  return 'png';
}

export async function bufferToRgba(buffer: Buffer): Promise<RgbaImage> {
  const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8ClampedArray(data) };
}

export async function rgbaToPng(img: RgbaImage): Promise<Buffer> {
  return sharp(Buffer.from(img.data), { raw: { width: img.width, height: img.height, channels: 4 } })
    .png()
    .toBuffer();
}

export function rasterizeSvg(svg: string, width?: number, height?: number): RgbaImage {
  const resvg = new Resvg(svg, {
    fitTo: width
      ? { mode: 'width', value: width }
      : height
        ? { mode: 'height', value: height }
        : { mode: 'original' },
  });
  const rendered = resvg.render();
  const pixels = rendered.pixels; // RGBA
  return {
    width: rendered.width,
    height: rendered.height,
    data: new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength),
  };
}

function extractSvgInks(svg: string): OklchColor[] {
  // Background-free by nature, so whites and blacks are real inks (they matter for the dark variant).
  const inks: OklchColor[] = [];
  const seen = new Set<string>();
  for (const lit of findColorLiterals(svg, { allowShortHex: true })) {
    const hex = toHex(lit.color);
    if (seen.has(hex)) continue;
    seen.add(hex);
    inks.push(lit.color);
  }
  // Also bare fill="..." without # that culori might miss — already covered by findColorLiterals for hex/rgb
  return inks;
}

export async function loadLogo(path: string): Promise<LoadedLogo> {
  const bytes = readFileSync(path);
  const sourceFormat = formatFromPath(path);

  if (sourceFormat === 'svg') {
    const svg = bytes.toString('utf8');
    const raster = trimTransparent(rasterizeSvg(svg));
    const inks = extractSvgInks(svg);
    return { svg, raster, inks: inks.length ? inks : keyLogoRaster(raster).inks, sourceFormat, rasterWarned: false };
  }

  if (sourceFormat === 'ico') {
    const rgba = (await decodeIco(bytes)).sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (!rgba) throw new Error(`Empty ICO: ${path}`);
    const keyed = keyLogoRaster(rgba);
    return { raster: keyed.image, inks: keyed.inks, sourceFormat, rasterWarned: keyed.warned };
  }

  const rgba = await bufferToRgba(bytes);
  const keyed = keyLogoRaster(rgba);
  return { raster: keyed.image, inks: keyed.inks, sourceFormat, rasterWarned: keyed.warned };
}

/** Moves every pixel to the mapped colour of its nearest ink; alpha (the edge) stays. */
function recolorRaster(img: RgbaImage, inks: OklchColor[], mapInk: (c: OklchColor) => OklchColor): RgbaImage {
  const out = new Uint8ClampedArray(img.data);
  const cache = new Map<number, [number, number, number]>();
  for (let i = 0; i < img.width * img.height; i++) {
    if (out[i * 4 + 3]! < 8) continue;
    const key = (out[i * 4]! << 16) | (out[i * 4 + 1]! << 8) | out[i * 4 + 2]!;
    let rgb = cache.get(key);
    if (!rgb) {
      const c = fromRgb255(out[i * 4]!, out[i * 4 + 1]!, out[i * 4 + 2]!);
      const ink = inks.length ? inks.reduce((best, x) => (deltaE(x, c) < deltaE(best, c) ? x : best)) : c;
      const mapped = mapInk(ink);
      rgb = mapped === ink ? [out[i * 4]!, out[i * 4 + 1]!, out[i * 4 + 2]!] : toRgb255Safe(mapped);
      cache.set(key, rgb);
    }
    out[i * 4] = rgb[0];
    out[i * 4 + 1] = rgb[1];
    out[i * 4 + 2] = rgb[2];
  }
  return { width: img.width, height: img.height, data: out };
}

function toRgb255Safe(c: OklchColor): [number, number, number] {
  const hex = toHex(c);
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rewriteSvgColors(svg: string, map: (c: OklchColor) => OklchColor): string {
  let out = svg;
  const literals = findColorLiterals(svg, { allowShortHex: true }).sort((a, b) => b.index - a.index);
  for (const lit of literals) {
    const next = map(lit.color);
    const formatted = toHex(next).toLowerCase();
    out = out.slice(0, lit.index) + formatted + out.slice(lit.index + lit.length);
  }
  return out;
}

/**
 * Inks that are too dark for a surface: the one covering most of the logo turns light, the others are
 * raised until they read. Ink that was already light swaps with it, so a light drawing inside a dark
 * shape (a badge) does not disappear into the shape.
 */
function onDarkInks(logo: LoadedLogo, surface: OklchColor): Map<string, OklchColor> {
  const result = new Map<string, OklchColor>();
  const failing = logo.inks.filter((c) => contrast(c, surface) < 3);
  if (failing.length === 0) return result;

  const area = new Map<OklchColor, number>();
  const { data, width, height } = logo.raster;
  const stride = Math.max(1, Math.floor((width * height) / 4000));
  for (let i = 0; i < width * height; i += stride) {
    if (data[i * 4 + 3]! < 128) continue;
    const c = fromRgb255(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!);
    const ink = logo.inks.reduce((best, x) => (deltaE(x, c) < deltaE(best, c) ? x : best));
    area.set(ink, (area.get(ink) ?? 0) + 1);
  }
  const main = failing.reduce((best, c) => ((area.get(c) ?? 0) > (area.get(best) ?? 0) ? c : best));
  for (const c of failing) {
    let next = c;
    while (c !== main && contrast(next, surface) < 3 && next.l < 0.95) next = { ...next, l: next.l + 0.02 };
    result.set(toHex(c), c === main || contrast(next, surface) < 3 ? LIGHT_INK : next);
  }
  for (const c of logo.inks) {
    if (!failing.includes(c) && contrast(c, LIGHT_INK) < 1.5 && (area.get(c) ?? 0) > 0) result.set(toHex(c), main);
  }
  return result;
}

export function variantLogo(logo: LoadedLogo, variant: LogoVariant, darkSurface: OklchColor = DARK_SURFACE): LoadedLogo {
  if (variant === 'onLight') return logo;

  const onDark = variant === 'onDark' ? onDarkInks(logo, darkSurface) : undefined;
  const mapInk = (c: OklchColor): OklchColor => {
    if (variant === 'mono-dark') return LIGHT_INK;
    if (variant === 'mono-light') return fromHex('#1a1a1a');
    // onDark: inks that fail 3:1 on dark surface → light neutral
    return onDark!.get(toHex(c)) ?? (contrast(c, darkSurface) < 3 ? LIGHT_INK : c);
  };

  if (logo.svg) {
    const svg = rewriteSvgColors(logo.svg, mapInk);
    const raster = trimTransparent(rasterizeSvg(svg));
    return { ...logo, svg, raster, inks: logo.inks.map(mapInk) };
  }

  return { ...logo, raster: recolorRaster(logo.raster, logo.inks, mapInk), inks: logo.inks.map(mapInk) };
}

export async function renderLogo(
  logo: LoadedLogo,
  options: {
    width: number;
    height: number;
    format: LogoFormat;
    /** Fit inside box preserving aspect; pad with transparent. */
    fit?: 'contain' | 'cover';
    background?: OklchColor | 'transparent';
    /** Free space on every side as a share of the box (0–0.45). */
    padding?: number;
    quality?: number;
  },
): Promise<Buffer> {
  const fit = options.fit ?? 'contain';
  let png: Buffer;
  const inset = 1 - 2 * Math.min(0.45, options.padding ?? 0);
  const innerW = Math.max(1, Math.round(options.width * inset));
  const innerH = Math.max(1, Math.round(options.height * inset));

  if (logo.svg && options.format === 'svg') {
    // Scale SVG into viewBox by wrapping
    return Buffer.from(wrapSvgLogo(logo.svg, options.width, options.height), 'utf8');
  }

  if (logo.svg) {
    // Rasterise at high res then fit
    const raster = rasterizeSvg(logo.svg, Math.max(options.width, options.height));
    png = await fitRgbaToPng(raster, innerW, innerH, fit, options.background);
  } else {
    png = await fitRgbaToPng(logo.raster, innerW, innerH, fit, options.background);
  }
  if (inset < 1) png = await fitPngInto(png, options.width, options.height, options.background);

  if (options.format === 'png' || options.format === 'svg') return png;
  if (options.format === 'jpeg') {
    return sharp(png).flatten({ background: '#ffffff' }).jpeg({ quality: options.quality ?? 90 }).toBuffer();
  }
  if (options.format === 'webp') return sharp(png).webp({ quality: options.quality ?? 90 }).toBuffer();
  if (options.format === 'gif') return sharp(png).gif().toBuffer();
  if (options.format === 'ico') {
    const sizes = [16, 32, 48, 64, 128, 256].filter((s) => s <= Math.max(options.width, options.height) || s <= 256);
    const entries: IcoEntry[] = [];
    for (const s of sizes.length ? sizes : [16, 32, 48]) {
      const buf = await fitRgbaToPng(
        logo.svg ? rasterizeSvg(logo.svg, s) : logo.raster,
        s,
        s,
        'contain',
        'transparent',
      );
      entries.push({ width: s, height: s, png: buf });
    }
    return writeIco(entries);
  }
  return png;
}

async function fitRgbaToPng(
  img: RgbaImage,
  width: number,
  height: number,
  fit: 'contain' | 'cover',
  background: OklchColor | 'transparent' | undefined,
): Promise<Buffer> {
  const src = await rgbaToPng(img);
  const bg =
    !background || background === 'transparent'
      ? { r: 0, g: 0, b: 0, alpha: 0 }
      : (() => {
          const [r, g, b] = toRgb255Safe(background);
          return { r, g, b, alpha: 1 };
        })();

  const resized = sharp(src).resize(width, height, { fit, background: bg });
  // The padding is not enough: the logo itself is see-through inside its box.
  return (bg.alpha === 1 ? resized.flatten({ background: { r: bg.r, g: bg.g, b: bg.b } }) : resized).png().toBuffer();
}

async function fitPngInto(png: Buffer, width: number, height: number, background: OklchColor | 'transparent' | undefined): Promise<Buffer> {
  const meta = await sharp(png).metadata();
  const left = Math.floor((width - meta.width!) / 2);
  const top = Math.floor((height - meta.height!) / 2);
  const [r, g, b] = background && background !== 'transparent' ? toRgb255Safe(background) : [0, 0, 0];
  const alpha = background && background !== 'transparent' ? 1 : 0;
  return sharp(png)
    .extend({ left, top, right: width - meta.width! - left, bottom: height - meta.height! - top, background: { r, g, b, alpha } })
    .png()
    .toBuffer();
}

export function wrapSvgLogo(innerSvgOrHref: string, width: number, height: number, asImageHref = false): string {
  if (asImageHref || innerSvgOrHref.startsWith('data:')) {
    return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><image href="${innerSvgOrHref}" width="${width}" height="${height}"/></svg>`;
  }
  // Nest the original with its own coordinate system, scaled and centred into the slot's box.
  const start = innerSvgOrHref.search(/<svg\b/i);
  const tag = /<svg\b[^>]*>/i.exec(innerSvgOrHref)![0];
  const attr = (name: string): string | undefined => new RegExp(`\\s${name}\\s*=\\s*["']([^"']+)["']`, 'i').exec(tag)?.[1];
  const viewBox = attr('viewBox') ?? `0 0 ${parseFloat(attr('width') ?? '') || width} ${parseFloat(attr('height') ?? '') || height}`;
  const kept = tag.replace(/\s(?:width|height|x|y|viewBox|preserveAspectRatio)\s*=\s*("[^"]*"|'[^']*')/gi, '');
  const nested = kept.replace(/^<svg/i, `<svg x="0" y="0" width="${width}" height="${height}" viewBox="${viewBox}" preserveAspectRatio="xMidYMid meet"`);
  const body = innerSvgOrHref.slice(start + tag.length).trimEnd();
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${nested}${body}</svg>`;
}

export async function pngDataUri(img: RgbaImage, maxEdge = 256): Promise<string> {
  const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const png = await fitRgbaToPng(img, w, h, 'contain', 'transparent');
  return `data:image/png;base64,${png.toString('base64')}`;
}

// ---------- ICO read / write (PNG entries) ----------

export interface IcoEntry {
  width: number;
  height: number;
  png: Buffer;
}

export function readIco(buf: Buffer): IcoEntry[] {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) return [];
  const count = buf.readUInt16LE(4);
  const entries: IcoEntry[] = [];
  for (let i = 0; i < count; i++) {
    const off = 6 + i * 16;
    if (off + 16 > buf.length) break;
    let width = buf.readUInt8(off);
    let height = buf.readUInt8(off + 1);
    if (width === 0) width = 256;
    if (height === 0) height = 256;
    const size = buf.readUInt32LE(off + 8);
    const offset = buf.readUInt32LE(off + 12);
    const slice = buf.subarray(offset, offset + size);
    // PNG magic
    if (slice[0] === 0x89 && slice[1] === 0x50) {
      entries.push({ width, height, png: Buffer.from(slice) });
    }
  }
  return entries;
}

/** Distinct square sizes listed in the ICO directory, whatever the entries' encoding. */
export function readIcoSizes(buf: Buffer): number[] {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) return [];
  const sizes = new Set<number>();
  for (let off = 6; off < 6 + buf.readUInt16LE(4) * 16 && off + 16 <= buf.length; off += 16) sizes.add(buf[off] || 256);
  return [...sizes].sort((a, b) => a - b);
}

/** Every image of an ICO as pixels: PNG entries and classic 24/32-bit bitmap entries. */
export async function decodeIco(buf: Buffer): Promise<RgbaImage[]> {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) return [];
  const images: RgbaImage[] = [];
  const count = buf.readUInt16LE(4);
  for (let i = 0; i < count; i++) {
    const off = 6 + i * 16;
    if (off + 16 > buf.length) break;
    const size = buf.readUInt32LE(off + 8);
    const start = buf.readUInt32LE(off + 12);
    const data = buf.subarray(start, start + size);
    if (data.length < 8) continue;
    if (data[0] === 0x89 && data[1] === 0x50) images.push(await bufferToRgba(Buffer.from(data)));
    else {
      const bitmap = decodeIcoBitmap(data);
      if (bitmap) images.push(bitmap);
    }
  }
  return images;
}

/** BITMAPINFOHEADER entry: bottom-up BGR(A) rows padded to 4 bytes, then a 1-bit transparency mask. */
function decodeIcoBitmap(data: Buffer): RgbaImage | undefined {
  if (data.length < 40 || data.readUInt32LE(0) < 40) return undefined;
  const header = data.readUInt32LE(0);
  const width = data.readInt32LE(4);
  const height = Math.abs(data.readInt32LE(8)) / 2; // colour rows + mask rows
  const bits = data.readUInt16LE(14);
  if ((bits !== 32 && bits !== 24) || width <= 0 || height <= 0 || !Number.isInteger(height)) return undefined;
  const bpp = bits / 8;
  const stride = Math.ceil((width * bpp) / 4) * 4;
  const maskStride = Math.ceil(width / 32) * 4;
  const maskStart = header + stride * height;
  if (data.length < maskStart) return undefined;
  const hasMask = data.length >= maskStart + maskStride * height;

  const out = new Uint8ClampedArray(width * height * 4);
  let anyAlpha = false;
  for (let y = 0; y < height; y++) {
    const row = header + (height - 1 - y) * stride;
    for (let x = 0; x < width; x++) {
      const s = row + x * bpp;
      const d = (y * width + x) * 4;
      out[d] = data[s + 2]!;
      out[d + 1] = data[s + 1]!;
      out[d + 2] = data[s]!;
      const alpha = bits === 32 ? data[s + 3]! : 0;
      out[d + 3] = alpha;
      if (alpha) anyAlpha = true;
    }
  }
  if (!anyAlpha) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const masked = hasMask && (data[maskStart + (height - 1 - y) * maskStride + (x >> 3)]! >> (7 - (x & 7))) & 1;
        out[(y * width + x) * 4 + 3] = masked ? 0 : 255;
      }
    }
  }
  return { width, height, data: out };
}

export function writeIco(entries: IcoEntry[]): Buffer {
  const count = entries.length;
  const headerSize = 6 + count * 16;
  let offset = headerSize;
  const dirs: Buffer[] = [];
  const bodies: Buffer[] = [];
  for (const e of entries) {
    const dir = Buffer.alloc(16);
    dir.writeUInt8(e.width >= 256 ? 0 : e.width, 0);
    dir.writeUInt8(e.height >= 256 ? 0 : e.height, 1);
    dir.writeUInt8(0, 2);
    dir.writeUInt8(0, 3);
    dir.writeUInt16LE(1, 4);
    dir.writeUInt16LE(32, 6);
    dir.writeUInt32LE(e.png.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirs.push(dir);
    bodies.push(e.png);
    offset += e.png.length;
  }
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);
  return Buffer.concat([header, ...dirs, ...bodies]);
}

export async function resizeRgba(img: RgbaImage, width: number, height: number): Promise<RgbaImage> {
  const png = await fitRgbaToPng(img, width, height, 'contain', 'transparent');
  return bufferToRgba(png);
}

export { despeckle, trimTransparent };
