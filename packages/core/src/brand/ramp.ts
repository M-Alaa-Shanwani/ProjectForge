/**
 * OKLCH ramps 50–950 anchored on an exact brand colour, tinted neutrals, fixed status.
 */
import { fromHex, mixOklch, oklch, toHex, type OklchColor } from './color.js';

export const RAMP_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;
export type RampStep = (typeof RAMP_STEPS)[number];

/** Target lightness per step (light → dark). */
export const TARGET_L: Record<RampStep, number> = {
  50: 0.97,
  100: 0.93,
  200: 0.87,
  300: 0.79,
  400: 0.7,
  500: 0.61,
  600: 0.52,
  700: 0.44,
  800: 0.37,
  900: 0.29,
  950: 0.22,
};

export type RoleName = 'primary' | 'accent' | 'neutral' | 'success' | 'warning' | 'error' | 'info';

export interface ColorRamp {
  role: RoleName;
  /** Exact brand colour written at this step. */
  anchorStep: RampStep;
  anchorHex: string;
  colors: Record<RampStep, OklchColor>;
  steps: RampStep[];
  at(step: RampStep): OklchColor;
  hex(step: RampStep): string;
  /** Continuous colour at an arbitrary lightness (for mapping old literals). */
  atLightness(l: number): OklchColor;
}

export interface Palette {
  primary: ColorRamp;
  accent: ColorRamp;
  neutral: ColorRamp;
  success: ColorRamp;
  warning: ColorRamp;
  error: ColorRamp;
  info: ColorRamp;
}

/** Fixed status anchors (not derived from the logo). */
export const STATUS_ANCHORS: Record<'success' | 'warning' | 'error' | 'info', string> = {
  success: '#2E7D32',
  warning: '#ED6C02',
  error: '#D32F2F',
  info: '#0288D1',
};

function chromaBell(step: RampStep, anchor: RampStep): number {
  const ai = RAMP_STEPS.indexOf(anchor);
  const si = RAMP_STEPS.indexOf(step);
  const dist = Math.abs(si - ai) / Math.max(ai, RAMP_STEPS.length - 1 - ai, 1);
  // Full chroma at anchor, ~0.35 at the ends
  return 0.35 + 0.65 * (1 - dist) ** 1.2;
}

function pickAnchorStep(brandL: number): RampStep {
  let best: RampStep = 500;
  let bestDist = Infinity;
  for (const step of RAMP_STEPS) {
    const d = Math.abs(TARGET_L[step] - brandL);
    if (d < bestDist) {
      bestDist = d;
      best = step;
    }
  }
  return best;
}

/**
 * Piecewise-linear lightness: white end (1.0) → brand L at anchor → dark end (0.14),
 * so L stays monotone around the exact brand colour.
 */
function lightnessFor(step: RampStep, anchor: RampStep, brandL: number): number {
  if (step === anchor) return brandL;
  const si = RAMP_STEPS.indexOf(step);
  const ai = RAMP_STEPS.indexOf(anchor);
  if (si < ai) {
    // Toward white: interpolate from L=1 at a virtual step before 50 to brandL at anchor
    const t = (ai - si) / ai;
    // at si=0 (50): blend toward 1.0; nearer anchor → brandL
    const fromWhite = 1.0;
    return fromWhite + (brandL - fromWhite) * (1 - t);
  }
  // Toward black
  const span = RAMP_STEPS.length - 1 - ai;
  const t = (si - ai) / span;
  const darkEnd = 0.14;
  return brandL + (darkEnd - brandL) * t;
}

function buildRamp(role: RoleName, brand: OklchColor, options: { anchorStep?: RampStep; chromaScale?: number } = {}): ColorRamp {
  const anchorHex = toHex(brand);
  const anchorStep = options.anchorStep ?? pickAnchorStep(brand.l);
  const chromaScale = options.chromaScale ?? 1;
  const colors = {} as Record<RampStep, OklchColor>;

  for (const step of RAMP_STEPS) {
    if (step === anchorStep) {
      // Exact brand colour — never gamut-altered here; toHex clamps only for display elsewhere.
      colors[step] = { ...brand, alpha: 1 };
      continue;
    }
    const L = lightnessFor(step, anchorStep, brand.l);
    const C = brand.c * chromaBell(step, anchorStep) * chromaScale;
    colors[step] = oklch(L, C, brand.h, 1);
  }

  const ramp: ColorRamp = {
    role,
    anchorStep,
    anchorHex,
    colors,
    steps: [...RAMP_STEPS],
    at: (step) => colors[step],
    hex: (step) => (step === anchorStep ? anchorHex : toHex(colors[step])),
    atLightness(l: number) {
      // Find surrounding steps by their actual L and interpolate
      const ordered = RAMP_STEPS.map((s) => ({ s, c: colors[s] })).sort((a, b) => b.c.l - a.c.l);
      if (l >= ordered[0]!.c.l) return { ...ordered[0]!.c };
      if (l <= ordered[ordered.length - 1]!.c.l) return { ...ordered[ordered.length - 1]!.c };
      for (let i = 0; i < ordered.length - 1; i++) {
        const hi = ordered[i]!;
        const lo = ordered[i + 1]!;
        if (l <= hi.c.l && l >= lo.c.l) {
          const t = (hi.c.l - l) / (hi.c.l - lo.c.l || 1);
          return mixOklch(hi.c, lo.c, t);
        }
      }
      return { ...colors[anchorStep] };
    },
  };
  return ramp;
}

/** Warm tinted neutral: primary hue, very low chroma, charcoal at 900 unless given. */
export function buildNeutralRamp(primary: OklchColor, charcoalHex?: string): ColorRamp {
  const charcoal = charcoalHex ? fromHex(charcoalHex) : oklch(0.29, 0.008, primary.h, 1);
  const tint = oklch(charcoal.l, Math.min(0.012, Math.max(0.006, charcoal.c || 0.008)), primary.h, 1);
  return buildRamp('neutral', tint, { anchorStep: 900, chromaScale: 1 });
}

export function buildStatusRamp(role: 'success' | 'warning' | 'error' | 'info'): ColorRamp {
  return buildRamp(role, fromHex(STATUS_ANCHORS[role]));
}

export function buildPalette(input: {
  primary: string | OklchColor;
  accent: string | OklchColor;
  neutral?: string | OklchColor;
}): Palette {
  const primary = typeof input.primary === 'string' ? fromHex(input.primary) : input.primary;
  const accent = typeof input.accent === 'string' ? fromHex(input.accent) : input.accent;
  const neutralHex = input.neutral
    ? typeof input.neutral === 'string'
      ? input.neutral
      : toHex(input.neutral)
    : undefined;

  return {
    primary: buildRamp('primary', primary),
    accent: buildRamp('accent', accent),
    neutral: buildNeutralRamp(primary, neutralHex),
    success: buildStatusRamp('success'),
    warning: buildStatusRamp('warning'),
    error: buildStatusRamp('error'),
    info: buildStatusRamp('info'),
  };
}

/** Serialise a ramp to hex map for palette.json / tokens. */
export function rampToHexMap(ramp: ColorRamp): Record<string, string> {
  const out: Record<string, string> = {};
  for (const step of RAMP_STEPS) out[String(step)] = ramp.hex(step);
  return out;
}
