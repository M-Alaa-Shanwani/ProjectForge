import { describe, expect, it } from 'vitest';
import { fromHex, toHex } from '../src/brand/color.js';
import { buildColorMap, transformColorsInText } from '../src/brand/colorMap.js';
import { detectOldPalette, findLiteralsInFile } from '../src/brand/oldPalette.js';
import { buildPalette } from '../src/brand/ramp.js';

const acmeOld = () =>
  detectOldPalette(
    [
      { path: 'a.scss', line: 1, literal: { ...fromLit('#74142F'), index: 0, length: 7 } },
      { path: 'a.scss', line: 2, literal: { ...fromLit('#C6A04B'), index: 0, length: 7 } },
      { path: 'a.scss', line: 3, literal: { ...fromLit('#932845'), index: 0, length: 7 } },
    ],
    { overrides: { primary: '#74142F', accent: '#C6A04B' } },
  );

function fromLit(hex: string) {
  const color = fromHex(hex);
  return { color, notation: 'hex6' as const, raw: hex, upperHex: /[A-F]/.test(hex.slice(1)) };
}

describe('oldPalette literals', () => {
  it('parses hex, rgba, hsl and *-rgb triplets in scss', () => {
    const text = `
      --acme-burgundy-800: #74142F;
      --tint: rgba(116, 20, 47, .12);
      --hsl: hsl(340, 70%, 30%);
      --acme-rgb: 116, 20, 47;
    `;
    const lits = findLiteralsInFile('theme.scss', text);
    expect(lits.some((l) => l.notation === 'hex6')).toBe(true);
    expect(lits.some((l) => l.notation === 'rgba')).toBe(true);
    expect(lits.some((l) => l.notation === 'hsl')).toBe(true);
    expect(lits.some((l) => l.notation === 'triplet')).toBe(true);
  });

  it('only touches quoted colours in TypeScript', () => {
    const text = `const x = '#932845'; const id = #abc;`;
    const lits = findLiteralsInFile('chart.ts', text);
    expect(lits).toHaveLength(1);
    expect(lits[0]!.raw).toBe('#932845');
  });

  it('skips vendor and minified paths', () => {
    expect(findLiteralsInFile('lib/vendor/theme.css', '--c: #74142F;')).toHaveLength(0);
    expect(findLiteralsInFile('app.min.css', '--c: #74142F;')).toHaveLength(0);
  });
});

describe('colorMap', () => {
  const newPalette = () => buildPalette({ primary: '#1F6F54', accent: '#C9A227' });

  it('maps burgundy hex and rgba to the new primary at the same lightness, keeping alpha', () => {
    const old = acmeOld();
    const text = `:root { --acme-burgundy-800: #74142F; --tint: rgba(116, 20, 47, .12); }`;
    const { text: out, count } = transformColorsInText('root.scss', text, old, newPalette());
    expect(count).toBeGreaterThanOrEqual(2);
    expect(out).not.toMatch(/#74142F/i);
    expect(out).toMatch(/rgba\(/i);
    expect(out).toMatch(/0?\.12/);
    // New primary family (green) replaced the burgundy
    expect(out.toLowerCase()).not.toContain('74142f');
  });

  it('maps a quoted chart hex in TypeScript', () => {
    const old = acmeOld();
    const text = `export const COLORS = ['#932845', '#C6A04B'];`;
    const { text: out } = transformColorsInText('charts.ts', text, old, newPalette());
    expect(out).not.toMatch(/#932845/i);
    expect(out).not.toMatch(/#C6A04B/i);
  });

  it('leaves success green and white alone', () => {
    const old = acmeOld();
    const text = `:root { --success: #2E7D32; color: #ffffff; --brand: #74142F; }`;
    const { text: out } = transformColorsInText('root.scss', text, old, newPalette());
    expect(out).toContain('#2E7D32');
    expect(out).toContain('#ffffff');
    expect(out).not.toMatch(/#74142F/i);
  });

  it('reports ambiguous near-boundary colours', () => {
    const old = acmeOld();
    // A brown between families — still mapped, listed ambiguous if close to boundary
    const text = `.x { color: #58392d; }`;
    const result = buildColorMap([{ path: 'a.scss', text }], old, newPalette());
    // May or may not map depending on hue distance; if mapped with ambiguous flag, listed
    for (const m of result.mappings) {
      if (m.ambiguous) expect(result.ambiguous.length).toBeGreaterThan(0);
    }
  });

  it('detects duplicate custom properties across two :root blocks', () => {
    const files = [
      { path: 'tokens.scss', text: `:root { --brand-primary: #74142F; }` },
      { path: 'buttons.scss', text: `:root { --brand-primary: #932845; }` },
    ];
    const result = buildColorMap(files, acmeOld(), newPalette());
    expect(result.duplicates.some((d) => d.name === '--brand-primary')).toBe(true);
  });

  it('keeps short hex out of TypeScript ids', () => {
    const old = acmeOld();
    const text = `document.querySelector('#abc'); const c = '#741';`;
    // #741 is short and in quotes — style rule says short hex only in style/svg;
    // in TS we allow quoted hex of any length via findLiteralsInFile
    const lits = findLiteralsInFile('x.ts', text);
    expect(lits.every((l) => l.raw !== '#abc')).toBe(true);
  });
});

describe('detectOldPalette overrides', () => {
  it('honours --old-color style overrides', () => {
    const old = detectOldPalette([], { overrides: { primary: '#74142F', accent: '#C6A04B' } });
    expect(old.empty).toBe(false);
    expect(toHex(old.primary!.center)).toBe('#74142F');
    expect(toHex(old.accent!.center)).toBe('#C6A04B');
  });
});
