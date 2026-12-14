import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { fromHex } from '../src/brand/color.js';
import { loadLogo, rasterizeSvg, writeIco } from '../src/brand/logo.js';
import { detectOldPalette } from '../src/brand/oldPalette.js';
import { findLogoSlots, prepareSlotReplacements } from '../src/brand/slots.js';
import { PathFilter } from '../src/files/pathFilter.js';

const root = join(tmpdir(), `forge-slots-${process.pid}`);

beforeAll(async () => {
  mkdirSync(join(root, 'assets', 'logo'), { recursive: true });
  mkdirSync(join(root, 'assets', 'misc'), { recursive: true });

  // Wordmark: wide burgundy on transparent
  const wm = Buffer.alloc(200 * 60 * 4);
  for (let y = 10; y < 50; y++) {
    for (let x = 20; x < 180; x++) {
      const i = (y * 200 + x) * 4;
      wm[i] = 116;
      wm[i + 1] = 20;
      wm[i + 2] = 47;
      wm[i + 3] = 255;
    }
  }
  await sharp(wm, { raw: { width: 200, height: 60, channels: 4 } }).png().toFile(join(root, 'assets/logo/acme-logo.png'));

  // White logo for dark backgrounds
  const white = Buffer.alloc(200 * 60 * 4);
  for (let y = 10; y < 50; y++) {
    for (let x = 20; x < 180; x++) {
      const i = (y * 200 + x) * 4;
      white[i] = 255;
      white[i + 1] = 255;
      white[i + 2] = 255;
      white[i + 3] = 255;
    }
  }
  await sharp(white, { raw: { width: 200, height: 60, channels: 4 } }).png().toFile(join(root, 'assets/logo/logo-white.png'));

  // Square mark
  const mark = Buffer.alloc(64 * 64 * 4);
  for (let y = 8; y < 56; y++) {
    for (let x = 8; x < 56; x++) {
      const i = (y * 64 + x) * 4;
      mark[i] = 116;
      mark[i + 1] = 20;
      mark[i + 2] = 47;
      mark[i + 3] = 255;
    }
  }
  await sharp(mark, { raw: { width: 64, height: 64, channels: 4 } }).png().toFile(join(root, 'assets/logo/acme-favicon.png'));

  // favicon.ico with two PNG sizes
  const p16 = await sharp(mark, { raw: { width: 64, height: 64, channels: 4 } }).resize(16, 16).png().toBuffer();
  const p32 = await sharp(mark, { raw: { width: 64, height: 64, channels: 4 } }).resize(32, 32).png().toBuffer();
  writeFileSync(join(root, 'favicon.ico'), writeIco([
    { width: 16, height: 16, png: p16 },
    { width: 32, height: 32, png: p32 },
  ]));

  // Wrapper SVG
  const wrapPng = await sharp(wm, { raw: { width: 200, height: 60, channels: 4 } }).png().toBuffer();
  writeFileSync(
    join(root, 'assets/logo/acme-signature.svg'),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 60" width="200" height="60"><image href="data:image/png;base64,${wrapPng.toString('base64')}" width="200" height="60"/></svg>`,
    'utf8',
  );

  // Placeholder logo that is NOT the old brand (blue)
  const ph = Buffer.alloc(80 * 80 * 4);
  for (let y = 10; y < 70; y++) {
    for (let x = 10; x < 70; x++) {
      const i = (y * 80 + x) * 4;
      ph[i] = 30;
      ph[i + 1] = 100;
      ph[i + 2] = 200;
      ph[i + 3] = 255;
    }
  }
  await sharp(ph, { raw: { width: 80, height: 80, channels: 4 } }).png().toFile(join(root, 'assets/misc/logo-placeholder.png'));

  // New logos for replacement
  writeFileSync(
    join(root, 'new-wordmark.svg'),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 60"><rect x="10" y="15" width="160" height="30" fill="#1F6F54"/><circle cx="180" cy="30" r="12" fill="#C9A227"/></svg>`,
    'utf8',
  );
  writeFileSync(
    join(root, 'new-mark.svg'),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="24" fill="#1F6F54"/></svg>`,
    'utf8',
  );
});

describe('logo slots', () => {
  it('finds wordmark, white logo, mark, favicon, wrapper SVG; skips non-brand placeholder', async () => {
    const oldPalette = detectOldPalette([], { overrides: { primary: '#74142F', accent: '#C6A04B' } });
    const slots = await findLogoSlots({
      sourceRoot: root,
      filter: new PathFilter({ useDefaults: false }),
      oldName: 'Acme',
      oldPalette,
    });

    const by = (re: RegExp) => slots.find((s) => re.test(s.sourcePath.replace(/\\/g, '/')));
    expect(by(/acme-logo\.png$/i)?.decision).toBe('replace');
    expect(by(/acme-logo\.png$/i)?.kind).toBe('wordmark');
    expect(by(/logo-white\.png$/i)?.decision).toBe('replace');
    expect(by(/logo-white\.png$/i)?.variant).toBe('onDark');
    expect(by(/acme-favicon\.png$/i)?.kind).toBe('mark');
    expect(by(/favicon\.ico$/i)?.decision).toBe('replace');
    expect(by(/acme-signature\.svg$/i)?.isSvgWrapper).toBe(true);
    expect(by(/logo-placeholder\.png$/i)?.decision).toBe('skip');
  });

  it('renders replacements at the original size and format', async () => {
    const oldPalette = detectOldPalette([], { overrides: { primary: '#74142F', accent: '#C6A04B' } });
    let slots = await findLogoSlots({
      sourceRoot: root,
      filter: new PathFilter({ useDefaults: false }),
      oldName: 'Acme',
      oldPalette,
    });
    const wordmark = await loadLogo(join(root, 'new-wordmark.svg'));
    const mark = await loadLogo(join(root, 'new-mark.svg'));
    slots = await prepareSlotReplacements(slots, { wordmark, mark });

    const logo = slots.find((s) => /acme-logo\.png$/i.test(s.sourcePath))!;
    expect(logo.content).toBeTruthy();
    const meta = await sharp(logo.content!).metadata();
    expect(meta.width).toBe(200);
    expect(meta.height).toBe(60);
    expect(meta.format).toBe('png');

    const ico = slots.find((s) => /favicon\.ico$/i.test(s.sourcePath))!;
    expect(ico.content!.length).toBeGreaterThan(100);

    const wrap = slots.find((s) => /signature\.svg$/i.test(s.sourcePath))!;
    expect(wrap.content!.toString('utf8')).toMatch(/<image/i);
    expect(wrap.content!.toString('utf8')).toMatch(/viewBox="0 0 200 60"/);
  });

  it('reads marks on white, skips foreign logos and photos, and writes vectors in their own coordinates', async () => {
    const dir = join(root, 'more');
    mkdirSync(dir, { recursive: true });
    const svgPng = (body: string, w = 200, h = 80) =>
      sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${body}</svg>`)).png();
    // Brand ink on an opaque white page: not "light ink", so it must not get the dark-background variant.
    await svgPng('<rect width="200" height="80" fill="#fff"/><rect x="40" y="20" width="120" height="40" fill="#74142F"/>').toFile(join(dir, 'page-logo.png'));
    // A payment provider on white: mostly white, but its ink is blue.
    await svgPng('<rect width="200" height="80" fill="#fff"/><rect x="60" y="25" width="60" height="20" fill="#1434CB"/>').toFile(join(dir, 'visa-logo.png'));
    // White lettering with a little gold.
    await svgPng('<rect x="10" y="10" width="140" height="60" fill="#fff"/><rect x="160" y="10" width="30" height="60" fill="#C6A04B"/>').toFile(join(dir, 'light-logo.png'));
    await svgPng('<rect width="64" height="64" fill="#74142F"/><circle cx="32" cy="32" r="14" fill="#C6A04B"/>', 64, 64).toFile(join(dir, 'apple-touch-icon.png'));
    writeFileSync(join(dir, 'bookmark.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path stroke-width="2" d="M0 0h24v24z" fill="#000"/></svg>');
    writeFileSync(join(dir, 'header-logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100"><path stroke-width="2" d="M20 20h260v60H20z" fill="#74142F"/></svg>');

    let slots = await findLogoSlots({
      sourceRoot: dir,
      filter: new PathFilter({ useDefaults: false }),
      oldName: 'Acme',
      oldPalette: detectOldPalette([], { overrides: { primary: '#74142F', accent: '#C6A04B' } }),
    });
    const by = (name: string) => slots.find((s) => s.sourcePath === name);
    expect(by('page-logo.png')).toMatchObject({ decision: 'replace', variant: 'onLight' });
    expect(by('visa-logo.png')?.decision).toBe('skip');
    expect(by('light-logo.png')).toMatchObject({ decision: 'replace', variant: 'onDark' });
    expect(by('bookmark.svg')).toBeUndefined();
    expect(by('header-logo.svg')).toMatchObject({ decision: 'replace', width: 300, height: 100, kind: 'wordmark' });

    const green = '#1F6F54';
    slots = await prepareSlotReplacements(slots, {
      wordmark: await loadLogo(join(root, 'new-wordmark.svg')),
      mark: await loadLogo(join(root, 'new-mark.svg')),
      mapBackground: (c) => (c.c > 0.04 ? fromHex(green) : c),
    });
    // 200×60 artwork in a 300×100 box: scaled to fit, so its left bar starts at x ≈ 15 and ends near 255.
    const vector = rasterizeSvg(by('header-logo.svg')!.content!.toString('utf8'), 300);
    const alpha = (x: number, y: number) => vector.data[(y * vector.width + x) * 4 + 3]!;
    expect(alpha(8, 50)).toBe(0);
    expect(alpha(230, 50)).toBe(255);
    // The green mark on the green icon must turn light, not vanish.
    const icon = await sharp(by('apple-touch-icon.png')!.content!).raw().toBuffer({ resolveWithObject: true });
    const centre = (32 * icon.info.width + 32) * icon.info.channels;
    expect(icon.data[centre]!).toBeGreaterThan(200);
    expect([...icon.data.subarray(0, 3)]).toEqual([0x1f, 0x6f, 0x54]); // backdrop fills the whole tile
  });
});
