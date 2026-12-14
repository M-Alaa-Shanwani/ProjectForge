// Renders resources/icon.svg to resources/icon.ico. Run after `npm run build` when the icon changes.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rasterizeSvg, rgbaToPng, writeIco } from '../../core/dist/brand/logo.js';

const resources = join(dirname(fileURLToPath(import.meta.url)), '..', 'resources');
const svg = readFileSync(join(resources, 'icon.svg'), 'utf8');
const images = [];
for (const size of [16, 24, 32, 48, 64, 128, 256]) {
  images.push({ width: size, height: size, png: await rgbaToPng(rasterizeSvg(svg, size)) });
}
writeFileSync(join(resources, 'icon.ico'), writeIco(images));
