import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clone, scan } from '../src/engine.js';
import { executePlan, TargetNotEmptyError } from '../src/execution/executor.js';
import { NameMap } from '../src/naming/nameMap.js';
import { detectOldNames } from '../src/naming/oldNameDetector.js';

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
let root: string;
let source: string;

function put(rel: string, content: string | Buffer): void {
  const path = join(source, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

const read = (base: string, rel: string): Buffer => readFileSync(join(base, rel));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'forge-test-'));
  source = join(root, 'Contoso');
  put('Contoso.sln', 'Project("Contoso.Domain") = "src\\Contoso.Domain\\Contoso.Domain.csproj"\r\n');
  put('src/Contoso.Domain/ContosoConsts.cs', Buffer.concat([BOM, Buffer.from('namespace Org.Contoso;\r\npublic class contosoDbContext { } // CONTOSO\r\n')]));
  put('src/Contoso.Domain/Localization/ar.json', '{ "AppName": "كونتوسو", "Copy": "© كونتوسو" }\n');
  put('src/Contoso.Host/appsettings.json', '{ "ConnectionStrings": { "Default": "Server=10.0.0.5;Database=Contosodb;User Id=sa;Password=Sup3r!" } }\n');
  put('src/Contoso.Host/wwwroot/css/contaso.css', '.contaso-hero { color: #74142F; } /* Contoso theme */\n');
  put('src/Contoso.Host/wwwroot/logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, ...Buffer.from('Contoso')]));
  put('angular/package.json', '{ "name": "contoso-store" }\n');
  put('angular/node_modules/lib/index.js', 'module.exports = "Contoso";\n');
  put('src/Contoso.Host/bin/Debug/Contoso.Host.dll', Buffer.from([0, 1, 2]));
  put('src/Contoso.Host/Logs/logs.txt', 'Contoso started\n');
  put('README.md', 'No name here.\n');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const options = (target: string) => ({
  source,
  target,
  newName: 'Fabrikam',
  oldArabicName: 'كونتوسو',
  newArabicName: 'فابريكام',
  aliases: ['Contaso'],
});

describe('clone', () => {
  it('renames contents and paths in every case form, EN and AR, and leaves no trace', () => {
    const target = join(root, 'Fabrikam');
    const { report } = clone(options(target));

    expect(existsSync(join(target, 'Fabrikam.sln'))).toBe(true);
    expect(read(target, 'src/Fabrikam.Domain/FabrikamConsts.cs')).toEqual(
      Buffer.concat([BOM, Buffer.from('namespace Org.Fabrikam;\r\npublic class fabrikamDbContext { } // FABRIKAM\r\n')]),
    );
    expect(read(target, 'src/Fabrikam.Domain/Localization/ar.json').toString('utf8')).toBe('{ "AppName": "فابريكام", "Copy": "© فابريكام" }\n');
    expect(read(target, 'src/Fabrikam.Host/wwwroot/css/fabrikam.css').toString()).toBe('.fabrikam-hero { color: #74142F; } /* Fabrikam theme */\n');
    expect(read(target, 'angular/package.json').toString()).toBe('{ "name": "fabrikam-store" }\n');
    expect(read(target, 'README.md').toString()).toBe('No name here.\n');

    expect(report.totals.leftovers).toBe(0);
    expect(report.leftovers).toEqual([]);
    expect(report.exitCode).toBe(0);
  });

  it('copies binaries untouched and lists those that contain the old name', () => {
    const target = join(root, 'Fabrikam');
    const { report } = clone(options(target));

    expect(read(target, 'src/Fabrikam.Host/wwwroot/logo.png')).toEqual(read(source, 'src/Contoso.Host/wwwroot/logo.png'));
    expect(report.binaryFilesWithOldName).toEqual([join('src', 'Contoso.Host', 'wwwroot', 'logo.png')]);
  });

  it('excludes build output, packages and logs', () => {
    const target = join(root, 'Fabrikam');
    const { report } = clone(options(target));

    expect(existsSync(join(target, 'angular/node_modules'))).toBe(false);
    expect(existsSync(join(target, 'src/Fabrikam.Host/bin'))).toBe(false);
    expect(existsSync(join(target, 'src/Fabrikam.Host/Logs'))).toBe(false);
    expect(report.totals.excludedEntries).toBe(3);
  });

  it('honours extra exclude globs', () => {
    const target = join(root, 'Fabrikam');
    clone({ ...options(target), exclude: ['**/wwwroot/css/**'] });
    expect(existsSync(join(target, 'src/Fabrikam.Host/wwwroot/css'))).toBe(false);
  });

  it('dry run writes nothing and reports the same counts as the real run', () => {
    const target = join(root, 'Fabrikam');
    const dry = clone({ ...options(target), dryRun: true, reportDir: join(root, 'dry-report') });
    expect(existsSync(target)).toBe(false);

    const real = clone(options(target));
    const { leftovers: _a, ...dryTotals } = dry.report.totals;
    const { leftovers: _b, ...realTotals } = real.report.totals;
    expect(dryTotals).toEqual(realTotals);
    expect(dry.report.renamedPaths).toEqual(real.report.renamedPaths);
  });

  it('starts a fresh git history with one commit and keeps the report out of it', () => {
    const target = join(root, 'Fabrikam');
    const { report, reportFiles } = clone(options(target));
    if (!report.git?.commit) return; // git identity not configured on this machine; covered by the warning path

    const log = spawnSync('git', ['log', '--oneline'], { cwd: target, encoding: 'utf8' }).stdout.trim().split('\n');
    expect(log).toHaveLength(1);
    expect(existsSync(reportFiles!.markdown)).toBe(true);
    const tracked = spawnSync('git', ['ls-files'], { cwd: target, encoding: 'utf8' }).stdout;
    expect(tracked).not.toContain('.forge');
  });

  it('reports connection strings with the password masked when the config stage is off', () => {
    const { report } = clone({ ...options(join(root, 'Fabrikam')), config: false });
    expect(report.connectionStrings).toHaveLength(1);
    expect(report.connectionStrings[0]!.masked).toContain('Database=Fabrikamdb');
    expect(report.connectionStrings[0]!.masked).toContain('Password=***');
    expect(report.connectionStrings[0]!.masked).not.toContain('Sup3r');
  });

  it('suggests look-alike spellings that were not given as aliases', () => {
    const { report } = clone({ ...options(join(root, 'Fabrikam')), aliases: [] });
    expect(report.aliasSuggestions.map((a) => a.word)).toContain('contaso');
    expect(report.leftovers.some((l) => /contaso/i.test(l.match))).toBe(false); // not an alias yet, so not a leftover either
  });

  it('refuses a non-empty target unless overwrite is set', () => {
    const target = join(root, 'Fabrikam');
    mkdirSync(target);
    writeFileSync(join(target, 'keep.txt'), 'x');

    expect(() => clone(options(target))).toThrow(TargetNotEmptyError);
    expect(clone({ ...options(target), overwrite: true, git: false }).report.exitCode).toBe(0);
  });

  it('skips files whose target path collides with another file', () => {
    put('docs/Contoso.md', 'a');
    put('docs/Fabrikam.md', 'b');
    const { report } = clone({ ...options(join(root, 'Fabrikam')), git: false });

    expect(report.exitCode).toBe(2);
    expect(report.skipped.some((s) => s.reason.includes('conflicts'))).toBe(true);
  });

  it('redirects a folder link that points inside the source to the new project', () => {
    put('.agents/skills/contoso-skill/SKILL.md', 'Contoso skill\n');
    mkdirSync(join(source, '.claude/skills'), { recursive: true });
    symlinkSync(join(source, '.agents/skills/contoso-skill'), join(source, '.claude/skills/contoso-skill'), 'junction');

    const target = join(root, 'Fabrikam');
    const { report } = clone({ ...options(target), git: false });

    const link = join(target, '.claude/skills/fabrikam-skill');
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(realpathSync(link)).toBe(realpathSync(join(target, '.agents/skills/fabrikam-skill')));
    expect(readFileSync(join(link, 'SKILL.md'), 'utf8')).toBe('Fabrikam skill\n');
    expect(report.skipped).toEqual([]);
  });

  it('refuses a target inside the source', () => {
    expect(() => clone(options(join(source, 'out')))).toThrow(/inside/);
  });

  it('never text-edits known binary extensions even without NUL bytes', () => {
    put('assets/font.woff2', 'Contoso font data without nul');
    const target = join(root, 'Fabrikam');
    clone({ ...options(target), git: false });
    expect(read(target, 'assets/font.woff2').toString()).toBe('Contoso font data without nul');
  });

  it('blocks path traversal in executePlan targets', () => {
    const target = join(root, 'SafeTarget');
    const escaped = join(root, 'escaped.txt');
    const map = new NameMap({ oldName: 'Contoso', newName: 'Fabrikam' });
    const result = executePlan(
      {
        sourceRoot: source,
        files: [{ source: 'README.md', target: '../escaped.txt', action: 'copy', size: 10, replacements: 0 }],
        directories: [],
        excluded: [],
        leftovers: [],
        aliasSuggestions: [],
        connectionStrings: [],
        keys: [],
        formCounts: {},
        warnings: [],
      },
      map,
      target,
    );
    expect(existsSync(escaped)).toBe(false);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]!.reason).toContain('Unsafe target path');
  });
});

describe('scan and detection', () => {
  it('detects the old name from the solution file', () => {
    expect(detectOldNames(source)[0]?.name).toBe('Contoso');
  });

  it('counts each spelling without writing anything', () => {
    const { report } = scan({ source, oldArabicName: 'كونتوسو' });
    expect(report.names.oldName).toBe('Contoso');
    expect(report.formCounts['Contoso']).toBeGreaterThan(0);
    expect(report.formCounts['CONTOSO']).toBe(1);
    expect(report.formCounts['كونتوسو']).toBe(2);
    expect(existsSync(join(root, 'Fabrikam'))).toBe(false);
  });
});
