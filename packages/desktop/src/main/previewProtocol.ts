import { protocol } from 'electron';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import {
  PREVIEW_SCHEME,
  previewUrlFromRelative,
  resolvePreviewFile,
  toPreviewUrl as toPreviewUrlShared,
} from '../shared/previewPaths.js';

let allowedRoot: string | undefined;

export function setPreviewRoot(root: string): void {
  allowedRoot = resolve(root);
}

export function getPreviewRoot(): string | undefined {
  return allowedRoot;
}

function mimeFor(file: string): string {
  switch (extname(file).toLowerCase()) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.svg':
      return 'image/svg+xml';
    case '.gif':
      return 'image/gif';
    case '.ico':
      return 'image/x-icon';
    case '.json':
      return 'application/json';
    case '.md':
      return 'text/markdown; charset=utf-8';
    case '.html':
      return 'text/html; charset=utf-8';
    default:
      return 'application/octet-stream';
  }
}

/** Register once before app ready. */
export function registerPreviewScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: PREVIEW_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
      },
    },
  ]);
}

/** Attach after app ready. Serves only files under the current preview root. */
export function attachPreviewProtocolHandler(): void {
  protocol.handle(PREVIEW_SCHEME, (request) => {
    if (!allowedRoot) {
      return new Response('Preview root not set', { status: 404 });
    }
    const url = new URL(request.url);
    const absolute = resolvePreviewFile(allowedRoot, url.pathname);
    if (!absolute) {
      return new Response('Forbidden', { status: 403 });
    }
    if (!existsSync(absolute) || !statSync(absolute).isFile()) {
      return new Response('Not found', { status: 404 });
    }
    const body = readFileSync(absolute);
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': mimeFor(absolute),
        'Cache-Control': 'no-store',
      },
    });
  });
}

export function toPreviewUrl(absolutePath: string, root = allowedRoot): string | undefined {
  if (!root) return undefined;
  return toPreviewUrlShared(absolutePath, root);
}

export { previewUrlFromRelative };
