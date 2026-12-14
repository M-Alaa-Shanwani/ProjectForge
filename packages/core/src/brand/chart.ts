/** The two chart colours of a brand, with their data-viz checks on the light and dark surfaces. */
import { fromHex, hueDistance, oklch, toHex } from './color.js';
import type { Palette } from './ramp.js';
import { BAND, nearestPassingStep, validateCategorical, type ValidationReport } from './validate.js';

export interface ChartPair {
  pair: [string, string];
  light: ValidationReport;
  dark: ValidationReport;
  /** True when the brand has no usable second hue, so the second colour is computed for charts only. */
  derived: boolean;
}

/** Closer hues than this are one colour to a chart reader. */
const SAME_HUE = 40;
/** Below this the hue of a colour means nothing. */
const GRAY = 0.04;
/** Checks that depend on the second colour. */
const PAIR_CHECKS = new Set(['CVD separation', 'Normal-vision floor', 'Contrast vs surface']);
/** Away from the brand hue, the opposite first. */
const ROTATIONS = [180, 150, 210, 120, 240, 90, 270, 60, 300];

export function chooseChartPair(palette: Palette): ChartPair {
  const white = { mode: 'light' as const, surface: fromHex('#ffffff') };
  const first = nearestPassingStep(palette.primary, 600, white).color;
  const check = (second: string, derived: boolean): ChartPair => {
    const pair: [string, string] = [toHex(first), second];
    return {
      pair,
      light: validateCategorical(pair, { mode: 'light' }),
      dark: validateCategorical(pair, { mode: 'dark', surface: palette.neutral.hex(950) }),
      derived,
    };
  };

  const own = nearestPassingStep(palette.accent, 600, white).color;
  const brand = check(toHex(own), false);
  // A real second hue stays the brand's own even when a check warns about it.
  const oneColour = own.c < GRAY || hueDistance(own.h, first.h) < SAME_HUE;
  if (brand.light.ok || !oneColour) return brand;

  const [lo, hi] = [Math.max(BAND.light[0], BAND.dark[0]), Math.min(BAND.light[1], BAND.dark[1])];
  const candidates = ROTATIONS.flatMap((turn) =>
    [0.6, 0.55, 0.5, 0.65].filter((l) => l >= lo && l <= hi).map((l) => check(toHex(oklch(l, 0.12, (first.h + turn) % 360)), true)),
  ).filter((c) => c.light.checks.every((k) => !PAIR_CHECKS.has(k.name) || k.state === 'pass'));
  // The first colour may miss a check of its own; the two are still told apart.
  return candidates.find((c) => c.light.ok && c.dark.ok) ?? candidates.find((c) => c.light.ok) ?? candidates[0] ?? brand;
}
