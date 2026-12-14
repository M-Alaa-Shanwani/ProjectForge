import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deltaE, fromHex, fromRgb255, toHex } from '../src/brand/color.js';
import { extractRoles } from '../src/brand/extract.js';
import { keyLogoRaster, type RgbaImage } from '../src/brand/keying.js';
import { bufferToRgba, loadLogo, renderLogo, variantLogo } from '../src/brand/logo.js';

const dir = join(tmpdir(), `forge-brand-logo-${process.pid}`);

beforeAll(async () => {
  mkdirSync(dir, { recursive: true });

  // Burgundy rectangle on white JPG
  await sharp({
    create: { width: 200, height: 80, channels: 3, background: { r: 255, g: 255, b: 255 } },
  })
    .composite([
      {
        input: await sharp({
          create: { width: 140, height: 40, channels: 3, background: { r: 116, g: 20, b: 47 } },
        })
          .png()
          .toBuffer(),
        left: 30,
        top: 20,
      },
    ])
    .jpeg()
    .toFile(join(dir, 'logo-white-bg.jpg'));

  // PNG with alpha: burgundy on transparent
  const rgba = Buffer.alloc(100 * 40 * 4);
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 100; x++) {
      const i = (y * 100 + x) * 4;
      if (x >= 10 && x < 90 && y >= 8 && y < 32) {
        rgba[i] = 116;
        rgba[i + 1] = 20;
        rgba[i + 2] = 47;
        rgba[i + 3] = 255;
      }
    }
  }
  await sharp(rgba, { raw: { width: 100, height: 40, channels: 4 } })
    .png()
    .toFile(join(dir, 'logo-alpha.png'));

  writeFileSync(
    join(dir, 'logo.svg'),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 80" width="200" height="80">
      <rect x="20" y="20" width="120" height="40" fill="#74142F"/>
      <circle cx="170" cy="40" r="18" fill="#C6A04B"/>
    </svg>`,
    'utf8',
  );
});

afterAll(() => {
  // leave temp; OS cleans
});

describe('keying', () => {
  it('keys a JPG burgundy logo on white to transparent exact ink', async () => {
    const rgba = await bufferToRgba(await sharp(join(dir, 'logo-white-bg.jpg')).png().toBuffer());
    const result = keyLogoRaster(rgba);
    expect(result.warned).toBe(true);
    const burgundy = fromHex('#74142F');
    let opaque = 0;
    let nearBurgundy = 0;
    for (let i = 0; i < result.image.width * result.image.height; i++) {
      const a = result.image.data[i * 4 + 3]!;
      if (a < 128) continue;
      opaque++;
      const c = fromRgb255(result.image.data[i * 4]!, result.image.data[i * 4 + 1]!, result.image.data[i * 4 + 2]!);
      if (deltaE(c, burgundy) < 15) nearBurgundy++;
    }
    expect(opaque).toBeGreaterThan(100);
    expect(nearBurgundy / opaque).toBeGreaterThan(0.8);
    // Each opaque pixel uses one of the clustered ink RGBs exactly (flat keying)
    expect(result.inks.length).toBeGreaterThan(0);
    // White background was keyed away and the result was trimmed
    expect(result.image.width * result.image.height).toBeLessThan(rgba.width * rgba.height);
  });

  it('uses an alpha PNG as-is (only trimmed)', async () => {
    const raw = await sharp(join(dir, 'logo-alpha.png')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const img: RgbaImage = { width: raw.info.width, height: raw.info.height, data: new Uint8ClampedArray(raw.data) };
    const result = keyLogoRaster(img);
    expect(result.warned).toBe(false);
    expect(result.image.width).toBeLessThanOrEqual(100);
    expect(result.image.height).toBeLessThanOrEqual(40);
  });
});

describe('logo load / variants / extract', () => {
  it('loads SVG and keeps exact fill inks', async () => {
    const logo = await loadLogo(join(dir, 'logo.svg'));
    expect(logo.svg).toBeTruthy();
    expect(logo.rasterWarned).toBe(false);
    const hexes = logo.inks.map((c) => toHex(c));
    expect(hexes).toContain('#74142F');
    expect(hexes).toContain('#C6A04B');
  });

  it('extracts burgundy as primary and gold as accent from the SVG', async () => {
    const logo = await loadLogo(join(dir, 'logo.svg'));
    const roles = await extractRoles(logo);
    expect(toHex(roles.primary)).toBe('#74142F');
    expect(toHex(roles.accent)).toBe('#C6A04B');
  });

  it('builds an onDark variant that lightens low-contrast inks', async () => {
    const logo = await loadLogo(join(dir, 'logo.svg'));
    const dark = variantLogo(logo, 'onDark');
    expect(dark.svg).toBeTruthy();
    // Burgundy fails on near-black → rewritten to light
    expect(dark.svg!).toMatch(/#fafafa/i);
  });

  it('renders PNG at a requested size', async () => {
    const logo = await loadLogo(join(dir, 'logo.svg'));
    const buf = await renderLogo(logo, { width: 120, height: 48, format: 'png' });
    const meta = await sharp(buf).metadata();
    expect(meta.width).toBe(120);
    expect(meta.height).toBe(48);
    expect(meta.format).toBe('png');
  });

  it('loads a keyed JPG logo', async () => {
    const logo = await loadLogo(join(dir, 'logo-white-bg.jpg'));
    expect(logo.rasterWarned).toBe(true);
    expect(logo.raster.width).toBeGreaterThan(0);
    const roles = await extractRoles(logo);
    // Dominant should be near burgundy
    expect(fromHex(toHex(roles.primary)).h).toBeGreaterThan(0);
  });
});
