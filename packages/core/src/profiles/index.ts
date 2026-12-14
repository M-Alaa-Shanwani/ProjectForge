/**
 * Built-in knowledge of stacks: how to recognise and check them. There are no user-written profiles,
 * because a file inside a cloned project must not choose the commands that run.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DEFAULT_EXCLUDED_FOLDERS } from '../files/pathFilter.js';
import { ABP_SECRET_RULES } from './secretRules.js';
import type { CheckCommand, PackageManager, ProfileId, StackProfile, StackProject } from './types.js';

export type * from './types.js';

const dotnetBuild = (project: StackProject): CheckCommand[] => [
  {
    kind: 'build',
    tool: 'dotnet',
    // No build servers: they outlive the build, so stopping it would leave them running.
    args: ['build', basename(project.file), '-nologo', '-v', 'minimal', '-nodeReuse:false', '-p:UseSharedCompilation=false'],
  },
];

const INSTALL: Record<PackageManager, { locked: string[]; plain: string[] }> = {
  npm: { locked: ['ci', '--no-audit', '--no-fund'], plain: ['install', '--no-package-lock', '--no-audit', '--no-fund'] },
  yarn: { locked: ['install', '--frozen-lockfile', '--non-interactive'], plain: ['install', '--pure-lockfile', '--non-interactive'] },
  pnpm: { locked: ['install', '--frozen-lockfile'], plain: ['install', '--no-lockfile'] },
};

function packageChecks(project: StackProject, build: string[]): CheckCommand[] {
  const tool = project.packageManager ?? 'npm';
  const { locked, plain } = INSTALL[tool];
  const fallbacks: CheckCommand['fallbacks'] = [];
  for (const other of project.otherManagers ?? []) {
    fallbacks.push({ tool: other, args: INSTALL[other].locked, note: `${tool} could not install its lock file; ${other} could. One of the two lock files is out of date.` });
  }
  const peers = tool === 'npm' ? ['--legacy-peer-deps'] : [];
  const peerNote = peers.length ? ' Conflicts between packages were ignored (--legacy-peer-deps).' : '';
  if (project.hasLock) {
    if (peers.length) fallbacks.push({ tool, args: [...locked, ...peers], note: peerNote.trim() });
    fallbacks.push({ tool, args: [...plain, ...peers], note: `The lock file does not match package.json; packages were installed without it.${peerNote}` });
  } else if (peers.length) fallbacks.push({ tool, args: [...plain, ...peers], note: peerNote.trim() });
  return [
    { kind: 'install', tool, args: project.hasLock ? locked : plain, fallbacks },
    { kind: 'build', tool, args: build },
  ];
}

export const PROFILES: Record<ProfileId, StackProfile> = {
  dotnet: { id: 'dotnet', checks: dotnetBuild },
  abp: { id: 'abp', extends: 'dotnet', checks: dotnetBuild, secretRules: ABP_SECRET_RULES },
  angular: {
    id: 'angular',
    extends: 'node',
    checks: (p) => packageChecks(p, p.hasBuildScript ? ['run', 'build'] : p.packageManager === 'npm' ? ['exec', '--no', '--', 'ng', 'build'] : ['exec', 'ng', 'build']),
  },
  node: { id: 'node', checks: (p) => packageChecks(p, ['run', 'build']) },
  go: { id: 'go', checks: () => [{ kind: 'build', tool: 'go', args: ['build', './...'] }] },
  rust: { id: 'rust', checks: () => [{ kind: 'build', tool: 'cargo', args: ['check'] }] },
};

const MAX_DEPTH = 6;
const SKIPPED = new Set([...DEFAULT_EXCLUDED_FOLDERS.map((f) => f.toLowerCase()), '.forge', '.yarn', 'wwwroot']);
const LOCKS: Array<[string, PackageManager]> = [['package-lock.json', 'npm'], ['yarn.lock', 'yarn'], ['pnpm-lock.yaml', 'pnpm']];
/** A clone writes its files within moments; only a clear difference says which lock file is in use. */
const SAME_TIME_MS = 60_000;

