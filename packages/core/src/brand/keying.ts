/**
 * Raster background keying: sample border → ink clusters → project each pixel
 * onto bg→ink, output exact ink RGB with smoothstep alpha; despeckle; trim.
 */
import { deltaE, fromRgb255, toRgb255, type OklchColor } from './color.js';

export interface RgbaImage {
  width: number;
  height: number;
  /** length = width * height * 4, row-major RGBA 0–255 */
  data: Uint8ClampedArray;
}

export interface KeyingResult {
  image: RgbaImage;
  background: OklchColor;
  inks: OklchColor[];
  warned: boolean;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function pixelAt(img: RgbaImage, x: number, y: number): [number, number, number, number] {
  const i = (y * img.width + x) * 4;
  return [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!, img.data[i + 3]!];
}

function setPixel(img: RgbaImage, x: number, y: number, r: number, g: number, b: number, a: number): void {
  const i = (y * img.width + x) * 4;
  img.data[i] = r;
  img.data[i + 1] = g;
  img.data[i + 2] = b;
  img.data[i + 3] = a;
}

/** Median of border pixels as the background colour. */
export function sampleBackground(img: RgbaImage): OklchColor {
  const samples: Array<[number, number, number]> = [];
  const { width: w, height: h } = img;
  for (let x = 0; x < w; x++) {
    samples.push(pixelAt(img, x, 0).slice(0, 3) as [number, number, number]);
    if (h > 1) samples.push(pixelAt(img, x, h - 1).slice(0, 3) as [number, number, number]);
  }
  for (let y = 1; y < h - 1; y++) {
    samples.push(pixelAt(img, 0, y).slice(0, 3) as [number, number, number]);
    if (w > 1) samples.push(pixelAt(img, w - 1, y).slice(0, 3) as [number, number, number]);
  }
  const channel = (idx: number) => {
    const vals = samples.map((s) => s[idx]!).sort((a, b) => a - b);
    return vals[Math.floor(vals.length / 2)]!;
  };
  return fromRgb255(channel(0), channel(1), channel(2));
}

function hasMeaningfulAlpha(img: RgbaImage): boolean {
  let transparent = 0;
  const n = img.width * img.height;
  for (let i = 0; i < n; i++) {
    if (img.data[i * 4 + 3]! < 250) transparent++;
  }
  return transparent / n > 0.01;
}

/** k-means in OKLab on pixels far from the background; deterministic seeds. */
export function clusterInks(img: RgbaImage, background: OklchColor, k = 4): OklchColor[] {
  const points: OklchColor[] = [];
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const [r, g, b, a] = pixelAt(img, x, y);
      if (a < 128) continue;
      const c = fromRgb255(r, g, b);
      if (deltaE(c, background) > 12) points.push(c);
    }
  }
  if (points.length === 0) return [];

  // Seed: pick points farthest from bg / each other
  const centroids: OklchColor[] = [points[0]!];
  while (centroids.length < Math.min(k, points.length)) {
    let best: OklchColor | undefined;
    let bestDist = -1;
    // sample for speed
    const stride = Math.max(1, Math.floor(points.length / 2000));
    for (let i = 0; i < points.length; i += stride) {
      const p = points[i]!;
      const d = Math.min(...centroids.map((c) => deltaE(p, c)));
      if (d > bestDist) {
        bestDist = d;
        best = p;
      }
    }
    if (!best || bestDist < 5) break;
    centroids.push(best);
  }

  for (let iter = 0; iter < 8; iter++) {
    const sums = centroids.map(() => ({ l: 0, a: 0, b: 0, n: 0 }));
    for (let i = 0; i < points.length; i += Math.max(1, Math.floor(points.length / 5000))) {
      const p = points[i]!;
      let bi = 0;
      let bd = Infinity;
      for (let c = 0; c < centroids.length; c++) {
        const d = deltaE(p, centroids[c]!);
        if (d < bd) {
          bd = d;
          bi = c;
        }
      }
      // accumulate via RGB for stability
      const [r, g, b] = toRgb255(p);
      sums[bi]!.l += r;
      sums[bi]!.a += g;
      sums[bi]!.b += b;
      sums[bi]!.n++;
    }
    for (let c = 0; c < centroids.length; c++) {
      const s = sums[c]!;
      if (s.n > 0) centroids[c] = fromRgb255(s.l / s.n, s.a / s.n, s.b / s.n);
    }
  }
  return centroids;
}

