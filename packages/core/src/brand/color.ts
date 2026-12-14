/**
 * OKLCH / OKLab colour helpers, literal parse/format, ΔE and contrast.
 * Internal colour is always OKLCH { l, c, h, alpha }.
 */
import {
  converter,
  formatHex,
  parse as culoriParse,
  toGamut,
  type Color,
  type Oklch,
} from 'culori';

export interface OklchColor {
  l: number;
  c: number;
  h: number;
  alpha: number;
}

export type ColorNotation =
  | 'hex6'
  | 'hex8'
  | 'hex3'
  | 'hex4'
  | 'rgb'
  | 'rgba'
  | 'rgb-space'
  | 'rgba-space'
  | 'hsl'
  | 'hsla'
  | 'triplet';

export interface ParsedLiteral {
  color: OklchColor;
  notation: ColorNotation;
  /** Original matched text (for case / spacing preservation). */
  raw: string;
  /** Hex used uppercase letters when notation is hex*. */
  upperHex?: boolean;
}

const toOklch = converter('oklch');
const toOklab = converter('oklab');
const toRgb = converter('rgb');
const clampGamut = toGamut('rgb', 'oklch');

export function oklch(l: number, c: number, h: number, alpha = 1): OklchColor {
  return { l, c, h: Number.isFinite(h) ? ((h % 360) + 360) % 360 : 0, alpha };
}

export function fromCulori(color: Color | undefined): OklchColor | undefined {
  if (!color) return undefined;
  const o = toOklch(color);
  if (!o || o.l === undefined) return undefined;
  return oklch(o.l, o.c ?? 0, o.h ?? 0, o.alpha ?? 1);
}

export function toCulori(color: OklchColor): Oklch {
  return { mode: 'oklch', l: color.l, c: color.c, h: color.h, alpha: color.alpha };
}

/** Clamp to sRGB by reducing chroma (culori toGamut). */
export function toHex(color: OklchColor, withAlpha = false): string {
  const mapped = clampGamut(toCulori(color)) as Color;
  const hex = formatHex({ ...mapped, alpha: 1 })!;
  if (!withAlpha || color.alpha >= 1) return hex.toUpperCase();
  const a = Math.round(Math.max(0, Math.min(1, color.alpha)) * 255)
    .toString(16)
    .padStart(2, '0');
  return (hex + a).toUpperCase();
}

export function fromHex(hex: string): OklchColor {
  const parsed = fromCulori(culoriParse(hex.startsWith('#') ? hex : `#${hex}`));
  if (!parsed) throw new Error(`Invalid hex: ${hex}`);
  return parsed;
}

/** OKLab Euclidean distance × 100 (same scale as the data-viz validator). */
export function deltaE(a: OklchColor, b: OklchColor): number {
  const A = toOklab(toCulori(a))!;
  const B = toOklab(toCulori(b))!;
  return 100 * Math.hypot((A.l ?? 0) - (B.l ?? 0), (A.a ?? 0) - (B.a ?? 0), (A.b ?? 0) - (B.b ?? 0));
}

export function hueDistance(a: number, b: number): number {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
}

