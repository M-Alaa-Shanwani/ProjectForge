import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import { progressText } from '../src/renderer/lib/progressText.js';

const locale = (l: string) => JSON.parse(readFileSync(join(__dirname, '../src/renderer/locales', l + '.json'), 'utf8'));

const t = ((key: string, o: { defaultValue: string }) => (key === 'progress.Writing' ? 'بيكتب' : o.defaultValue)) as unknown as TFunction;

describe('progressText', () => {
  it('translates the words and keeps the numbers', () => {
    expect(progressText(t, 'Writing… 12/90')).toBe('بيكتب… 12/90');
    expect(progressText(t, 'Planning… 250 files')).toBe('Planning… 250');
    expect(progressText(t, 'Writing…')).toBe('بيكتب…');
    expect(progressText(t, 'done')).toBe('done');
  });

  it('every engine message has a key', () => {
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]));
    const said = new Set(
      files(join(__dirname, '../../core/src')).flatMap((f) =>
        [...readFileSync(f, 'utf8').matchAll(/(?:[pP]rogress|log)[^(\n]{0,12}\(\s*['`]([A-Z][A-Za-z ]+)…/g)].map((m) => m[1]!),
      ),
    );
    expect(said.size).toBeGreaterThan(8);
    for (const l of ['en', 'ar']) expect([...said].filter((m) => !locale(l).progress[m])).toEqual([]);
  });
});
