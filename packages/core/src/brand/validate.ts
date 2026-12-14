/**
 * Data-viz palette checks ported from the dataviz skill's validate_palette.js:
 * lightness band, chroma floor, CVD separation (Machado 2009), normal-vision
 * floor, contrast vs surface, ordinal ramp checks, and text contrast.
 *
 * Machado, Oliveira & Fernandes (2009) CVD transforms at severity 1.0 (linear RGB)
 * are part of the standard — thresholds are calibrated to that simulation.
 */
import {
  contrast,
  deltaE,
  fromHex,
  fromRgb255,
  toHex,
  toRgb255,
  type OklchColor,
} from './color.js';
import type { ColorRamp, RampStep } from './ramp.js';

export type CheckState = 'pass' | 'fail' | 'warn';

export interface CheckResult {
  name: string;
  state: CheckState;
  detail: string;
}

export interface ValidationReport {
  checks: CheckResult[];
  ok: boolean;
}

export type VizMode = 'light' | 'dark';

const BAND: Record<VizMode, [number, number]> = { light: [0.43, 0.78], dark: [0.48, 0.7] };
const CHROMA_FLOOR = 0.1;
const CVD_TARGET = 8.0;
const CVD_FLOOR = 6.0;
const NORMAL_FLOOR = 15.0;
const CONTRAST_MIN = 3.0;
const DEFAULT_SURFACE: Record<VizMode, string> = { light: '#ffffff', dark: '#191919' };
const ORDINAL_MIN_DL = 0.06;
const ORDINAL_LIGHT_FLOOR = 2.0;
const TEXT_CONTRAST = 4.5;

/** Machado 2009 severity-1.0 matrices (linear RGB). */
const MACHADO = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritan: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
} as const;

type CvdKind = keyof typeof MACHADO;

