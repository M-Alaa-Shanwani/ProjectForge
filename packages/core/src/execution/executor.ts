import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { FileContent } from '../files/fileContent.js';
import type { NameMap } from '../naming/nameMap.js';
import type { ClonePlan } from '../planning/types.js';
import type { ProgressCallback } from '../progress.js';

export interface ExecutionResult {
  written: number;
  failures: Array<{ path: string; reason: string }>;
  warnings: string[];
}

export class TargetNotEmptyError extends Error {
  constructor(target: string) {
    super(`Target folder '${target}' is not empty. Choose an empty folder or pass --overwrite.`);
  }
}

const isInside = (child: string, parent: string): boolean => {
  const rel = relative(resolve(parent), resolve(child));
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
};

const isInsideOrSame = (child: string, parent: string): boolean => {
  const rel = relative(resolve(parent), resolve(child));
  return !rel.startsWith('..') && !isAbsolute(rel);
};

function safeTargetPath(root: string, rel: string): string {
  if (isAbsolute(rel)) throw new Error(`Unsafe target path (must be relative): ${rel}`);
  const resolved = resolve(root, rel);
  if (!isInsideOrSame(resolved, root)) {
    throw new Error(`Unsafe target path (escapes target root): ${rel}`);
  }
  return resolved;
}

/**
 * Recreates a symbolic link. A link that points inside the source is redirected to the same
 * (renamed) place inside the target, so the new project never points back at the old one.
 * Folder links become junctions (no admin rights needed on Windows); if a link cannot be created
 * at all, what it points to is copied instead.
 */
function recreateLink(
  linkTarget: string,
  from: string,
  to: string,
  sourceRoot: string,
  targetRoot: string,
  map: NameMap,
  display: string,
  warnings: string[],
): void {
  const pointsTo = isAbsolute(linkTarget) ? resolve(linkTarget) : resolve(dirname(from), linkTarget);
  let newTarget = isAbsolute(linkTarget) ? linkTarget : map.mapPath(linkTarget).text;
  if (isInside(pointsTo, sourceRoot)) {
    const mapped = join(targetRoot, map.mapPath(relative(sourceRoot, pointsTo)).text);
    newTarget = isAbsolute(linkTarget) ? mapped : relative(dirname(to), mapped);
  } else if (isAbsolute(linkTarget)) {
    warnings.push(`Link ${display} points outside the project (${linkTarget}); kept as is.`);
  }

  let isDirectory = false;
  try {
    isDirectory = statSync(pointsTo).isDirectory();
  } catch {
    // dangling link: recreate it as a file link
  }

  try {
    // Junctions need an absolute target.
    symlinkSync(isDirectory ? resolve(dirname(to), newTarget) : newTarget, to, isDirectory ? 'junction' : 'file');
  } catch {
    if (!isInside(pointsTo, sourceRoot)) {
      warnings.push(`Could not recreate external link ${display}; skipped to avoid copying files outside the source.`);
      return;
    }
    if (isDirectory) cpSync(pointsTo, to, { recursive: true });
    else copyFileSync(pointsTo, to);
    warnings.push(`Could not recreate link ${display}; copied what it points to instead.`);
  }
}

const LOCK_FILE = /^(package-lock.json|yarn.lock|pnpm-lock.yaml)$/i;

/** Of two lock files, the newer one tells which package manager is in use; rewriting must not change that. */
function keepLockTime(from: string, to: string): void {
  if (!LOCK_FILE.test(basename(to)) || !existsSync(from)) return;
  const { atime, mtime } = statSync(from);
  utimesSync(to, atime, mtime);
}

/** Writes a plan to the target. The source is only ever read. */
export function executePlan(
  plan: ClonePlan,
  map: NameMap,
  targetRoot: string,
  options: { overwrite?: boolean; onProgress?: ProgressCallback } = {},
): ExecutionResult {
  if (existsSync(targetRoot) && readdirSync(targetRoot).length > 0 && !options.overwrite) {
    throw new TargetNotEmptyError(targetRoot);
  }
  mkdirSync(targetRoot, { recursive: true });

  const result: ExecutionResult = { written: 0, failures: [], warnings: [] };
  for (const [, target] of plan.directories) mkdirSync(safeTargetPath(targetRoot, target), { recursive: true });

  const total = plan.files.filter((f) => f.action !== 'skip').length;
  for (const file of plan.files) {
    if (file.action === 'skip') continue;
    const from = join(plan.sourceRoot, file.source);
    let to: string;
    try {
      to = safeTargetPath(targetRoot, file.target);
    } catch (error) {
      result.failures.push({ path: file.source, reason: (error as Error).message });
      continue;
    }
    try {
      mkdirSync(dirname(to), { recursive: true });
      if (file.content) {
        // A later stage (config / brand) already produced the final bytes.
        writeFileSync(to, file.content);
        keepLockTime(from, to);
        result.written++;
        if (result.written % 500 === 0) {
          options.onProgress?.(`Writing… ${result.written}/${total}`, {
            stage: 'writing',
            current: result.written,
            total,
          });
        }
        continue;
      }
      switch (file.action) {
        case 'copy':
        case 'copyBinary':
          copyFileSync(from, to);
          break;
        case 'rewrite': {
          const content = FileContent.read(from);
          const replaced = content.isLatin1View ? map.replaceInLatin1View(content.text) : map.replace(content.text);
          writeFileSync(to, content.encode(replaced.text));
          break;
        }
        case 'copyLink':
          recreateLink(file.linkTarget!, from, to, plan.sourceRoot, targetRoot, map, file.target, result.warnings);
          break;
      }
      if (file.action !== 'copyLink') keepLockTime(from, to);
      result.written++;
      if (result.written % 500 === 0) {
        options.onProgress?.(`Writing… ${result.written}/${total}`, {
          stage: 'writing',
          current: result.written,
          total,
        });
      }
    } catch (error) {
      result.failures.push({ path: file.source, reason: (error as Error).message });
    }
  }
  return result;
}
