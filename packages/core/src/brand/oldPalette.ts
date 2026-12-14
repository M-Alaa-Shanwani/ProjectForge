/**
 * Detect the old brand palette from colour literals in the project (and optional
 * old-logo inks). Families are hue clusters weighted by occurrence.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import {
  deltaE,
  findColorLiterals,
  fromHex,
  hueDistance,
  parseLiteral,
  toHex,
  type LiteralMatch,
  type OklchColor,
} from './color.js';
import type { PathFilter } from '../files/pathFilter.js';
import type { RoleName } from './ramp.js';

export const COLOR_EXTENSIONS = new Set([
  '.css',
  '.scss',
  '.sass',
  '.less',
  '.html',
  '.htm',
  '.liquid',
  '.cshtml',
  '.razor',
  '.vue',
  '.svelte',
  '.ts',
  '.tsx',
  '.mts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.astro',
  '.php',
  '.twig',
  '.erb',
  '.hbs',
  '.ejs',
  '.svg',
]);

const VENDOR_FOLDER = /(^|[\\/])(lib|libs|vendor|vendors|plugins)([\\/]|$)/i;
/** Assistant skills and their demo assets are not part of the product. */
export const TOOLING_FOLDER = /(^|[\\/])\.(agents|claude|cursor|specify)([\\/]|$)/i;
const STYLE_OR_SVG = /\.(css|scss|sass|less|svg)$/i;
const SCRIPT = /\.(ts|tsx|mts|js|jsx|mjs|cjs)$/i;

export function isColorEligible(path: string): boolean {
  if (VENDOR_FOLDER.test(path) || TOOLING_FOLDER.test(path)) return false;
  if (/\.min\./i.test(path)) return false;
  return COLOR_EXTENSIONS.has(extname(path).toLowerCase());
}

export function allowShortHex(path: string): boolean {
  return STYLE_OR_SVG.test(path) || /\.(html|htm|cshtml|razor|vue|svelte|astro|liquid|php|twig|erb|hbs|ejs)$/i.test(path);
}

/** In TS/JS only quoted colour strings are candidates for short/long hex. */
export function findLiteralsInFile(path: string, text: string): LiteralMatch[] {
  if (!isColorEligible(path)) return [];
  const short = allowShortHex(path);

  if (SCRIPT.test(path)) {
    // Only inside quotes
    const out: LiteralMatch[] = [];
    const re = /(['"`])(#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)|hsla?\([^)]+\))\1/g;
    for (const m of text.matchAll(re)) {
      const raw = m[2]!;
      if (!short && /^#[0-9a-fA-F]{3,4}$/.test(raw)) continue;
      const lit = parseLiteral(raw);
      if (!lit) continue;
      // index of the colour inside the quote
      const index = m.index! + 1;
      out.push({ ...lit, index, length: raw.length });
    }
    // Also *-rgb: R, G, B triplets on the same line as a custom property ending in -rgb
    for (const m of text.matchAll(/--[\w-]*rgb\s*:\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/gi)) {
      const r = Number(m[1]);
      const g = Number(m[2]);
      const b = Number(m[3]);
      const color = fromHex(
        '#' +
          [r, g, b]
            .map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0'))
            .join(''),
      );
      out.push({
        color,
        notation: 'triplet',
        raw: m[0]!.slice(m[0]!.indexOf(m[1]!)),
        index: m.index! + m[0]!.indexOf(m[1]!),
        length: `${m[1]}, ${m[2]}, ${m[3]}`.length,
      });
    }
    return out;
  }

  const literals = findColorLiterals(text, { allowShortHex: short });
  // SCSS/CSS *-rgb triplets
  for (const m of text.matchAll(/--[\w-]*rgb[^:]*:\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/gi)) {
    const r = Number(m[1]);
    const g = Number(m[2]);
    const b = Number(m[3]);
    const color = fromHex(
      '#' +
        [r, g, b]
          .map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0'))
          .join(''),
    );
    const start = m.index! + m[0]!.indexOf(m[1]!);
    const raw = `${m[1]}, ${m[2]}, ${m[3]}`;
    literals.push({ color, notation: 'triplet', raw, index: start, length: raw.length });
  }
  literals.sort((a, b) => a.index - b.index);
  return literals;
}

export interface ColorOccurrence {
  path: string;
  line: number;
  literal: LiteralMatch;
}

export interface ColorFamily {
  role: 'primary' | 'accent' | 'neutral' | 'other';
  /** Representative hue centre. */
  hue: number;
  /** Median chroma of members. */
  chroma: number;
  /** Seed / centroid colour. */
  center: OklchColor;
  weight: number;
}

export interface OldPalette {
  families: ColorFamily[];
  primary?: ColorFamily;
  accent?: ColorFamily;
  neutral?: ColorFamily;
  occurrences: ColorOccurrence[];
  /** True when detection found nothing useful. */
  empty: boolean;
}

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === '\n') line++;
  return line;
}

export function scanColorOccurrences(sourceRoot: string, filter: PathFilter): ColorOccurrence[] {
  const out: ColorOccurrence[] = [];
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
        if (filter.isExcluded(path, true)) continue;
        walk(path);
        continue;
      }
      if (!entry.isFile() || filter.isExcluded(path, false) || !isColorEligible(path)) continue;
      let text: string;
      try {
        const st = statSync(join(sourceRoot, path));
        if (st.size > 2 * 1024 * 1024) continue;
        text = readFileSync(join(sourceRoot, path), 'utf8');
      } catch {
        continue;
      }
      for (const lit of findLiteralsInFile(path, text)) {
        out.push({ path, line: lineOf(text, lit.index), literal: lit });
      }
    }
  };
  walk('');
  return out;
}