function s2lin(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linChannels(color: OklchColor): [number, number, number] {
  const [r, g, b] = toRgb255(color);
  return [s2lin(r / 255), s2lin(g / 255), s2lin(b / 255)];
}

function simulate(color: OklchColor, kind: CvdKind): OklchColor {
  const [r, g, b] = linChannels(color);
  const M = MACHADO[kind];
  const clamp = (c: number) => Math.max(0, Math.min(1, c));
  const lr = clamp(M[0][0]! * r + M[0][1]! * g + M[0][2]! * b);
  const lg = clamp(M[1][0]! * r + M[1][1]! * g + M[1][2]! * b);
  const lb = clamp(M[2][0]! * r + M[2][1]! * g + M[2][2]! * b);
  // Convert linear → sRGB for fromRgb255 path via gamma
  const lin2s = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
  return fromRgb255(Math.round(lin2s(lr) * 255), Math.round(lin2s(lg) * 255), Math.round(lin2s(lb) * 255));
}

function deltaESim(a: OklchColor, b: OklchColor, kind?: CvdKind): number {
  if (!kind) return deltaE(a, b);
  return deltaE(simulate(a, kind), simulate(b, kind));
}

function asColors(palette: Array<string | OklchColor>): OklchColor[] {
  return palette.map((c) => (typeof c === 'string' ? fromHex(c) : c));
}

export function validateCategorical(
  palette: Array<string | OklchColor>,
  options: { mode?: VizMode; surface?: string | OklchColor; pairs?: 'adjacent' | 'all' } = {},
): ValidationReport {
  const mode = options.mode ?? 'light';
  const surface =
    typeof options.surface === 'string'
      ? fromHex(options.surface)
      : (options.surface ?? fromHex(DEFAULT_SURFACE[mode]));
  const pairs = options.pairs ?? 'adjacent';
  const colors = asColors(palette);
  const [lo, hi] = BAND[mode];
  const checks: CheckResult[] = [];
  let ok = true;

  const offband = colors
    .filter((c) => c.l < lo || c.l > hi)
    .map((c) => [toHex(c), +c.l.toFixed(3)] as const);
  if (offband.length) ok = false;
  checks.push({
    name: 'Lightness band',
    state: offband.length ? 'fail' : 'pass',
    detail: offband.length
      ? `outside band: ${JSON.stringify(offband)}`
      : `all ${colors.length} inside L ${lo}–${hi}`,
  });

  const lowc = colors.filter((c) => c.c < CHROMA_FLOOR).map((c) => [toHex(c), +c.c.toFixed(3)] as const);
  if (lowc.length) ok = false;
  checks.push({
    name: 'Chroma floor',
    state: lowc.length ? 'fail' : 'pass',
    detail: lowc.length
      ? `below floor (reads gray): ${JSON.stringify(lowc)}`
      : `all ${colors.length} >= ${CHROMA_FLOOR}`,
  });

  const n = colors.length;
  const pairlist: Array<[number, number]> =
    pairs === 'all'
      ? Array.from({ length: n }, (_, i) => Array.from({ length: n - i - 1 }, (_, k) => [i, i + 1 + k] as [number, number])).flat()
      : Array.from({ length: Math.max(0, n - 1) }, (_, i) => [i, i + 1] as [number, number]);
  const label = pairs === 'all' ? 'all-pairs' : 'adjacent';

  let worst: [number, CvdKind, OklchColor, OklchColor] | null = null;
  for (const kind of ['protan', 'deutan'] as CvdKind[]) {
    for (const [i, j] of pairlist) {
      const d = deltaESim(colors[i]!, colors[j]!, kind);
      if (worst === null || d < worst[0]) worst = [d, kind, colors[i]!, colors[j]!];
    }
  }
  const tri = pairlist.length
    ? Math.min(...pairlist.map(([i, j]) => deltaESim(colors[i]!, colors[j]!, 'tritan')))
    : 99;
  const wd = worst ? worst[0] : 99;
  const cvdState: CheckState = wd >= CVD_TARGET ? 'pass' : wd >= CVD_FLOOR ? 'warn' : 'fail';
  if (cvdState === 'fail') ok = false;
  checks.push({
    name: 'CVD separation',
    state: cvdState,
    detail: worst
      ? `worst ${label} ${toHex(worst[3])}↔${toHex(worst[2])} ΔE ${wd.toFixed(1)} (${worst[1]}) · tritan ${tri.toFixed(1)}`
      : 'n/a',
  });

  let nworst: [number, OklchColor, OklchColor] | null = null;
  for (const [i, j] of pairlist) {
    const d = deltaESim(colors[i]!, colors[j]!);
    if (nworst === null || d < nworst[0]) nworst = [d, colors[i]!, colors[j]!];
  }
  const nd = nworst ? nworst[0] : 99;
  if (nd < NORMAL_FLOOR) ok = false;
  checks.push({
    name: 'Normal-vision floor',
    state: nd >= NORMAL_FLOOR ? 'pass' : 'fail',
    detail: nworst
      ? `worst ${label} ${toHex(nworst[2])}↔${toHex(nworst[1])} ΔE ${nd.toFixed(1)} (normal)` +
        (nd >= NORMAL_FLOOR ? '' : ` — below ${NORMAL_FLOOR}, hard to tell apart even with full color vision`)
      : 'n/a',
  });

  const low = colors
    .filter((c) => contrast(c, surface) < CONTRAST_MIN)
    .map((c) => [toHex(c), +contrast(c, surface).toFixed(2)] as const);
  checks.push({
    name: 'Contrast vs surface',
    state: low.length ? 'warn' : 'pass',
    detail: low.length
      ? `below ${CONTRAST_MIN}:1 — relief required (visible labels or table view): ${JSON.stringify(low)}`
      : `all ${colors.length} >= ${CONTRAST_MIN}:1`,
  });

  return { checks, ok };
}

export function validateOrdinal(
  palette: Array<string | OklchColor>,
  options: { mode?: VizMode; surface?: string | OklchColor } = {},
): ValidationReport {
  const mode = options.mode ?? 'light';
  const surface =
    typeof options.surface === 'string'
      ? fromHex(options.surface)
      : (options.surface ?? fromHex(DEFAULT_SURFACE[mode]));
  const colors = asColors(palette);
  const checks: CheckResult[] = [];
  let ok = true;
  const Ls = colors.map((c) => c.l);

  const order = [...Ls.keys()].sort((a, b) => Ls[a]! - Ls[b]!);
  const fwd = order.every((v, i) => v === i);
  const rev = order.every((v, i) => v === Ls.length - 1 - i);
  const mono = fwd || rev;
  if (!mono) ok = false;
  checks.push({
    name: 'Lightness monotone',
    state: mono ? 'pass' : 'fail',
    detail: mono ? 'steps read light→dark' : `out of order — L values ${JSON.stringify(Ls.map((l) => +l.toFixed(3)))}`,
  });

  const gaps = Ls.slice(1).map((l, i) => Math.abs(l - Ls[i]!));
  const thin = gaps
    .map((g, i) => [toHex(colors[i]!), toHex(colors[i + 1]!), g] as const)
    .filter(([, , g]) => g < ORDINAL_MIN_DL)
    .map(([a, b, g]) => [a, b, +g.toFixed(3)]);
  if (thin.length) ok = false;
  checks.push({
    name: 'Adjacent ΔL',
    state: thin.length ? 'fail' : 'pass',
    detail: thin.length ? `steps too close: ${JSON.stringify(thin)}` : `all gaps >= ${ORDINAL_MIN_DL}`,
  });

  const byL = [...colors].sort((a, b) => a.l - b.l);
  const lightest = mode === 'light' ? byL[byL.length - 1]! : byL[0]!;
  const cr = contrast(lightest, surface);
  if (cr < ORDINAL_LIGHT_FLOOR) ok = false;
  checks.push({
    name: 'Light-end contrast',
    state: cr >= ORDINAL_LIGHT_FLOOR ? 'pass' : 'fail',
    detail:
      `${toHex(lightest)} at ${cr.toFixed(2)}:1 vs surface` +
      (cr >= ORDINAL_LIGHT_FLOOR ? '' : ` — below ${ORDINAL_LIGHT_FLOOR}:1 floor`),
  });

  const hues = colors.map((c) => c.h);
  let spread = hues.length ? Math.max(...hues) - Math.min(...hues) : 0;
  if (spread > 180) spread = 360 - spread;
  const oneHue = spread <= 40;
  if (!oneHue) ok = false;
  checks.push({
    name: 'Single hue',
    state: oneHue ? 'pass' : 'fail',
    detail: `hue spread ${spread.toFixed(0)}°` + (oneHue ? '' : ' — >40°, not a one-hue ramp'),
  });

  return { checks, ok };
}

export function validateTextContrast(
  text: string | OklchColor,
  surface: string | OklchColor,
  minRatio = TEXT_CONTRAST,
): CheckResult {
  const t = typeof text === 'string' ? fromHex(text) : text;
  const s = typeof surface === 'string' ? fromHex(surface) : surface;
  const cr = contrast(t, s);
  return {
    name: 'Text contrast',
    state: cr >= minRatio ? 'pass' : 'fail',
    detail: `${toHex(t)} on ${toHex(s)} = ${cr.toFixed(2)}:1 (need ${minRatio}:1)`,
  };
}

/** True when a colour passes mark contrast (>= 3:1) on the surface. */
export function passesMarkContrast(color: OklchColor, surface: OklchColor): boolean {
  return contrast(color, surface) >= CONTRAST_MIN;
}

/**
 * Walk a ramp from the preferred step toward darker/lighter until the colour
 * passes mark (3:1) or text (4.5:1) contrast on the surface.
 * Prefers steps that also sit in the mode lightness band and above the chroma
 * floor; falls back to contrast-only so a usable step is always offered.
 * Never alters the brand hex at the anchor — returns a (possibly different) step.
 */
export function nearestPassingStep(
  ramp: ColorRamp,
  preferredStep: RampStep,
  options: { mode?: VizMode; surface?: OklchColor; asText?: boolean } = {},
): { step: RampStep; color: OklchColor; report: ValidationReport | CheckResult } {
  const mode = options.mode ?? 'light';
  const surface = options.surface ?? fromHex(DEFAULT_SURFACE[mode]);
  const steps = ramp.steps;
  const preferredIdx = steps.indexOf(preferredStep);
  const order: RampStep[] = [];
  for (let d = 0; d < steps.length; d++) {
    if (d === 0) order.push(steps[preferredIdx]!);
    else {
      if (preferredIdx + d < steps.length) order.push(steps[preferredIdx + d]!);
      if (preferredIdx - d >= 0) order.push(steps[preferredIdx - d]!);
    }
  }
  const seen = new Set<number>();
  const unique = order.filter((s) => (seen.has(s) ? false : (seen.add(s), true)));
  const [lo, hi] = BAND[mode];

  const trySteps = (strict: boolean): { step: RampStep; color: OklchColor; report: ValidationReport | CheckResult } | undefined => {
    for (const step of unique) {
      const color = ramp.at(step);
      if (options.asText) {
        const check = validateTextContrast(color, surface);
        if (check.state === 'pass') return { step, color, report: check };
        continue;
      }
      if (strict) {
        if (color.l < lo || color.l > hi) continue;
        if (color.c < CHROMA_FLOOR) continue;
      }
      if (!passesMarkContrast(color, surface)) continue;
      return {
        step,
        color,
        report: validateCategorical([toHex(color)], { mode, surface }),
      };
    }
    return undefined;
  };

  return (
    trySteps(true) ??
    trySteps(false) ?? {
      step: preferredStep,
      color: ramp.at(preferredStep),
      report: {
        checks: [{ name: 'Nearest passing step', state: 'fail', detail: 'no ramp step passed' }],
        ok: false,
      },
    }
  );
}

/** Convenience: does `#C6A04B` fail 3:1 on white? Used by tests. */
export function markContrastRatio(hex: string, surfaceHex = '#ffffff'): number {
  return contrast(fromHex(hex), fromHex(surfaceHex));
}

export { BAND, CHROMA_FLOOR, CONTRAST_MIN, DEFAULT_SURFACE, NORMAL_FLOOR, TEXT_CONTRAST };