function srgbChannel(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(color: OklchColor): number {
  const rgb = toRgb(clampGamut(toCulori(color)) as Color)!;
  const r = srgbChannel(rgb.r ?? 0);
  const g = srgbChannel(rgb.g ?? 0);
  const b = srgbChannel(rgb.b ?? 0);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.1 contrast ratio. */
export function contrast(a: OklchColor, b: OklchColor): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/*
 * Ported from Color.js 0.5.2, src/contrast/APCA.js, itself a port of
 * github.com/Myndex/apca-w3, under Color.js's MIT license:
 *
 * MIT License
 * Copyright (c) 2021 Lea Verou, Chris Lilley
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
function apcaY(color: OklchColor): number {
  const rgb = toRgb(clampGamut(toCulori(color)) as Color)!;
  const r = (rgb.r ?? 0) ** 2.4;
  const g = (rgb.g ?? 0) ** 2.4;
  const b = (rgb.b ?? 0) ** 2.4;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  return y >= 0.022 ? y : y + (0.022 - y) ** 1.414;
}

/** APCA 0.0.98G lightness contrast (Lc). Negative = light text on dark bg. */
export function apca(text: OklchColor, background: OklchColor): number {
  const t = apcaY(text);
  const b = apcaY(background);
  if (Math.abs(b - t) < 0.0005) return 0;
  const c = 1.14 * (b > t ? b ** 0.56 - t ** 0.57 : b ** 0.65 - t ** 0.62);
  return Math.abs(c) < 0.1 ? 0 : (c - Math.sign(c) * 0.027) * 100;
}

export function interpolateLightness(a: OklchColor, b: OklchColor, t: number): OklchColor {
  return oklch(a.l + (b.l - a.l) * t, a.c + (b.c - a.c) * t, a.h + hueDistance(a.h, b.h) * 0, a.alpha + (b.alpha - a.alpha) * t);
}

/** Linear interpolate L/C; hue shortest-arc. */
export function mixOklch(a: OklchColor, b: OklchColor, t: number): OklchColor {
  const dh = ((((b.h - a.h) % 360) + 540) % 360) - 180;
  return oklch(a.l + (b.l - a.l) * t, a.c + (b.c - a.c) * t, a.h + dh * t, a.alpha + (b.alpha - a.alpha) * t);
}

const HEX_RE = /#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;
const RGB_RE =
  /\brgba?\(\s*([+-]?\d*\.?\d+%?)\s*[, ]\s*([+-]?\d*\.?\d+%?)\s*[, ]\s*([+-]?\d*\.?\d+%?)(?:\s*[,/]\s*([+-]?\d*\.?\d+%?))?\s*\)/gi;
const HSL_RE =
  /\bhsla?\(\s*([+-]?\d*\.?\d+)\s*[, ]\s*([+-]?\d*\.?\d+%?)\s*[, ]\s*([+-]?\d*\.?\d+%?)(?:\s*[,/]\s*([+-]?\d*\.?\d+%?))?\s*\)/gi;

function channel(v: string, max = 255): number {
  if (v.endsWith('%')) return Math.max(0, Math.min(1, parseFloat(v) / 100));
  const n = parseFloat(v);
  return max === 255 ? Math.max(0, Math.min(1, n / 255)) : Math.max(0, Math.min(1, n));
}

function alphaChannel(v: string | undefined): number {
  if (v === undefined) return 1;
  if (v.endsWith('%')) return Math.max(0, Math.min(1, parseFloat(v) / 100));
  return Math.max(0, Math.min(1, parseFloat(v)));
}

function expandShortHex(h: string): string {
  if (h.length === 3 || h.length === 4) return [...h].map((c) => c + c).join('');
  return h;
}

/** Parse a single colour string (hex / rgb / hsl / named via culori). */
export function parseColor(raw: string): OklchColor | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return fromCulori(culoriParse(trimmed));
}

export function parseLiteral(raw: string): ParsedLiteral | undefined {
  const text = raw.trim();
  const hex = /^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.exec(text);
  if (hex) {
    const body = hex[1]!;
    const color = fromHex('#' + expandShortHex(body));
    const upperHex = /[A-F]/.test(body) && !/[a-f]/.test(body.replace(/[0-9]/g, ''));
    // Prefer mixed/lower detection: if any lowercase hex letter → lower
    const hasLower = /[a-f]/.test(body);
    const hasUpper = /[A-F]/.test(body);
    const notation: ColorNotation =
      body.length === 3 ? 'hex3' : body.length === 4 ? 'hex4' : body.length === 8 ? 'hex8' : 'hex6';
    return { color, notation, raw: text, upperHex: hasUpper && !hasLower };
  }

  const rgb = /^rgba?\(/i.exec(text);
  if (rgb) {
    const color = parseColor(text);
    if (!color) return undefined;
    const space = !text.includes(',');
    const hasA = /^rgba/i.test(text) || /\/|,.*,.*,/.test(text);
    const notation: ColorNotation = space
      ? hasA || color.alpha < 1
        ? 'rgba-space'
        : 'rgb-space'
      : hasA || color.alpha < 1
        ? 'rgba'
        : 'rgb';
    return { color, notation, raw: text };
  }

  const hsl = /^hsla?\(/i.exec(text);
  if (hsl) {
    const color = parseColor(text);
    if (!color) return undefined;
    return { color, notation: color.alpha < 1 || /^hsla/i.test(text) ? 'hsla' : 'hsl', raw: text };
  }

  return undefined;
}

/** Format a colour back into the original notation, keeping alpha. */
export function formatLiteral(color: OklchColor, notation: ColorNotation, upperHex = false): string {
  const hex = toHex(color, notation === 'hex8' || notation === 'hex4');
  const body = hex.slice(1);
  const cased = upperHex ? body.toUpperCase() : body.toLowerCase();

  switch (notation) {
    case 'hex3': {
      const short = cased[0]! + cased[2]! + cased[4]!;
      // Only emit short if it round-trips
      if ([0, 2, 4].every((i) => cased[i] === cased[i + 1])) return '#' + short;
      return '#' + cased.slice(0, 6);
    }
    case 'hex4': {
      const a = Math.round(color.alpha * 255)
        .toString(16)
        .padStart(2, '0');
      const full = (upperHex ? body.slice(0, 6).toUpperCase() : body.slice(0, 6).toLowerCase()) + (upperHex ? a.toUpperCase() : a.toLowerCase());
      return '#' + full;
    }
    case 'hex6':
      return '#' + cased.slice(0, 6);
    case 'hex8': {
      const a = Math.round(color.alpha * 255)
        .toString(16)
        .padStart(2, '0');
      return '#' + cased.slice(0, 6) + (upperHex ? a.toUpperCase() : a.toLowerCase());
    }
    case 'rgb':
    case 'rgba':
    case 'rgb-space':
    case 'rgba-space': {
      const rgb = toRgb(clampGamut(toCulori({ ...color, alpha: 1 })) as Color)!;
      const r = Math.round((rgb.r ?? 0) * 255);
      const g = Math.round((rgb.g ?? 0) * 255);
      const b = Math.round((rgb.b ?? 0) * 255);
      const space = notation.includes('space');
      if (color.alpha < 1 || notation.startsWith('rgba')) {
        const a = Number(color.alpha.toFixed(4).replace(/\.?0+$/, '') || '0');
        return space ? `rgba(${r} ${g} ${b} / ${a})` : `rgba(${r}, ${g}, ${b}, ${a})`;
      }
      return space ? `rgb(${r} ${g} ${b})` : `rgb(${r}, ${g}, ${b})`;
    }
    case 'hsl':
    case 'hsla': {
      const mapped = clampGamut(toCulori(color)) as Color;
      const rgb = toRgb(mapped)!;
      // Convert via culori hsl
      const hsl = converter('hsl')(rgb)!;
      const h = Math.round(hsl.h ?? 0);
      const s = Math.round((hsl.s ?? 0) * 100);
      const l = Math.round((hsl.l ?? 0) * 100);
      if (color.alpha < 1 || notation === 'hsla') {
        const a = Number(color.alpha.toFixed(4).replace(/\.?0+$/, '') || '0');
        return `hsla(${h}, ${s}%, ${l}%, ${a})`;
      }
      return `hsl(${h}, ${s}%, ${l}%)`;
    }
    case 'triplet': {
      const rgb = toRgb(clampGamut(toCulori({ ...color, alpha: 1 })) as Color)!;
      return `${Math.round((rgb.r ?? 0) * 255)}, ${Math.round((rgb.g ?? 0) * 255)}, ${Math.round((rgb.b ?? 0) * 255)}`;
    }
  }
}

export interface LiteralMatch extends ParsedLiteral {
  index: number;
  length: number;
}

/**
 * Find colour literals in text. Short hex only when `allowShortHex` is true
 * (style/SVG files). Triplets (`R, G, B` after `-rgb`) are found separately.
 */
export function findColorLiterals(text: string, options: { allowShortHex?: boolean } = {}): LiteralMatch[] {
  const out: LiteralMatch[] = [];
  const allowShort = options.allowShortHex ?? true;

  for (const m of text.matchAll(HEX_RE)) {
    const body = m[1]!;
    if (!allowShort && (body.length === 3 || body.length === 4)) continue;
    const lit = parseLiteral('#' + body);
    if (lit) out.push({ ...lit, index: m.index!, length: m[0].length });
  }

  for (const m of text.matchAll(RGB_RE)) {
    const lit = parseLiteral(m[0]);
    if (lit) out.push({ ...lit, index: m.index!, length: m[0].length });
  }

  for (const m of text.matchAll(HSL_RE)) {
    const lit = parseLiteral(m[0]);
    if (lit) out.push({ ...lit, index: m.index!, length: m[0].length });
  }

  out.sort((a, b) => a.index - b.index || b.length - a.length);
  // Drop overlaps (keep longer / earlier)
  const filtered: LiteralMatch[] = [];
  let end = -1;
  for (const lit of out) {
    if (lit.index < end) continue;
    filtered.push(lit);
    end = lit.index + lit.length;
  }
  return filtered;
}

/** RGB channel 0–255 from an OKLCH colour (gamut-mapped). */
export function toRgb255(color: OklchColor): [number, number, number] {
  const rgb = toRgb(clampGamut(toCulori({ ...color, alpha: 1 })) as Color)!;
  return [
    Math.round(Math.max(0, Math.min(1, rgb.r ?? 0)) * 255),
    Math.round(Math.max(0, Math.min(1, rgb.g ?? 0)) * 255),
    Math.round(Math.max(0, Math.min(1, rgb.b ?? 0)) * 255),
  ];
}

export function fromRgb255(r: number, g: number, b: number, alpha = 1): OklchColor {
  return fromCulori({ mode: 'rgb', r: r / 255, g: g / 255, b: b / 255, alpha })!;
}
