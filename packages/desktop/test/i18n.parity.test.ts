import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const ar = JSON.parse(readFileSync(join(here, '../src/renderer/locales/ar.json'), 'utf8')) as Record<string, unknown>;
const en = JSON.parse(readFileSync(join(here, '../src/renderer/locales/en.json'), 'utf8')) as Record<string, unknown>;

function keysOf(obj: unknown, prefix = ''): string[] {
  if (!obj || typeof obj !== 'object') return [];
  return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) => {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') return keysOf(v, path);
    return [path];
  });
}

describe('i18n key parity', () => {
  it('ar and en expose the same keys', () => {
    expect(keysOf(ar).sort()).toEqual(keysOf(en).sort());
  });
});
