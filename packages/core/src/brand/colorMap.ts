/**
 * Map old brand colour literals onto the new palette ramps, preserving alpha
 * and notation. Report ambiguous mappings and duplicate :root tokens.
 */
import {
  formatLiteral,
  hueDistance,
  toHex,
  type LiteralMatch,
  type OklchColor,
} from './color.js';
import type { OldPalette, ColorFamily } from './oldPalette.js';
import { findLiteralsInFile, isColorEligible } from './oldPalette.js';
import { buildPalette, type ColorRamp, type Palette } from './ramp.js';

export interface ColorMapping {
  oldHex: string;
  newHex: string;
  family: 'primary' | 'accent' | 'neutral';
  count: number;
  files: string[];
  ambiguous: boolean;
  /** Example of formatted replacement keeping notation. */
  exampleFrom: string;
  exampleTo: string;
}

export interface AmbiguousColor {
  path: string;
  line: number;
  oldHex: string;
  newHex: string;
  reason: string;
}

export interface DuplicateToken {
  name: string;
  locations: Array<{ path: string; line: number }>;
}

export interface ColorMapResult {
  mappings: ColorMapping[];
  ambiguous: AmbiguousColor[];
  duplicates: DuplicateToken[];
  /** path → list of replacements applied (for transform) */
  byPath: Map<string, Array<{ index: number; length: number; replacement: string }>>;
  totalReplacements: number;
}

const STATUS_HUES: Array<{ name: string; hue: number }> = [
  { name: 'success', hue: 145 },
  { name: 'warning', hue: 55 },
  { name: 'error', hue: 25 },
  { name: 'info', hue: 230 },
];

