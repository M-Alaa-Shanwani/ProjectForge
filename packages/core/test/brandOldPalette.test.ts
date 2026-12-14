import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fromHex, toHex } from '../src/brand/color.js';
import { transformColorsInText } from '../src/brand/colorMap.js';
import { decodeIco } from '../src/brand/logo.js';
import { collectOldLogoInks } from '../src/brand/oldLogo.js';
import { detectOldPalette, scanColorOccurrences } from '../src/brand/oldPalette.js';
import { buildPalette } from '../src/brand/ramp.js';
import { prepareBrand } from '../src/brand/brandStage.js';
import { PathFilter } from '../src/files/pathFilter.js';
import { wantsBrand } from '../src/settings.js';

const root = join(tmpdir(), `forge-oldpalette-${process.pid}`);
const filter = new PathFilter({});

beforeAll(async () => {
  mkdirSync(join(root, 'img'), { recursive: true });
  mkdirSync(join(root, '.agents', 'demo'), { recursive: true });
  const logo = (a: string, b: string): Buffer =>
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 60"><rect width="140" height="60" fill="${a}"/><rect x="150" width="50" height="60" fill="${b}"/></svg>`);
  await sharp(logo('#75142F', '#C7A14B')).png().toFile(join(root, 'img', 'acme-logo.png'));
  // Code full of a library's blue and a vivid pink, with the brand colours a minority.
  const noise = Array.from({ length: 60 }, (_, i) => `.l${i} { color: #2684FF; background: #E34EF0; }`).join('\n');
  writeFileSync(join(root, 'site.css'), `${noise}\n:root { --brand: #74142F; --gold: #C6A04B; --app-error: #D63B3B; }\n`);
  writeFileSync(join(root, '.agents', 'demo', 'x.css'), '.a { color: #123ABC; }');
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('old palette from the old logo', () => {
  it('takes the roles from the logo, not from the most used colours in code, with the exact literals', async () => {
    const inks = await collectOldLogoInks({ sourceRoot: root, filter, oldName: 'Acme' });
    const old = detectOldPalette(scanColorOccurrences(root, filter), { oldLogoInks: inks });
    expect(toHex(old.primary!.center)).toBe('#74142F');
    expect(toHex(old.accent!.center)).toBe('#C6A04B');
  });

  it('ignores library and template logos when images carry the old name', async () => {
    const dir = join(root, 'mono');
    mkdirSync(join(dir, 'leptonx'), { recursive: true });
    const flat = (hex: string) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 60"><rect x="20" y="10" width="140" height="40" fill="${hex}"/></svg>`)).png();
    await flat('#4361EE').toFile(join(dir, 'leptonx', 'logo-dark.png'));
    const generic = await collectOldLogoInks({ sourceRoot: dir, filter, oldName: 'LegacyApp' });
    expect(generic.map((i) => toHex(i.color))).toContain('#4361EE');

    await flat('#C15F35').toFile(join(dir, 'legacyapp-logo.png'));
    writeFileSync(join(dir, 'a.css'), '.a { color: #C15F35; background: #465DFF; }');
    const inks = await collectOldLogoInks({ sourceRoot: dir, filter, oldName: 'LegacyApp' });
    const old = detectOldPalette(scanColorOccurrences(dir, filter), { oldLogoInks: inks });
    expect(toHex(old.primary!.center)).toBe('#C15F35');
    expect(old.accent).toBeUndefined();
    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps library blues, vivid reds and status tokens, and replaces both brand colours', async () => {
    const inks = await collectOldLogoInks({ sourceRoot: root, filter, oldName: 'Acme' });
    const old = detectOldPalette(scanColorOccurrences(root, filter), { oldLogoInks: inks });
    const css = [
      ':root {',
      '--brand: #74142F; --gold: #C6A04B;',
      '--link: #2684FF;',
      '--danger-ish: #FF0105;',
      '--app-error-light: #A33B4B;',
      '}',
      "const c = { success: '#7F1B38', brand: '#932845' };",
    ].join('\n');
    const { text } = transformColorsInText('t.scss', css, old, buildPalette({ primary: '#0B7A4B', accent: '#B05A7A' }));
    for (const kept of ['#2684FF', '#FF0105', '#A33B4B', '#7F1B38']) expect(text).toContain(kept);
    for (const gone of ['#74142F', '#C6A04B', '#932845']) expect(text).not.toContain(gone);
  });

  it('keeps tints tinted and leaves status rules and framework status colours', async () => {
    const old = detectOldPalette([], { overrides: { primary: '#74142F', accent: '#C6A04B' } });
    const palette = buildPalette({ primary: '#0B7A4B', accent: '#B05A7A' });
    const run = (css: string) => transformColorsInText('t.scss', css, old, palette).text;
    expect(run('.alert-danger { color: #93324D; }')).toContain('#93324D');
    expect(run('.x { background: #FEE2E2; }')).toContain('#FEE2E2');
    const tint = fromHex(/#\w{6}/.exec(run('.x { background: #F8E1E6; }'))![0]);
    expect(tint.c).toBeGreaterThan(0.015);
    expect(Math.abs(tint.h - fromHex('#0B7A4B').h)).toBeLessThan(20);
  });

  it('puts reds on both sides of 0° into one family', () => {
    const lit = (hex: string) => ({ path: 'a.css', line: 1, literal: { color: fromHex(hex), notation: 'hex6' as const, raw: hex, index: 0, length: 7 } });
    const old = detectOldPalette([lit('#B0285A'), lit('#A82F3A'), lit('#C6A04B')]);
    expect(old.families.filter((f) => f.role !== 'neutral')).toHaveLength(2);
  });

  it('ignores assistant tooling folders', () => {
    expect(scanColorOccurrences(root, filter).some((o) => o.path.includes('.agents'))).toBe(false);
  });

  it('never invents a new brand from old colours alone', async () => {
    expect(wantsBrand({ source: root, oldColors: { primary: '#74142F' } })).toBe(false);
    expect(await prepareBrand({ sourceRoot: root, oldColors: { primary: '#74142F' } })).toBeUndefined();
  });
});

describe('ICO bitmaps', () => {
  it('decodes classic 32-bit bitmap entries', async () => {
    const dib = Buffer.alloc(40 + 2 * 2 * 4 + 2 * 4);
    dib.writeUInt32LE(40, 0);
    dib.writeInt32LE(2, 4);
    dib.writeInt32LE(4, 8);
    dib.writeUInt16LE(1, 12);
    dib.writeUInt16LE(32, 14);
    // Bottom-up: the last stored row is the top row. Top-left pixel = burgundy.
    dib.set([47, 20, 116, 255], 40 + 8);
    const head = Buffer.alloc(22);
    head.writeUInt16LE(1, 2);
    head.writeUInt16LE(1, 4);
    head[6] = 2;
    head[7] = 2;
    head.writeUInt32LE(dib.length, 14);
    head.writeUInt32LE(22, 18);
    const [img] = await decodeIco(Buffer.concat([head, dib]));
    expect([...img!.data.subarray(0, 4)]).toEqual([116, 20, 47, 255]);
  });
});
