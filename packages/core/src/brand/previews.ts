/**
 * Write before/after PNG thumbnails (≤ 256 px) for the desktop Preview step.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import sharp from 'sharp';
import type { PreparedBrand } from './brandStage.js';
import { decodeIco, rgbaToPng, rasterizeSvg, type LoadedLogo } from './logo.js';

export interface BrandPreviewPaths {
  slots: Array<{
    sourcePath: string;
    before?: string;
    after?: string;
    kind: string;
    variant: string;
    decision: string;
  }>;
  kit: Array<{ path: string; preview?: string }>;
}

async function thumbFromBuffer(buf: Buffer, outPath: string, maxEdge = 256): Promise<void> {
  await sharp(buf)
    .resize(maxEdge, maxEdge, { fit: 'inside', withoutEnlargement: true })
    .png()
    .toFile(outPath);
}

async function thumbFromLogo(logo: LoadedLogo, outPath: string, maxEdge = 256): Promise<void> {
  const png = logo.svg ? await rgbaToPng(rasterizeSvg(logo.svg, maxEdge)) : await rgbaToPng(logo.raster);
  await thumbFromBuffer(png, outPath, maxEdge);
}

async function thumbSlotBytes(bytes: Buffer, format: string, outPath: string): Promise<void> {
  if (format === 'svg') {
    await sharp(bytes, { density: 150 }).png().resize(256, 256, { fit: 'inside' }).toFile(outPath);
    return;
  }
  if (format === 'ico') {
    const largest = (await decodeIco(bytes)).sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (!largest) throw new Error('empty ICO');
    await thumbFromBuffer(await rgbaToPng(largest), outPath);
    return;
  }
  await thumbFromBuffer(bytes, outPath);
}

/**
 * Writes thumbnails under `dir`. Pass `sourceRoot` to also emit "before" images.
 */
export async function writeBrandPreviews(
  prepared: PreparedBrand,
  dir: string,
  sourceRoot?: string,
): Promise<BrandPreviewPaths> {
  mkdirSync(dir, { recursive: true });
  const slotsDir = join(dir, 'slots');
  mkdirSync(slotsDir, { recursive: true });
  const result: BrandPreviewPaths = { slots: [], kit: [] };

  for (let i = 0; i < prepared.slots.length; i++) {
    const slot = prepared.slots[i]!;
    const safe = basename(slot.sourcePath).replace(/[^\w.-]+/g, '_') || `slot-${i}`;
    const entry: BrandPreviewPaths['slots'][number] = {
      sourcePath: slot.sourcePath,
      kind: slot.kind,
      variant: slot.variant,
      decision: slot.decision,
    };

    if (sourceRoot) {
      try {
        const beforePath = join(slotsDir, `${i}-${safe}-before.png`);
        await thumbSlotBytes(readFileSync(join(sourceRoot, slot.sourcePath)), slot.format, beforePath);
        entry.before = beforePath;
      } catch {
        /* no before */
      }
    }

    if (slot.content) {
      try {
        const afterPath = join(slotsDir, `${i}-${safe}-after.png`);
        await thumbSlotBytes(slot.content, slot.format, afterPath);
        entry.after = afterPath;
      } catch {
        /* no after */
      }
    }
    result.slots.push(entry);
  }

  if (prepared.wordmark) {
    try {
      const p = join(dir, 'wordmark.png');
      await thumbFromLogo(prepared.wordmark, p);
      result.kit.push({ path: 'wordmark', preview: p });
    } catch {
      /* ignore */
    }
  }
  if (prepared.mark) {
    try {
      const p = join(dir, 'mark.png');
      await thumbFromLogo(prepared.mark, p);
      result.kit.push({ path: 'mark', preview: p });
    } catch {
      /* ignore */
    }
  }

  for (const file of prepared.kitFiles.filter((f) => /\.(png|jpe?g|webp|ico)$/i.test(f.path)).slice(0, 12)) {
    try {
      const out = join(dir, 'kit-' + file.path.replace(/[\\/]/g, '_'));
      const fmt = file.path.toLowerCase().endsWith('.ico') ? 'ico' : 'png';
      await thumbSlotBytes(file.content, fmt, out);
      result.kit.push({ path: file.path, preview: out });
    } catch {
      result.kit.push({ path: file.path });
    }
  }

  return result;
}
