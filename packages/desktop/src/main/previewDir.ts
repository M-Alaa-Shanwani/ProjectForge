import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DAY = 24 * 60 * 60 * 1000;

/**
 * Where caches and previews go: FORGE_TEMP when set, otherwise the system temp folder.
 */
export function resolveTempRoot(env: NodeJS.ProcessEnv = process.env): string {
  return env.FORGE_TEMP || env.TMPDIR || env.TEMP || env.TMP || tmpdir();
}

/** A new preview folder for this app session; folders of sessions older than a day are removed. */
export function createPreviewSession(tempRoot: string, now = Date.now()): string {
  const root = join(tempRoot, 'forge-preview');
  mkdirSync(root, { recursive: true });
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(root, entry.name);
    try {
      if (now - statSync(dir).mtimeMs > DAY) rmSync(dir, { recursive: true, force: true });
    } catch {
      // in use by another session
    }
  }
  const session = join(root, `${now}-${process.pid}`);
  mkdirSync(session, { recursive: true });
  return session;
}
