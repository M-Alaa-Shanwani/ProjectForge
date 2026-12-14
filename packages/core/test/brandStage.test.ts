import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prepareBrand } from '../src/brand/brandStage.js';
import { clone } from '../src/engine.js';

const root = join(tmpdir(), `forge-brand-stage-${process.pid}`);
const source = join(root, 'src');
const target = join(root, 'out');
const dryTarget = join(root, 'dry');

beforeAll(async () => {
  mkdirSync(join(source, 'assets', 'logo'), { recursive: true });
  writeFileSync(
    join(source, 'theme.scss'),
    `:root {\n  --brand: #74142F;\n  --accent: #C6A04B;\n  --success: #2E7D32;\n}\n.btn { color: rgba(116, 20, 47, 0.12); }\n`,
    'utf8',
  );
  writeFileSync(join(source, 'app.ts'), `export const CHART = ['#932845', '#C6A04B'];\n`, 'utf8');
  writeFileSync(join(source, 'VendorApp.csproj'), `<Project><PropertyGroup><RootNamespace>VendorApp</RootNamespace></PropertyGroup></Project>\n`, 'utf8');

  const rgba = Buffer.alloc(120 * 40 * 4);
  for (let y = 5; y < 35; y++) {
    for (let x = 10; x < 110; x++) {
      const i = (y * 120 + x) * 4;
      rgba[i] = 116;
      rgba[i + 1] = 20;
      rgba[i + 2] = 47;
      rgba[i + 3] = 255;
    }
  }
  await sharp(rgba, { raw: { width: 120, height: 40, channels: 4 } }).png().toFile(join(source, 'assets/logo/vendor-logo.png'));

  writeFileSync(
    join(root, 'new.svg'),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40"><rect x="10" y="8" width="100" height="24" fill="#1F6F54"/><circle cx="100" cy="20" r="8" fill="#C9A227"/></svg>`,
    'utf8',
  );
  writeFileSync(
    join(root, 'mark.svg'),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="24" fill="#1F6F54"/></svg>`,
    'utf8',
  );
});

afterAll(() => {
  try {
    rmSync(root, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

describe('brand stage integration', () => {
  it('dry run and real run report the same brand slot and colour counts', async () => {
    const brand = await prepareBrand({
      sourceRoot: source,
      logo: join(root, 'new.svg'),
      mark: join(root, 'mark.svg'),
      oldName: 'Vendor',
      newName: 'Garden',
      oldColors: { primary: '#74142F', accent: '#C6A04B' },
      brandColors: { primary: '#1F6F54', accent: '#C9A227' },
    });
    expect(brand).toBeTruthy();

    const dry = clone({
      source,
      target: dryTarget,
      oldName: 'Vendor',
      newName: 'Garden',
      dryRun: true,
      git: false,
      config: false,
      brand: brand!,
      reportDir: join(root, 'dry-report'),
    });

    rmSync(target, { recursive: true, force: true });
    const real = clone({
      source,
      target,
      oldName: 'Vendor',
      newName: 'Garden',
      git: false,
      config: false,
      brand: brand!,
      reportDir: join(target, '.forge'),
    });

    expect(dry.report.brand?.slotsReplaced.length).toBe(real.report.brand?.slotsReplaced.length);
    expect(dry.report.brand?.colourMappings.reduce((s, m) => s + m.count, 0)).toBe(
      real.report.brand?.colourMappings.reduce((s, m) => s + m.count, 0),
    );

    const scss = readFileSync(join(target, 'theme.scss'), 'utf8');
    expect(scss).not.toMatch(/#74142F/i);
    expect(scss).toContain('#2E7D32');
    expect(scss).toMatch(/0\.12/);

    const logo = join(target, 'assets/logo/vendor-logo.png'.replace('vendor', 'garden'));
    // path renamed Vendor→Garden forms: vendor-logo → garden-logo
    const logoPath = join(target, 'assets', 'logo', 'garden-logo.png');
    expect(existsSync(logoPath) || existsSync(logo)).toBe(true);

    expect(existsSync(join(target, 'brand', 'palette.json'))).toBe(true);
    expect(existsSync(join(target, 'brand', 'tokens.css'))).toBe(true);
    expect(existsSync(join(target, 'brand', 'tailwind-theme.css'))).toBe(true);
    expect(existsSync(join(target, 'brand', 'index.html'))).toBe(true);
    expect(existsSync(join(target, 'brand', 'primeng-preset.ts'))).toBe(false);
  }, 60_000);
});
