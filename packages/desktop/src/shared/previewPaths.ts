import { normalize, relative, resolve, sep } from 'node:path';

export const PREVIEW_SCHEME = 'forge-preview';

export function isInsideRoot(absolute: string, root: string): boolean {
  const norm = (p: string): string => {
    const n = normalize(p);
    return /^[a-zA-Z]:/.test(n) || n.includes('\\') ? n.toLowerCase() : n;
  };
  const rootWithSep = root.endsWith(sep) || root.endsWith('/') || root.endsWith('\\') ? root : root + sep;
  const normalizedRoot = norm(rootWithSep);
  const normalized = norm(absolute);
  const normalizedWithSep = norm(absolute + sep);
  return (
    normalized === norm(root) ||
    normalizedWithSep.startsWith(normalizedRoot) ||
    normalized.startsWith(normalizedRoot)
  );
}

/** Absolute path under the preview root → forge-preview:// URL. */
export function toPreviewUrl(absolutePath: string, root: string): string | undefined {
  const abs = resolve(absolutePath);
  const rootAbs = resolve(root);
  if (!isInsideRoot(abs, rootAbs)) return undefined;
  const rel = relative(rootAbs, abs).split(sep).join('/');
  return `${PREVIEW_SCHEME}://local/${rel}`;
}

export function previewUrlFromRelative(relativePath: string): string {
  const cleaned = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  return `${PREVIEW_SCHEME}://local/${cleaned}`;
}

export function resolvePreviewFile(root: string, urlPathname: string): string | undefined {
  const relativePath = decodeURIComponent(urlPathname.replace(/^\//, '')).replace(/\//g, sep);
  if (!relativePath || relativePath.includes('..')) return undefined;
  const absolute = resolve(root, relativePath);
  if (!isInsideRoot(absolute, root)) return undefined;
  return absolute;
}