const depth = (path: string): number => path.split('/').length;
const folder = (path: string): string => (dirname(path) === '.' ? '' : dirname(path));
const inside = (dir: string, parent: string): boolean => parent === '' || dir === parent || dir.startsWith(parent + '/');

/** Projects of a folder, nearest the root first. */
export function detectProjects(root: string): StackProject[] {
  const files: string[] = [];
  const walk = (rel: string, level: number): void => {
    let entries;
    try {
      entries = readdirSync(join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (level < MAX_DEPTH && !SKIPPED.has(e.name.toLowerCase())) walk(path, level + 1);
      } else if (e.isFile()) files.push(path);
    }
  };
  walk('', 1);
  const read = (path: string): string => {
    try {
      return readFileSync(join(root, path), 'utf8');
    } catch {
      return '';
    }
  };
  const near = (a: string, b: string): number => depth(a) - depth(b) || a.localeCompare(b);

  const projects: StackProject[] = [];
  const csprojs = files.filter((f) => /\.csproj$/i.test(f)).sort(near);
  const isAbp =
    files.some((f) => /\.(abpsln|abpmdl)$/i.test(f)) || csprojs.some((f) => /"Volo\.Abp\./.test(read(f)));
  const dotnet: ProfileId = isAbp ? 'abp' : 'dotnet';
  const solutions = files.filter((f) => /\.slnx?$/i.test(f)).sort(near);
  (solutions.length ? solutions : csprojs).forEach((file, i) => {
    projects.push({
      profile: dotnet,
      dir: folder(file),
      file,
      skip: solutions.length && i > 0 ? `${solutions[0]} is nearer the root and is built instead` : undefined,
    });
  });

  const angular = new Set(files.filter((f) => basename(f).toLowerCase() === 'angular.json').map(folder));
  const dotnetDirs = csprojs.map(folder);
  for (const file of files.filter((f) => basename(f) === 'package.json').sort(near)) {
    const dir = folder(file);
    let scripts: Record<string, unknown> = {};
    try {
      scripts = (JSON.parse(read(file).replace(/^\uFEFF/, '')) as { scripts?: Record<string, unknown> }).scripts ?? {};
    } catch {
      continue;
    }
    const hasBuildScript = typeof scripts.build === 'string';
    const isAngular = angular.has(dir);
    if (!isAngular) {
      if (!hasBuildScript) continue;
      if ([...angular].some((a) => inside(dir, a)) || dotnetDirs.some((d) => d !== '' && inside(dir, d))) continue;
    }
    projects.push({ profile: isAngular ? 'angular' : 'node', dir, file, hasBuildScript, ...chooseManager(root, dir, files) });
  }

  for (const file of files.filter((f) => basename(f) === 'go.mod').sort(near)) {
    projects.push({ profile: 'go', dir: folder(file), file });
  }
  for (const file of files.filter((f) => basename(f) === 'Cargo.toml').sort(near)) {
    projects.push({ profile: 'rust', dir: folder(file), file });
  }
  return projects;
}

function chooseManager(root: string, dir: string, files: readonly string[]): Pick<StackProject, 'packageManager' | 'hasLock' | 'otherManagers'> {
  const locks = LOCKS.flatMap(([name, manager]) => {
    const path = dir ? `${dir}/${name}` : name;
    return files.includes(path) ? [{ manager, time: statSync(join(root, path)).mtimeMs }] : [];
  });
  if (!locks.length) return { packageManager: 'npm', hasLock: false };
  const newest = Math.max(...locks.map((l) => l.time));
  const recent = locks.filter((l) => newest - l.time <= SAME_TIME_MS);
  const packageManager = recent[0]!.manager;
  const otherManagers = locks.map((l) => l.manager).filter((m) => m !== packageManager);
  return { packageManager, hasLock: true, ...(otherManagers.length ? { otherManagers } : {}) };
}
