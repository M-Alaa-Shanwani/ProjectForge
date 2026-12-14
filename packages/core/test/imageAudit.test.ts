import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prepareBrand, type BrandPrepareOptions } from '../src/brand/brandStage.js';
import type { ImageAudit } from '../src/brand/imageAudit.js';

const OLD = '#74142F';
let root: string;

const put = (rel: string, data: string | Buffer): void => {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
};
/** An uneven letter-like shape. */
const logo = (w: number, h: number, colour = OLD): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 300 100"><g fill="${colour}"><path d="M10 90V10h50a26 26 0 0 1 0 52H34v28z"/><circle cx="130" cy="55" r="35"/><path d="M190 10h24v56h60v24h-84z"/></g></svg>`;
const png = (svg: string): Promise<Buffer> => sharp(Buffer.from(svg)).png().toBuffer();

async function photo(): Promise<Buffer> {
  const w = 200, h = 160;
  const data = Buffer.alloc(w * h * 3);
  let seed = 7;
  for (let i = 0; i < w * h; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const light = (i % w) / w;
    data[i * 3] = 60 + light * 150 + (seed % 40);
    data[i * 3 + 1] = 20 + light * 110 + ((seed >> 8) % 40);
    data[i * 3 + 2] = 30 + light * 80 + ((seed >> 16) % 40);
  }
  return sharp(data, { raw: { width: w, height: h, channels: 3 } }).jpeg().toBuffer();
}

async function audit(extra: Partial<BrandPrepareOptions> = {}): Promise<ImageAudit> {
  const brand = await prepareBrand({ sourceRoot: root, logo: join(root, '..', 'new.svg'), oldName: 'Acme', newName: 'Nova', writeKit: false, ...extra });
  return brand!.report.imageAudit!;
}
const list = (a: ImageAudit) => a.flagged.map((f) => [f.path.replace(/\\/g, '/'), f.level, f.reason]);

beforeAll(async () => {
  const base = mkdtempSync(join(tmpdir(), 'forge-audit-'));
  root = join(base, 'src');
  mkdirSync(root);
  writeFileSync(join(base, 'new.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 90"><path fill="#0B7A4B" d="M5 5h40v80H5z"/></svg>');
  put('styles.scss', `a { color: ${OLD}; background: ${OLD}; border-color: ${OLD}; }`);
  put('img/acme-logo.svg', logo(300, 100));
  put('img/hero.png', await png(logo(640, 213)));
  put('img/copy/hero.png', await png(logo(640, 213)));
  put('img/banner.png', await png(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="120"><rect width="400" height="120" fill="${OLD}"/><rect x="40" y="40" width="120" height="30" fill="#fff"/></svg>`));
  put('img/photo.jpg', await photo());
  put('img/card.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="28" fill="#1a73e8"/></svg>');
  put('img/broken.png', 'not a picture');
});
afterAll(() => rmSync(dirname(root), { recursive: true, force: true, maxRetries: 5 }));

describe('image audit', () => {
  it('flags the resized logo and the banner, not the photo, the icon or the replaced logo', async () => {
    const a = await audit();
    expect(list(a).map(([p, level, reason]) => [p!.split('/').pop(), level, reason])).toEqual([
      ['hero.png', 'likely', 'logoShape'],
      ['banner.png', 'byEye', 'oldColours'],
    ]);
    expect(a.flagged[0]!.copies).toHaveLength(1);
    expect(a.unreadable).toBe(1);
  });

  it('does not ask again about an image the user keeps or replaces', async () => {
    const a = await audit({ keepImages: ['img/banner.png'], logoSlots: ['**/hero.png'] });
    expect(a.flagged).toEqual([]);
  });

  it('names the old logos when there is no new one', async () => {
    const a = await audit({ logo: undefined, brandColors: { primary: '#0B7A4B' } });
    expect(list(a)).toContainEqual(['img/acme-logo.svg', 'likely', 'logoNotReplaced']);
  });
});