/** Colours this far apart in hue belong to different families. */
const FAMILY_RADIUS = 30;

/**
 * Greedy hue clustering, heaviest colour first. The seed of a family stays its centre, and distances
 * are circular, so reds on both sides of 0° end up in one family.
 */
function clusterByHue(colors: Array<{ color: OklchColor; weight: number }>): ColorFamily[] {
  const groups: Array<{ center: OklchColor; weight: number; chromaSum: number }> = [];
  for (const { color, weight } of [...colors].sort((a, b) => b.weight - a.weight)) {
    if (color.c < 0.04) continue;
    const group = groups.find((g) => hueDistance(g.center.h, color.h) <= FAMILY_RADIUS);
    if (group) {
      group.weight += weight;
      group.chromaSum += color.c * weight;
    } else groups.push({ center: color, weight, chromaSum: color.c * weight });
  }
  return groups
    .map((g) => ({ role: 'other' as const, hue: g.center.h, chroma: g.chromaSum / g.weight, center: g.center, weight: g.weight }))
    .sort((a, b) => b.weight - a.weight);
}

/** The colour the project really writes for an ink read from anti-aliased pixels. */
function snapToLiteral(ink: OklchColor, literals: Array<{ color: OklchColor; weight: number }>): OklchColor {
  const near = literals.filter((l) => deltaE(l.color, ink) < 4).sort((a, b) => b.weight - a.weight)[0];
  return near ? near.color : ink;
}

/** An accent must hold at least this share of the logo, so anti-aliasing never becomes a role. */
const MIN_ACCENT_SHARE = 0.04;

export function detectOldPalette(
  occurrences: ColorOccurrence[],
  options: {
    /** Colours of the old logos. When present they decide the roles: code also holds library and illustration colours. */
    oldLogoInks?: Array<{ color: OklchColor; weight: number }>;
    /** role → hex overrides */
    overrides?: Partial<Record<'primary' | 'accent' | 'neutral', string>>;
  } = {},
): OldPalette {
  const weights = new Map<string, { color: OklchColor; weight: number }>();
  for (const o of occurrences) {
    const key = toHex(o.literal.color);
    const cur = weights.get(key);
    if (cur) cur.weight += 1;
    else weights.set(key, { color: o.literal.color, weight: 1 });
  }

  let families = clusterByHue(options.oldLogoInks ?? []);
  const fromLogo = families.length > 0;
  if (fromLogo) {
    const literals = [...weights.values()];
    families = families.map((f) => {
      const center = snapToLiteral(f.center, literals);
      return { ...f, center, hue: center.h, chroma: center.c };
    });
  } else families = clusterByHue([...weights.values()]);

  if (families.length) {
    families[0]!.role = 'primary';
    const total = families.reduce((sum, f) => sum + f.weight, 0);
    const accent = families.find(
      (f, i) => i > 0 && hueDistance(f.hue, families[0]!.hue) >= 40 && (!fromLogo || f.weight / total >= MIN_ACCENT_SHARE),
    );
    if (accent) accent.role = 'accent';
  }

  // Neutral tint: low-chroma literals near primary hue
  const primary = families.find((f) => f.role === 'primary');
  const neutrals = [...weights.values()].filter(
    (c) => c.color.c >= 0.006 && c.color.c < 0.04 && primary && hueDistance(c.color.h, primary.hue) <= 50,
  );
  let neutral: ColorFamily | undefined;
  if (neutrals.length) {
    const weight = neutrals.reduce((s, n) => s + n.weight, 0);
    const center = neutrals.sort((a, b) => b.weight - a.weight)[0]!.color;
    neutral = {
      role: 'neutral',
      hue: center.h,
      chroma: center.c,
      center,
      weight,
    };
  }

  const applyOverride = (role: 'primary' | 'accent' | 'neutral', hex: string) => {
    const color = fromHex(hex);
    const fam: ColorFamily = { role, hue: color.h, chroma: color.c, center: color, weight: 1e9 };
    return fam;
  };

  let primaryF = primary;
  let accentF = families.find((f) => f.role === 'accent');
  let neutralF = neutral;
  if (options.overrides?.primary) primaryF = applyOverride('primary', options.overrides.primary);
  if (options.overrides?.accent) accentF = applyOverride('accent', options.overrides.accent);
  if (options.overrides?.neutral) neutralF = applyOverride('neutral', options.overrides.neutral);

  const all = [...families];
  if (primaryF && !all.includes(primaryF)) all.unshift(primaryF);
  if (accentF && !all.includes(accentF)) all.push(accentF);
  if (neutralF) all.push(neutralF);

  return {
    families: all,
    primary: primaryF,
    accent: accentF,
    neutral: neutralF,
    occurrences,
    empty: !primaryF && !options.overrides?.primary,
  };
}

export type OldColorRole = Extract<RoleName, 'primary' | 'accent' | 'neutral'>;