/** `--success: `, `--app-error-light: `, `$danger: `, `warning: '`: a token that names a status, up to its value. */
const STATUS_DECLARATION = /(?:^|[-_$@\s'"{,;])(?:success|warning|danger|error|info)(?:[-_][\w-]*)?['"]?\s*:[^;{},\n]*$/i;

/** Error and warning colours of Bootstrap, Tailwind and Material: never a brand colour, even near its hue. */
const FRAMEWORK_STATUS = new Set(
  (
    '#f8d7da #f5c6cb #f1aeb5 #842029 #721c24 #dc3545 #fff3cd #ffeeba #ffe69c #664d03 #856404 #ffc107 ' +
    '#fef2f2 #fee2e2 #fecaca #fca5a5 #f87171 #ef4444 #dc2626 #b91c1c #991b1b #7f1d1d #450a0a ' +
    '#fffbeb #fef3c7 #fde68a #fcd34d #fbbf24 #f59e0b #d97706 #b45309 #92400e ' +
    '#ffebee #ffcdd2 #ef9a9a #e57373 #ef5350 #f44336 #e53935 #d32f2f #c62828 #b71c1c #fff8e1 #ffecb3 #ffe082'
  ).split(' '),
);

const STATUS_SELECTOR = /[.#\[][\w-]*(?<![a-z])(?:success|warning|danger|error|invalid)(?![a-z])/i;

/** True when the colour sits directly in a rule whose selector names a status (`.alert-danger { … }`). */
function inStatusRule(path: string, text: string, index: number): boolean {
  if (!/\.(css|scss|sass|less)$/i.test(path)) return false;
  const open = text.lastIndexOf('{', index);
  if (open < 0 || text.lastIndexOf('}', index) > open) return false;
  const start = Math.max(text.lastIndexOf('}', open), text.lastIndexOf('{', open - 1), text.lastIndexOf(';', open)) + 1;
  return STATUS_SELECTOR.test(text.slice(start, open));
}

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === '\n') line++;
  return line;
}

function classify(
  color: OklchColor,
  old: OldPalette,
): { family: ColorFamily; role: 'primary' | 'accent' | 'neutral'; ambiguous: boolean; reason?: string } | undefined {
  if (color.c < 0.006) return undefined; // greys / white / black

  // Status hue guard: if old brand does not own this hue, skip
  for (const s of STATUS_HUES) {
    if (hueDistance(color.h, s.hue) < 20 && color.c >= 0.1) {
      const owned = [old.primary, old.accent].some((f) => f && hueDistance(f.hue, s.hue) < 25);
      if (!owned) return undefined;
    }
  }

  // Far more vivid than anything the brand family holds: a status or illustration colour of the same hue.
  const tooVivid = (f: ColorFamily): boolean => color.c > Math.max(0.12, f.center.c, f.chroma) * 1.4;

  const candidates: Array<{ fam: ColorFamily; role: 'primary' | 'accent' | 'neutral'; dist: number }> = [];
  if (old.primary) candidates.push({ fam: old.primary, role: 'primary', dist: hueDistance(color.h, old.primary.hue) });
  if (old.accent) candidates.push({ fam: old.accent, role: 'accent', dist: hueDistance(color.h, old.accent.hue) });

  // Lightest steps of the primary ramp: almost no chroma, but the hue is the brand's.
  if (old.primary && color.l > 0.85 && color.c >= 0.01 && color.c < 0.04 && hueDistance(color.h, old.primary.hue) <= 15) {
    return { family: old.primary, role: 'primary', ambiguous: false };
  }

  // Neutral: low chroma near primary
  if (old.neutral && color.c >= 0.006 && color.c < 0.04) {
    if (hueDistance(color.h, old.neutral.hue) <= 50 || (old.primary && hueDistance(color.h, old.primary.hue) <= 50)) {
      return { family: old.neutral, role: 'neutral', ambiguous: color.c > 0.03, reason: color.c > 0.03 ? 'chroma near neutral limit' : undefined };
    }
  }
  if (color.c < 0.04 && old.primary && hueDistance(color.h, old.primary.hue) <= 50) {
    return {
      family: old.neutral ?? old.primary,
      role: 'neutral',
      ambiguous: true,
      reason: 'low chroma near primary',
    };
  }

  const brand = candidates.filter((c) => c.dist <= 35 && !tooVivid(c.fam)).sort((a, b) => a.dist - b.dist);
  if (brand.length === 0) return undefined;

  const best = brand[0]!;
  let ambiguous = false;
  let reason: string | undefined;
  if (brand.length > 1 && Math.abs(brand[0]!.dist - brand[1]!.dist) < 10) {
    ambiguous = true;
    reason = 'hue within 10° of a family boundary';
  }
  if (color.c < 0.05 && color.c >= 0.03) {
    ambiguous = true;
    reason = reason ?? 'chroma within 0.01 of the neutral limit';
  }
  return { family: best.fam, role: best.role, ambiguous, reason };
}

const oldRamps = new WeakMap<ColorFamily, ColorRamp>();
function oldRamp(family: ColorFamily): ColorRamp {
  let ramp = oldRamps.get(family);
  if (!ramp) {
    const hex = toHex(family.center);
    ramp = buildPalette({ primary: hex, accent: hex }).primary;
    oldRamps.set(family, ramp);
  }
  return ramp;
}

function mapColor(color: OklchColor, role: 'primary' | 'accent' | 'neutral', palette: Palette, oldFam: ColorFamily): OklchColor {
  const ramp = palette[role];
  // Evaluate new ramp at the literal's lightness
  let mapped = ramp.atLightness(color.l);
  // Chroma relative to the old ramp at the same lightness, so muted tints stay muted and full ones stay full.
  const reference = role === 'neutral' ? oldFam.chroma : oldRamp(oldFam).atLightness(color.l).c;
  const rel = reference > 0.001 ? Math.min(1.5, color.c / reference) : 1;
  mapped = { ...mapped, c: mapped.c * rel, alpha: color.alpha };
  return mapped;
}

export function buildColorMap(
  files: Array<{ path: string; text: string }>,
  old: OldPalette,
  palette: Palette,
): ColorMapResult {
  const mappingIndex = new Map<string, ColorMapping>();
  const ambiguous: AmbiguousColor[] = [];
  const byPath = new Map<string, Array<{ index: number; length: number; replacement: string }>>();
  let totalReplacements = 0;

  for (const file of files) {
    if (!isColorEligible(file.path)) continue;
    const literals = findLiteralsInFile(file.path, file.text);
    const edits: Array<{ index: number; length: number; replacement: string }> = [];

    for (const lit of literals) {
      // Skip a literal only when a status token name sits immediately before it
      // on the same declaration (e.g. `--success: #2E7D32`), not every colour
      // that happens to share a line with a status rule.
      const before = file.text.slice(Math.max(0, lit.index - 80), lit.index);
      if (STATUS_DECLARATION.test(before) || inStatusRule(file.path, file.text, lit.index)) continue;
      if (FRAMEWORK_STATUS.has(toHex(lit.color).toLowerCase())) continue;

      const classified = classify(lit.color, old);
      if (!classified) continue;

      const mapped = mapColor(lit.color, classified.role, palette, classified.family);
      const replacement = formatLiteral(mapped, lit.notation, lit.upperHex);
      const oldHex = toHex(lit.color);
      const newHex = toHex(mapped);

      if (oldHex === newHex && lit.color.alpha === mapped.alpha) continue;

      edits.push({ index: lit.index, length: lit.length, replacement });
      totalReplacements++;

      const key = `${oldHex}->${newHex}:${classified.role}`;
      const existing = mappingIndex.get(key);
      if (existing) {
        existing.count++;
        if (!existing.files.includes(file.path)) existing.files.push(file.path);
        if (classified.ambiguous) existing.ambiguous = true;
      } else {
        mappingIndex.set(key, {
          oldHex,
          newHex,
          family: classified.role,
          count: 1,
          files: [file.path],
          ambiguous: classified.ambiguous,
          exampleFrom: lit.raw,
          exampleTo: replacement,
        });
      }

      if (classified.ambiguous) {
        ambiguous.push({
          path: file.path,
          line: lineOf(file.text, lit.index),
          oldHex,
          newHex,
          reason: classified.reason ?? 'ambiguous',
        });
      }
    }

    if (edits.length) byPath.set(file.path, edits.sort((a, b) => b.index - a.index));
  }

  const duplicates = findDuplicateTokens(files);

  return {
    mappings: [...mappingIndex.values()].sort((a, b) => b.count - a.count),
    ambiguous,
    duplicates,
    byPath,
    totalReplacements,
  };
}

/** Apply precomputed edits (must be sorted descending by index). */
export function applyColorEdits(text: string, edits: Array<{ index: number; length: number; replacement: string }>): string {
  let out = text;
  for (const e of edits) {
    out = out.slice(0, e.index) + e.replacement + out.slice(e.index + e.length);
  }
  return out;
}

const ROOT_BLOCK = /(^|[^\w-])(:root|html:root)\s*\{/gi;
const PROP_RE = /(--[\w-]+)\s*:/g;

export function findDuplicateTokens(files: Array<{ path: string; text: string }>): DuplicateToken[] {
  const defs = new Map<string, Array<{ path: string; line: number }>>();

  for (const file of files) {
    if (!/\.(css|scss|sass|less)$/i.test(file.path)) continue;
    ROOT_BLOCK.lastIndex = 0;
    let match: RegExpExecArray | null;
    const text = file.text;
    while ((match = ROOT_BLOCK.exec(text))) {
      const start = match.index + match[0].length - 1; // at '{'
      let depth = 0;
      let end = start;
      for (let i = start; i < text.length; i++) {
        if (text[i] === '{') depth++;
        else if (text[i] === '}') {
          depth--;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      const block = text.slice(start, end);
      PROP_RE.lastIndex = 0;
      let prop: RegExpExecArray | null;
      while ((prop = PROP_RE.exec(block))) {
        const name = prop[1]!;
        const absIndex = start + prop.index;
        const list = defs.get(name) ?? [];
        list.push({ path: file.path, line: lineOf(text, absIndex) });
        defs.set(name, list);
      }
    }
  }

  const duplicates: DuplicateToken[] = [];
  for (const [name, locations] of defs) {
    const uniqueFiles = new Set(locations.map((l) => l.path));
    if (uniqueFiles.size > 1 || locations.length > 1) {
      // Same file twice still counts if two :root blocks
      if (locations.length > 1) duplicates.push({ name, locations });
    }
  }
  return duplicates;
}

/**
 * Transform a single file's text through the colour map. Used by the brand stage
 * when the map was built with a different pass — rebuilds edits for this text.
 */
export function transformColorsInText(
  path: string,
  text: string,
  old: OldPalette,
  palette: Palette,
): { text: string; count: number; ambiguous: AmbiguousColor[] } {
  if (!isColorEligible(path) || old.empty) return { text, count: 0, ambiguous: [] };
  const result = buildColorMap([{ path, text }], old, palette);
  const edits = result.byPath.get(path) ?? [];
  return { text: applyColorEdits(text, edits), count: edits.length, ambiguous: result.ambiguous };
}
