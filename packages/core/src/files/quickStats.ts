/**
 * Light source summary for the desktop Source step (and CLI diagnostics).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PathFilter } from './pathFilter.js';

export interface QuickStats {
  fileCount: number;
  totalBytes: number;
  folderCount: number;
  hints: {
    hasSolution: boolean;
    hasAngular: boolean;
    hasPackageJson: boolean;
    hasPython: boolean;
    hasPhp: boolean;
    hasGo: boolean;
    hasRust: boolean;
  };
  /** Human-readable stack labels detected in the source folder. */
  stacks: string[];
  /** Top-level notable files (solutions, package.json, pyproject.toml, etc.). */
  markers: string[];
}

export function quickStats(sourceRoot: string, options: { exclude?: string[]; include?: string[] } = {}): QuickStats {
  const filter = new PathFilter({ exclude: options.exclude, include: options.include });
  let fileCount = 0;
  let folderCount = 0;
  let totalBytes = 0;
  const markers: string[] = [];
  const stackSet = new Set<string>();
  const hints = {
    hasSolution: false,
    hasAngular: false,
    hasPackageJson: false,
    hasPython: false,
    hasPhp: false,
    hasGo: false,
    hasRust: false,
  };

  const inspectPackageJson = (filePath: string): void => {
    try {
      const raw = JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const deps = { ...raw.dependencies, ...raw.devDependencies };
      if (deps.next) stackSet.add('Next.js');
      else if (deps.react) stackSet.add('React');
      if (deps['@angular/core']) stackSet.add('Angular');
      if (deps.vue || deps.nuxt) stackSet.add(deps.nuxt ? 'Nuxt' : 'Vue');
      if (deps.svelte) stackSet.add('Svelte');
      if (deps.tailwindcss) stackSet.add('Tailwind CSS');
    } catch {
      /* ignore unreadable package.json */
    }
  };

  const walk = (rel: string): void => {
    const abs = join(sourceRoot, rel);
    let entries;
    try {
      entries = readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = rel ? join(rel, entry.name) : entry.name;
      if (entry.isDirectory()) {
        if (filter.isExcluded(path, true)) continue;
        folderCount++;
        walk(path);
        continue;
      }
      if (!entry.isFile() || filter.isExcluded(path, false)) continue;
      fileCount++;
      try {
        totalBytes += statSync(join(sourceRoot, path)).size;
      } catch {
        /* ignore */
      }
      const lower = entry.name.toLowerCase();
      if (lower.endsWith('.sln') || lower.endsWith('.slnx') || lower.endsWith('.abpsln') || lower.endsWith('.csproj')) {
        hints.hasSolution = true;
        stackSet.add('.NET');
        if (!rel) markers.push(entry.name);
      }
      if (lower === 'angular.json') {
        hints.hasAngular = true;
        stackSet.add('Angular');
        markers.push(path);
      }
      if (lower === 'package.json') {
        hints.hasPackageJson = true;
        stackSet.add('Node.js');
        if (!rel || markers.length < 8) markers.push(path);
        if (!rel || path.split(/[\\/]/).length <= 2) inspectPackageJson(join(sourceRoot, path));
      }
      if (lower === 'pyproject.toml' || lower === 'requirements.txt' || lower === 'setup.py') {
        hints.hasPython = true;
        stackSet.add('Python');
        if (!rel) markers.push(entry.name);
      }
      if (lower === 'composer.json' || lower === 'artisan') {
        hints.hasPhp = true;
        stackSet.add(lower === 'artisan' ? 'Laravel' : 'PHP');
        if (!rel) markers.push(entry.name);
      }
      if (lower === 'go.mod') {
        hints.hasGo = true;
        stackSet.add('Go');
        if (!rel) markers.push(entry.name);
      }
      if (lower === 'cargo.toml') {
        hints.hasRust = true;
        stackSet.add('Rust');
        if (!rel) markers.push(entry.name);
      }
    }
  };

  if (existsSync(sourceRoot)) walk('');
  const unique = [...new Set(markers)].slice(0, 12);
  return { fileCount, totalBytes, folderCount, hints, stacks: [...stackSet], markers: unique };
}
