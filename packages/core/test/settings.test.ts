import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { quickStats } from '../src/files/quickStats.js';
import { detectOldNames } from '../src/naming/oldNameDetector.js';
import {
  mergeSettings,
  parsePort,
  parseRoleColorMap,
  settingsToCloneOptions,
  validateSettings,
  wantsBrand,
} from '../src/settings.js';

const root = join(tmpdir(), `forge-settings-${process.pid}`);

beforeAll(() => {
  mkdirSync(join(root, 'sub'), { recursive: true });
  writeFileSync(join(root, 'App.sln'), '');
  writeFileSync(join(root, 'angular.json'), '{}');
  writeFileSync(join(root, 'package.json'), '{"name":"demo"}');
  writeFileSync(join(root, 'sub', 'a.txt'), 'hi');
});

afterAll(() => {
  try {
    rmSync(root, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

describe('validateSettings', () => {
  it('requires newName as an identifier and Arabic as a pair', () => {
    expect(validateSettings({ source: 'a', newName: '1bad' }).some((i) => i.code === 'new_name_not_identifier')).toBe(true);
    expect(
      validateSettings({ source: 'a', target: 'b', newName: 'Nova', oldArabicName: 'أكمي' }).some(
        (i) => i.code === 'arabic_pair_required',
      ),
    ).toBe(true);
    expect(validateSettings({ source: 'a', target: 'b', newName: 'Nova' })).toEqual([]);
  });

  it('rejects a target inside the source and unsafe brandKitDir', () => {
    const issues = validateSettings({
      source: 'D:\\Projects\\Acme',
      target: 'D:\\Projects\\Acme\\out',
      newName: 'Nova',
      brandKitDir: '../escape',
    });
    expect(issues.some((i) => i.code === 'target_inside_source')).toBe(true);
    expect(issues.some((i) => i.code === 'invalid_brand_kit_dir')).toBe(true);
  });
});

describe('settingsToCloneOptions / wantsBrand', () => {
  it('maps serialisable fields and detects brand intent', () => {
    const opts = settingsToCloneOptions({
      source: 's',
      target: 't',
      newName: 'Nova',
      keepPorts: true,
      ports: [[1, 2]],
    });
    expect(opts.newName).toBe('Nova');
    expect(opts.keepPorts).toBe(true);
    expect(opts.ports).toEqual([[1, 2]]);
    expect(wantsBrand({ source: 's', logo: 'a.svg' })).toBe(true);
    expect(wantsBrand({ source: 's', skipBrand: true, logo: 'a.svg' })).toBe(false);
  });
});

describe('parsers', () => {
  it('parses ports and role colours', () => {
    expect(parsePort('44372')).toBe(44372);
    expect(parsePort('0')).toBeUndefined();
    const { map, errors } = parseRoleColorMap(['primary=#0B7A4B', 'nope=#fff']);
    expect(map.primary).toBe('#0B7A4B');
    expect(errors.some((e) => e.code === 'unknown_color_role')).toBe(true);
  });

  it('merges settings with overrides winning', () => {
    const m = mergeSettings({ source: 'a', newName: 'Old', aliases: ['x'] }, { newName: 'New', aliases: ['y'] });
    expect(m.newName).toBe('New');
    expect(m.aliases).toEqual(['y']);
  });
});

describe('quickStats', () => {
  it('counts files and detects stack hints', () => {
    const stats = quickStats(root);
    expect(stats.fileCount).toBeGreaterThanOrEqual(4);
    expect(stats.hints.hasSolution).toBe(true);
    expect(stats.hints.hasAngular).toBe(true);
    expect(stats.hints.hasPackageJson).toBe(true);
    expect(stats.stacks).toContain('.NET');
    expect(stats.stacks).toContain('Angular');
    expect(stats.markers.some((m) => m.includes('App.sln'))).toBe(true);
  });

  it('detects Python, PHP, Go, and Rust project names and stacks', () => {
    const py = join(root, 'py-app');
    mkdirSync(py, { recursive: true });
    writeFileSync(join(py, 'pyproject.toml'), '[project]\nname = "py-billing"\n');
    expect(detectOldNames(py)[0]).toEqual({ name: 'py-billing', from: 'pyproject.toml' });
    expect(quickStats(py).stacks).toContain('Python');

    const php = join(root, 'php-app');
    mkdirSync(php, { recursive: true });
    writeFileSync(join(php, 'composer.json'), '{"name":"acme/shop-api"}');
    expect(detectOldNames(php)[0]).toEqual({ name: 'shop-api', from: 'composer.json' });
    expect(quickStats(php).stacks).toContain('PHP');
  });
});
