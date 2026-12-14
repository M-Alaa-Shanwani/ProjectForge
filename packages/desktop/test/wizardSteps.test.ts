import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { detectOldNames, quickStats, scan } from '@forge/core';
import {
  canLeaveBrand,
  canLeaveNames,
  canLeaveSource,
  canLeaveTarget,
  previewNameForms,
  targetInsideSource,
} from '../src/renderer/lib/validation.js';
import { emptySettings, fromCloneSettingsDto, toBrandPreview, toCloneSettingsDto, withSource } from '../src/renderer/state/types.js';

const fixture = join(dirname(fileURLToPath(import.meta.url)), 'fixtures/mini-acme');

describe('wizard step gates', () => {
  it('blocks Source without a path', () => {
    expect(canLeaveSource(emptySettings()).ok).toBe(false);
    expect(canLeaveSource({ ...emptySettings(), source: fixture }).ok).toBe(true);
  });

  it('requires identifier new name and Arabic pair', () => {
    const base = { ...emptySettings(), source: fixture, oldName: 'Acme', newName: 'Nova' };
    expect(canLeaveNames(base).ok).toBe(true);
    expect(canLeaveNames({ ...base, newName: '123bad' }).codes).toContain('new_name_not_identifier');
    expect(canLeaveNames({ ...base, oldArabicName: 'أكمى' }).codes).toContain('arabic_pair_required');
    expect(canLeaveNames({ ...base, oldArabicName: 'أكمى', newArabicName: 'نوفا' }).ok).toBe(true);
  });

  it('blocks target inside source', () => {
    const s = {
      ...emptySettings(),
      source: 'D:\\Projects\\Acme',
      target: 'D:\\Projects\\Acme\\out',
    };
    expect(targetInsideSource(s.source, s.target)).toBe(true);
    expect(canLeaveTarget(s).codes).toContain('target_inside_source');
    expect(canLeaveTarget({ ...s, target: 'D:\\Projects\\Nova' }).ok).toBe(true);
  });

  it('previews name forms for the Names step', () => {
    const forms = previewNameForms('NovaStore');
    expect(forms.find((f) => f.kind === 'kebab-case')?.value).toBe('nova-store');
    expect(forms.find((f) => f.kind === 'PascalCase')?.value).toBe('NovaStore');
  });
});

describe('settings DTO round-trip', () => {
  it('omits empty optional fields and restores them', () => {
    const s = {
      ...emptySettings(),
      source: fixture,
      newName: 'Nova',
      oldName: 'Acme',
      aliases: ['ACME'],
      git: true,
    };
    const dto = toCloneSettingsDto(s);
    expect(dto.aliases).toEqual(['ACME']);
    expect(dto.target).toBeUndefined();
    const back = fromCloneSettingsDto(dto);
    expect(back.oldName).toBe('Acme');
    expect(back.aliases).toEqual(['ACME']);
    expect(back.git).toBe(true);
  });
});

describe('Source → Names fixture flow (T015)', () => {
  it('detects Acme, scans, and honours an added alias', () => {
    const stats = quickStats(fixture);
    expect(stats.hints.hasSolution).toBe(true);
    expect(stats.fileCount).toBeGreaterThan(0);

    const names = detectOldNames(fixture);
    expect(names[0]?.name).toBe('Acme');

    const aliases = ['ACME'];
    const result = scan({
      source: fixture,
      oldName: 'Acme',
      aliases,
    });
    expect(result.report.names.oldName).toBe('Acme');
    expect(result.report.names.aliases).toEqual(aliases);
    expect(result.report.totals.replacements).toBeGreaterThan(0);

    const out = mkdtempSync(join(process.env.TEMP || tmpdir(), 'forge-wizard-'));
    try {
      const profilePath = join(out, 'profile.json');
      writeFileSync(
        profilePath,
        JSON.stringify(
          toCloneSettingsDto({
            ...emptySettings(),
            source: fixture,
            oldName: 'Acme',
            newName: 'Nova',
            aliases,
            target: join(out, 'Nova'),
          }),
          null,
          2,
        ),
      );
      expect(fromCloneSettingsDto(JSON.parse(readFileSync(profilePath, 'utf8'))).aliases).toEqual(['ACME']);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});

describe('changing the project or the brand', () => {
  it('drops the old name and aliases of the previous project', () => {
    const prev = { ...emptySettings(), source: 'D:\\A', oldName: 'Acme', aliases: ['Acmme'], newName: 'Next' };
    expect(withSource(prev, 'D:\\B', 'Beta')).toMatchObject({ source: 'D:\\B', oldName: 'Beta', aliases: [], newName: 'Next' });
    expect(withSource(prev, 'd:\\a\\', 'Other')).toMatchObject({ oldName: 'Acme', aliases: ['Acmme'] });
  });

  it('clears the brand preview when a run had no brand, and keeps its palette when it had', () => {
    expect(toBrandPreview({ brand: null })).toBeNull();
    const brand = { palette: { primary: '#0B7A4B', accent: '#A67C2E', neutral: '#222222', primaryAnchorStep: 600, accentAnchorStep: 600 } } as never;
    expect(toBrandPreview({ brand })?.palette).toEqual({ primary: '#0B7A4B', accent: '#A67C2E', neutral: '#222222' });
  });

  it('gates half-typed colours and a target around the source', () => {
    expect(canLeaveBrand({ ...emptySettings(), brandColors: { primary: '#74' } }).codes).toEqual(['invalid_color']);
    expect(canLeaveBrand({ ...emptySettings(), brandColors: { primary: '#74142F' } }).ok).toBe(true);
    expect(canLeaveTarget({ ...emptySettings(), source: 'D:\\x\\app', target: 'D:\\x' }).codes).toEqual(['source_inside_target']);
  });
});
