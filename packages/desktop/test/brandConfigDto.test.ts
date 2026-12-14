import { describe, expect, it } from 'vitest';
import { emptySettings, openSuggestions, resultKind, toCloneSettingsDto } from '../src/renderer/state/types.js';

describe('look-alike spellings', () => {
  const suggestions = [{ word: 'acne', occurrences: 476, exampleFile: 'a.css' }];

  it('never claims a clean result while one stayed', () => {
    expect(resultKind({ exitCode: 0, totals: { leftovers: 0 }, aliasSuggestions: suggestions })).toBe('lookalikes');
    expect(resultKind({ exitCode: 0, totals: { leftovers: 0 }, aliasSuggestions: [] })).toBe('success');
    expect(resultKind({ exitCode: 2, totals: { leftovers: 3 }, aliasSuggestions: suggestions })).toBe('withIssues');
    const keys = { key: 'todoKeys', count: 3, bad: false };
    const build = { key: 'todoBuild', count: 1, bad: true };
    const check = { id: '1', project: '.', command: 'npm run build', status: 'failed' as const, durationMs: 1 };
    const verification = { durationMs: 1, checks: [check] };
    expect(resultKind({ exitCode: 0, totals: { leftovers: 0 }, todo: [keys] })).toBe('review');
    expect(resultKind({ exitCode: 2, totals: { leftovers: 0 }, todo: [build, keys], verification })).toBe('buildFailed');
    expect(resultKind({ exitCode: 2, totals: { leftovers: 2 }, todo: [build], verification })).toBe('withIssues');
    expect(resultKind(null)).toBe('withIssues');
  });

  it('offers only words that are not aliases yet', () => {
    expect(openSuggestions(suggestions, [])).toHaveLength(1);
    expect(openSuggestions(suggestions, ['Acne'])).toHaveLength(0);
  });
});

describe('Brand/Config settings mapping', () => {
  it('serialises brand colours and skip flags', () => {
    const dto = toCloneSettingsDto({
      ...emptySettings(),
      source: 'D:\\Acme',
      logo: 'D:\\logos\\nova.svg',
      brandColors: { primary: '#2F6F4E', accent: '#C6A04B' },
      oldColors: { primary: '#74142F' },
      skipBrand: false,
      keepColors: false,
      writeBrandKit: true,
    });
    expect(dto.logo).toBe('D:\\logos\\nova.svg');
    expect(dto.brandColors).toEqual({ primary: '#2F6F4E', accent: '#C6A04B' });
    expect(dto.oldColors).toEqual({ primary: '#74142F' });
    expect(dto.skipBrand).toBe(false);
  });

  it('serialises config tables and keep toggles', () => {
    const dto = toCloneSettingsDto({
      ...emptySettings(),
      source: 'D:\\Acme',
      config: true,
      keepSecrets: true,
      ports: [[5000, 5100]],
      domains: [['old.local', 'new.local']],
      dbServer: 'localhost',
      dbNames: [['Acme', 'Nova']],
    });
    expect(dto.keepSecrets).toBe(true);
    expect(dto.ports).toEqual([[5000, 5100]]);
    expect(dto.domains).toEqual([['old.local', 'new.local']]);
    expect(dto.dbServer).toBe('localhost');
    expect(dto.dbNames).toEqual([['Acme', 'Nova']]);
  });

  it('omits empty brand maps when skipBrand', () => {
    const dto = toCloneSettingsDto({
      ...emptySettings(),
      source: 'D:\\x',
      skipBrand: true,
    });
    expect(dto.skipBrand).toBe(true);
    expect(dto.brandColors).toBeUndefined();
    expect(dto.logo).toBeUndefined();
  });
});
