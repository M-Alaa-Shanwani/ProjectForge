/**
 * Dominant colours from a logo → primary / accent / neutral role suggestions.
 * Cluster centres are snapped to the nearest actual ink so brand hexes stay exact.
 */
import { deltaE, fromRgb255, hueDistance, toHex, type OklchColor } from './color.js';
import type { LoadedLogo } from './logo.js';
import { resizeRgba } from './logo.js';

export interface RoleSuggestion {
  primary: OklchColor;
  accent: OklchColor;
  neutral?: OklchColor;
  clusters: Array<{ color: OklchColor; weight: number }>;
}

interface Cluster {
  color: OklchColor;
  weight: number;
}

async function samplePixels(logo: LoadedLogo): Promise<OklchColor[]> {
  const img = await resizeRgba(logo.raster, Math.min(256, logo.raster.width), Math.min(256, logo.raster.height));
  // force max edge 256
  const maxEdge = Math.max(img.width, img.height);
  const scale = maxEdge > 256 ? 256 / maxEdge : 1;
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const sized = scale === 1 ? img : await resizeRgba(img, w, h);

  const points: OklchColor[] = [];
  for (let i = 0; i < sized.width * sized.height; i++) {
    const a = sized.data[i * 4 + 3]!;
    if (a < 128) continue;
    const c = fromRgb255(sized.data[i * 4]!, sized.data[i * 4 + 1]!, sized.data[i * 4 + 2]!);
    if (c.c < 0.04) continue;
    if (c.l < 0.15 || c.l > 0.95) continue;
    points.push(c);
  }
  return points;
}

function kMeans(points: OklchColor[], k: number): Cluster[] {
  if (points.length === 0) return [];
  const centroids: OklchColor[] = [];
  const step = Math.max(1, Math.floor(points.length / k));
  for (let i = 0; i < k && i * step < points.length; i++) centroids.push(points[i * step]!);

  let assignments = new Int32Array(points.length);
  for (let iter = 0; iter < 10; iter++) {
    for (let i = 0; i < points.length; i++) {
      let best = 0;
      let bd = Infinity;
      for (let c = 0; c < centroids.length; c++) {
        const d = deltaE(points[i]!, centroids[c]!);
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      assignments[i] = best;
    }
    const sums = centroids.map(() => ({ r: 0, g: 0, b: 0, n: 0 }));
    for (let i = 0; i < points.length; i++) {
      const c = assignments[i]!;
      const hex = toHex(points[i]!);
      const n = parseInt(hex.slice(1), 16);
      sums[c]!.r += (n >> 16) & 255;
      sums[c]!.g += (n >> 8) & 255;
      sums[c]!.b += n & 255;
      sums[c]!.n++;
    }
    for (let c = 0; c < centroids.length; c++) {
      const s = sums[c]!;
      if (s.n > 0) centroids[c] = fromRgb255(s.r / s.n, s.g / s.n, s.b / s.n);
    }
  }

  const weights = centroids.map(() => 0);
  for (const a of assignments) weights[a]!++;
  const total = points.length || 1;
  return centroids
    .map((color, i) => ({ color, weight: weights[i]! / total }))
    .filter((c) => c.weight > 0)
    .sort((a, b) => b.weight - a.weight);
}

function mergeClose(clusters: Cluster[], threshold = 10): Cluster[] {
  const out: Cluster[] = [];
  for (const c of clusters) {
    const existing = out.find((o) => deltaE(o.color, c.color) < threshold);
    if (existing) {
      const w = existing.weight + c.weight;
      // weighted mix via hex average approx
      const a = toHex(existing.color);
      const b = toHex(c.color);
      const na = parseInt(a.slice(1), 16);
      const nb = parseInt(b.slice(1), 16);
      const ar = (na >> 16) & 255;
      const ag = (na >> 8) & 255;
      const ab = na & 255;
      const br = (nb >> 16) & 255;
      const bg = (nb >> 8) & 255;
      const bb = nb & 255;
      existing.color = fromRgb255(
        (ar * existing.weight + br * c.weight) / w,
        (ag * existing.weight + bg * c.weight) / w,
        (ab * existing.weight + bb * c.weight) / w,
      );
      existing.weight = w;
    } else out.push({ ...c });
  }
  return out.sort((a, b) => b.weight - a.weight);
}

function snapToInk(color: OklchColor, inks: OklchColor[]): OklchColor {
  if (inks.length === 0) return color;
  let best = inks[0]!;
  let bd = Infinity;
  for (const ink of inks) {
    const d = deltaE(color, ink);
    if (d < bd) {
      bd = d;
      best = ink;
    }
  }
  return best;
}

export async function extractRoles(logo: LoadedLogo): Promise<RoleSuggestion> {
  const points = await samplePixels(logo);
  let clusters = mergeClose(kMeans(points, 5));
  if (clusters.length === 0 && logo.inks.length) {
    clusters = logo.inks.map((color, i) => ({ color, weight: 1 / (i + 1) }));
  }
  if (clusters.length === 0) {
    // Absolute fallback
    const primary = fromRgb255(30, 100, 80);
    const accent = fromRgb255(200, 160, 60);
    return { primary, accent, clusters: [] };
  }

  const primary = snapToInk(clusters[0]!.color, logo.inks);
  let accentCluster = clusters.find((c) => hueDistance(c.color.h, primary.h) >= 40);
  if (!accentCluster) accentCluster = clusters[1] ?? clusters[0]!;
  const accent = snapToInk(accentCluster.color, logo.inks);

  const neutralCluster = clusters.find((c) => c.color.c >= 0.006 && c.color.c < 0.04);
  const neutral = neutralCluster ? snapToInk(neutralCluster.color, logo.inks) : undefined;

  return {
    primary,
    accent: toHex(accent) === toHex(primary) && clusters[1] ? snapToInk(clusters[1].color, logo.inks) : accent,
    neutral,
    clusters: clusters.map((c) => ({ color: snapToInk(c.color, logo.inks), weight: c.weight })),
  };
}
