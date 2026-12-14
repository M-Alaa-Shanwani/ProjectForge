import { describe, expect, it } from 'vitest';
import { contrast, fromHex, toHex } from '../src/brand/color.js';
import { buildPalette } from '../src/brand/ramp.js';
import {
  markContrastRatio,
  nearestPassingStep,
  validateCategorical,
  validateTextContrast,
} from '../src/brand/validate.js';

describe('brand colour foundation', () => {
  it('anchors burgundy exactly at step 800', () => {
    const palette = buildPalette({ primary: '#74142F', accent: '#C6A04B' });
    expect(palette.primary.anchorStep).toBe(800);
    expect(palette.primary.hex(800)).toBe('#74142F');
    expect(palette.primary.anchorHex).toBe('#74142F');
  });

  it('keeps gold exact on its ramp', () => {
    const palette = buildPalette({ primary: '#74142F', accent: '#C6A04B' });
    expect(palette.accent.anchorHex).toBe('#C6A04B');
    expect(palette.accent.hex(palette.accent.anchorStep)).toBe('#C6A04B');
  });

  it('keeps ramp lightness monotone around the anchor', () => {
    const palette = buildPalette({ primary: '#74142F', accent: '#C6A04B' });
    const Ls = palette.primary.steps.map((s) => palette.primary.at(s).l);
    for (let i = 1; i < Ls.length; i++) {
      expect(Ls[i]!).toBeLessThan(Ls[i - 1]!);
    }
  });

  it('fails gold #C6A04B as a chart mark on white (below 3:1)', () => {
    const ratio = markContrastRatio('#C6A04B', '#ffffff');
    expect(ratio).toBeLessThan(3);
    const report = validateCategorical(['#C6A04B'], { mode: 'light', surface: '#ffffff' });
    const contrastCheck = report.checks.find((c) => c.name === 'Contrast vs surface')!;
    expect(contrastCheck.state).toBe('warn');
  });

  it('passes burgundy-600 + gold-600 as a light-mode categorical pair', () => {
    const report = validateCategorical(['#932845', '#A8853A'], { mode: 'light', surface: '#ffffff' });
    expect(report.ok).toBe(true);
    const contrastCheck = report.checks.find((c) => c.name === 'Contrast vs surface')!;
    expect(contrastCheck.state).toBe('pass');
  });

  it('picks a darker gold step that passes mark contrast', () => {
    const palette = buildPalette({ primary: '#74142F', accent: '#C6A04B' });
    const pick = nearestPassingStep(palette.accent, palette.accent.anchorStep, {
      mode: 'light',
      surface: fromHex('#ffffff'),
    });
    expect(contrast(pick.color, fromHex('#ffffff'))).toBeGreaterThanOrEqual(3);
    expect(toHex(pick.color).toUpperCase()).not.toBe('#C6A04B');
  });

  it('requires 4.5:1 for small text roles', () => {
    const gold = fromHex('#C6A04B');
    const white = fromHex('#ffffff');
    expect(validateTextContrast(gold, white).state).toBe('fail');
    const palette = buildPalette({ primary: '#74142F', accent: '#C6A04B' });
    const pick = nearestPassingStep(palette.accent, 700, { mode: 'light', surface: white, asText: true });
    expect(validateTextContrast(pick.color, white).state).toBe('pass');
  });
});
