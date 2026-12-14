import { basename } from 'node:path';

/** Generated, dependency, virtual-env, or machine-specific folders that never belong in a cloned project. */
export const DEFAULT_EXCLUDED_FOLDERS: readonly string[] = [
  '.git',
  '.vs',
  '.idea',
  '.vscode',
  'node_modules',
  'vendor',
  'bower_components',
  'bin',
  'obj',
  'dist',
  'build',
  'out',
  'target',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.angular',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.output',
  'coverage',
  'Logs',
  'TestResults',
];

export interface PathFilterOptions {
  exclude?: readonly string[];
  include?: readonly string[];
  useDefaults?: boolean;
}

export const normalizePath = (relativePath: string): string => relativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');

/**
 * Glob → RegExp on forward-slash relative paths.
 * `**` any number of folders, `*` anything within one segment, `?` one char. Case-insensitive (Windows).
 */
export function globToRegExp(glob: string): RegExp {
  const g = normalizePath(glob);
  let source = '^';
  for (let i = 0; i < g.length; i++) {
    const c = g[i]!;
    if (c === '*' && g[i + 1] === '*') {
      if (g[i + 2] === '/') {
        source += '(?:.*/)?';
        i += 2;
      } else {
        source += '.*';
        i += 1;
      }
    } else if (c === '*') source += '[^/]*';
    else if (c === '?') source += '[^/]';
    else source += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(source + '$', 'i');
}

/**
 * Decides which source paths are copied. Default folder names are skipped wherever they appear,
 * extra globs exclude more, and include globs win over every exclusion.
 */
export class PathFilter {
  private readonly folders: Set<string>;
  private readonly exclude: RegExp[];
  private readonly include: RegExp[];

  constructor(options: PathFilterOptions = {}) {
    this.folders = new Set((options.useDefaults ?? true ? DEFAULT_EXCLUDED_FOLDERS : []).map((f) => f.toLowerCase()));
    this.exclude = (options.exclude ?? []).map(globToRegExp);
    this.include = (options.include ?? []).map(globToRegExp);
  }

  isExcluded(relativePath: string, isDirectory: boolean): boolean {
    const path = normalizePath(relativePath);
    const matches = (r: RegExp): boolean => r.test(path) || (isDirectory && r.test(path + '/'));

    if (this.include.some(matches)) return false;
    if (isDirectory && this.folders.has(basename(path).toLowerCase())) return true;
    return this.exclude.some(matches);
  }
}
