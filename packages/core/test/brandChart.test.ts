import { describe, expect, it } from 'vitest';
import { chooseChartPair } from '../src/brand/chart.js';
import { buildPalette } from '../src/brand/ramp.js';

describe('chart pair', () => {
  it.each(['#D81D27', '#0B7A4B', '#4361EE', '#74142F', '#8E24AA'])('a one-colour brand %s gets a second colour that passes', (hex) => {
    const chart = chooseChartPair(buildPalette({ primary: hex, accent: hex }));
    expect(chart.derived).toBe(true);
    expect(chart.pair[0]).not.toBe(chart.pair[1]);
    expect(chart.light.ok).toBe(true);
  });

  it('tells the two apart even when the brand colour itself misses a check', () => {
    const { pair, light } = chooseChartPair(buildPalette({ primary: '#C6A04B', accent: '#C6A04B' }));
    expect(pair[0]).not.toBe(pair[1]);
    expect(light.checks.find((c) => c.name === 'CVD separation')!.state).toBe('pass');
  });

  it('works in dark mode too for a red primary', () => {
    expect(chooseChartPair(buildPalette({ primary: '#D81D27', accent: '#D81D27' })).dark.ok).toBe(true);
  });

  it('keeps the own second colour of a two-colour brand', () => {
    const chart = chooseChartPair(buildPalette({ primary: '#74142F', accent: '#C6A04B' }));
    expect(chart.derived).toBe(false);
  });
});
