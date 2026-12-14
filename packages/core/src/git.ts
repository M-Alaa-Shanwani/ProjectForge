import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export interface GitResult {
  initialized: boolean;
  commit?: string;
  warning?: string;
}

const run = (cwd: string, args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });

/**
 * Starts a fresh history in the target: init, ignore the forge report folder locally, one commit.
 * Uses the machine's git identity; a missing git or identity only produces a warning.
 */
export function initializeRepository(targetRoot: string, message: string, ignoredFolders: string[] = ['.forge/']): GitResult {
  if (existsSync(join(targetRoot, '.git'))) {
    return { initialized: false, warning: 'Target already contains a git repository; left untouched.' };
  }
  const init = run(targetRoot, ['init', '-b', 'main']);
  if (init.error || init.status !== 0) {
    return { initialized: false, warning: `git init failed: ${init.error?.message ?? init.stderr.trim()}` };
  }
  appendFileSync(join(targetRoot, '.git', 'info', 'exclude'), '\n' + ignoredFolders.join('\n') + '\n');

  const add = run(targetRoot, ['add', '-A']);
  if (add.status !== 0) return { initialized: true, warning: `git add failed: ${add.stderr.trim()}` };

  const commit = run(targetRoot, ['commit', '-q', '-m', message]);
  if (commit.status !== 0) {
    return { initialized: true, warning: `git commit failed (is user.name/user.email set?): ${commit.stderr.trim()}` };
  }
  const sha = run(targetRoot, ['rev-parse', '--short', 'HEAD']).stdout.trim();
  return { initialized: true, commit: sha };
}
