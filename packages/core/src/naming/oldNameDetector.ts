import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';

export interface NameCandidate {
  name: string;
  from: string;
}

const SOLUTION_EXTENSIONS = new Set(['.sln', '.slnx', '.abpsln']);

/**
 * Proposes the project's current name from its own manifest/project files:
 * solution/project files (Acme.sln, Org.Shop.sln → "Shop" and "Org.Shop"),
 * package.json, composer.json, pyproject.toml, Cargo.toml, go.mod, or the folder name.
 */
export function detectOldNames(sourceRoot: string): NameCandidate[] {
  const found: NameCandidate[] = [];
  const add = (name: string, from: string): void => {
    const clean = name.trim();
    if (clean && !found.some((c) => c.name.toLowerCase() === clean.toLowerCase())) found.push({ name: clean, from });
  };

  const top = safeReaddir(sourceRoot);
  for (const entry of top) {
    const ext = extname(entry).toLowerCase();
    if (!SOLUTION_EXTENSIONS.has(ext) && ext !== '.csproj') continue;
    const stem = basename(entry, extname(entry));
    const parts = stem.split('.');
    if (parts.length > 1) add(parts[parts.length - 1]!, entry);
    add(stem, entry);
  }

  for (const dir of ['', ...top]) {
    const pkg = join(sourceRoot, dir, 'package.json');
    if (existsSync(pkg)) {
      try {
        const name = (JSON.parse(readFileSync(pkg, 'utf8')) as { name?: string }).name;
        if (name) add(name.replace(/^@[^/]+\//, ''), join(dir, 'package.json'));
      } catch {
        // ignore invalid JSON
      }
    }
  }

  const composer = join(sourceRoot, 'composer.json');
  if (existsSync(composer)) {
    try {
      const name = (JSON.parse(readFileSync(composer, 'utf8')) as { name?: string }).name;
      if (name) add(name.includes('/') ? name.split('/').pop()! : name, 'composer.json');
    } catch {
      // ignore
    }
  }

  const pyproject = join(sourceRoot, 'pyproject.toml');
  if (existsSync(pyproject)) {
    const m = /^\s*name\s*=\s*["']([^"']+)["']/m.exec(safeRead(pyproject));
    if (m?.[1]) add(m[1], 'pyproject.toml');
  }

  const cargo = join(sourceRoot, 'Cargo.toml');
  if (existsSync(cargo)) {
    const m = /^\s*name\s*=\s*["']([^"']+)["']/m.exec(safeRead(cargo));
    if (m?.[1]) add(m[1], 'Cargo.toml');
  }

  const gomod = join(sourceRoot, 'go.mod');
  if (existsSync(gomod)) {
    const m = /^\s*module\s+(\S+)/m.exec(safeRead(gomod));
    if (m?.[1]) add(m[1].split('/').pop()!, 'go.mod');
  }

  if (found.length === 0) {
    const folder = basename(sourceRoot);
    if (folder) add(folder, 'folder');
  }
  return found;
}

function safeReaddir(path: string): string[] {
  try {
    return readdirSync(path);
  } catch {
    return [];
  }
}

function safeRead(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}
