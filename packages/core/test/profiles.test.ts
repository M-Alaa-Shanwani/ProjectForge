import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectProjects, PROFILES } from '../src/profiles/index.js';

let root: string;
const put = (rel: string, content = ''): string => {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
};
const pkg = (build = true): string => JSON.stringify({ scripts: build ? { build: 'x' } : {} });

beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'forge-prof-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('detectProjects', () => {
  it('finds ABP, Angular apps and the covered solution', () => {
    put('Shop.abpsln');
    put('Shop.sln');
    put('src/src.sln');
    put('src/Shop.Host/Shop.Host.csproj', '<Project/>');
    put('src/Shop.Host/package.json', pkg());
    put('angular/angular.json', '{}');
    put('angular/package.json', pkg(false));
    put('angular/yarn.lock');
    put('angular/projects/lib/package.json', pkg());
    put('package.json', pkg(false));
    const found = detectProjects(root);
    expect(found.map((p) => [p.profile, p.file, !!p.skip])).toEqual([
      ['abp', 'Shop.sln', false],
      ['abp', 'src/src.sln', true],
      ['angular', 'angular/package.json', false],
    ]);
    expect(PROFILES.angular.checks(found[2]!).map((c) => [c.tool, c.args[0]])).toEqual([['yarn', 'install'], ['yarn', 'exec']]);
  });

  it('knows ABP by its packages, and plain .NET without a solution', () => {
    put('A/A.csproj', '<PackageReference Include="Volo.Abp.Core" />');
    expect(detectProjects(root)[0]).toMatchObject({ profile: 'abp', dir: 'A' });
    put('A/A.csproj', '<Project/>');
    expect(detectProjects(root)[0]).toMatchObject({ profile: 'dotnet', file: 'A/A.csproj' });
  });

  it('builds a Node project only when it declares a build script', () => {
    put('package.json', pkg());
    put('tools/package.json', pkg(false));
    put('node_modules/x/package.json', pkg());
    expect(detectProjects(root).map((p) => [p.profile, p.dir, p.packageManager, p.hasLock])).toEqual([['node', '', 'npm', false]]);
  });

  it('takes the newer of two lock files, npm when they are equal', () => {
    put('package.json', pkg());
    const npm = put('package-lock.json');
    const yarn = put('yarn.lock');
    const now = Date.now() / 1000;
    utimesSync(npm, now, now);
    utimesSync(yarn, now + 10, now + 10);
    expect(detectProjects(root)[0]!.packageManager).toBe('npm');
    utimesSync(yarn, now + 9000, now + 9000);
    expect(detectProjects(root)[0]).toMatchObject({ packageManager: 'yarn', otherManagers: ['npm'] });
  });

  it('finds nothing in an unknown folder or a broken package.json', () => {
    put('readme.txt');
    put('package.json', '{ nope');
    expect(detectProjects(root)).toEqual([]);
  });

  it('detects Go and Rust projects cleanly', () => {
    put('go.mod', 'module example.com/acme\n');
    put('rust-svc/Cargo.toml', '[package]\nname = "acme-rs"\n');
    expect(detectProjects(root).map((p) => [p.profile, p.file])).toEqual([
      ['go', 'go.mod'],
      ['rust', 'rust-svc/Cargo.toml'],
    ]);
  });
});