function projectT(
  pr: number,
  pg: number,
  pb: number,
  bg: [number, number, number],
  ink: [number, number, number],
): { t: number; residual: number } {
  const vx = ink[0] - bg[0];
  const vy = ink[1] - bg[1];
  const vz = ink[2] - bg[2];
  const len2 = vx * vx + vy * vy + vz * vz;
  if (len2 < 1) return { t: 0, residual: Infinity };
  const wx = pr - bg[0];
  const wy = pg - bg[1];
  const wz = pb - bg[2];
  const t = (wx * vx + wy * vy + wz * vz) / len2;
  const rx = wx - t * vx;
  const ry = wy - t * vy;
  const rz = wz - t * vz;
  return { t, residual: rx * rx + ry * ry + rz * rz };
}

export function keyPixels(img: RgbaImage, background: OklchColor, inks: OklchColor[]): RgbaImage {
  const out: RgbaImage = {
    width: img.width,
    height: img.height,
    data: new Uint8ClampedArray(img.data.length),
  };
  const bgRgb = toRgb255(background);
  const inkRgbs = inks.map((i) => toRgb255(i));
  if (inkRgbs.length === 0) {
    out.data.set(img.data);
    return out;
  }

  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const [r, g, b, a] = pixelAt(img, x, y);
      if (a < 8) {
        setPixel(out, x, y, 0, 0, 0, 0);
        continue;
      }
      let bestInk = inkRgbs[0]!;
      let bestT = 0;
      let bestRes = Infinity;
      for (const ink of inkRgbs) {
        const { t, residual } = projectT(r, g, b, bgRgb, ink);
        if (residual < bestRes) {
          bestRes = residual;
          bestT = t;
          bestInk = ink;
        }
      }
      const alpha = Math.round(smoothstep(0.15, 0.85, bestT) * (a / 255) * 255);
      setPixel(out, x, y, bestInk[0], bestInk[1], bestInk[2], alpha);
    }
  }
  return out;
}

/** Remove 4-connected islands with alpha > 0.5 smaller than 0.05% of the image. */
export function despeckle(img: RgbaImage, minFraction = 0.0005): RgbaImage {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const minSize = Math.max(1, Math.floor(n * minFraction));
  const visited = new Uint8Array(n);
  const out = new Uint8ClampedArray(data);

  const alphaAt = (i: number) => data[i * 4 + 3]! > 127;

  for (let start = 0; start < n; start++) {
    if (visited[start] || !alphaAt(start)) continue;
    const stack = [start];
    const cells: number[] = [];
    visited[start] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      cells.push(i);
      const x = i % w;
      const y = (i / w) | 0;
      for (const [nx, ny] of [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ] as const) {
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const ni = ny * w + nx;
        if (visited[ni] || !alphaAt(ni)) continue;
        visited[ni] = 1;
        stack.push(ni);
      }
    }
    if (cells.length < minSize) {
      for (const i of cells) out[i * 4 + 3] = 0;
    }
  }
  return { width: w, height: h, data: out };
}

export function trimTransparent(img: RgbaImage, padding = 0): RgbaImage {
  let minX = img.width;
  let minY = img.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (pixelAt(img, x, y)[3]! > 8) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return { width: 1, height: 1, data: new Uint8ClampedArray(4) };
  minX = Math.max(0, minX - padding);
  minY = Math.max(0, minY - padding);
  maxX = Math.min(img.width - 1, maxX + padding);
  maxY = Math.min(img.height - 1, maxY + padding);
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = pixelAt(img, minX + x, minY + y);
      const i = (y * w + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return { width: w, height: h, data };
}

/**
 * If the image already has alpha, only trim. Otherwise key against the border
 * background. Always warns that raster keying is imperfect when keying ran.
 */
export function keyLogoRaster(img: RgbaImage): KeyingResult {
  if (hasMeaningfulAlpha(img)) {
    const trimmed = trimTransparent(img);
    const inks = clusterInks(trimmed, fromRgb255(255, 255, 255), 4);
    return { image: trimmed, background: fromRgb255(255, 255, 255, 0), inks, warned: false };
  }
  const background = sampleBackground(img);
  const inks = clusterInks(img, background, 4);
  const keyed = keyPixels(img, background, inks);
  const cleaned = despeckle(keyed);
  const trimmed = trimTransparent(cleaned);
  return { image: trimmed, background, inks, warned: true };
}
