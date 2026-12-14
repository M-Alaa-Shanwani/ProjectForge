import { describe, expect, it } from 'vitest';
import { canLeavePreview } from '../src/renderer/lib/validation.js';
import { clone, settingsToCloneOptions } from '@forge/core';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const fixture = join(dirname(fileURLToPath(import.meta.url)), 'fixtures/mini-acme');

describe('preview / run gates', () => {
  it('blocks leaving Preview while stale', () => {
    expect(canLeavePreview({ stale: true, hasReport: true }).ok).toBe(false);
    expect(canLeavePreview({ stale: false, hasReport: false }).ok).toBe(false);
    expect(canLeavePreview({ stale: false, hasReport: true }).ok).toBe(true);
  });

  it('dry-run then clone of mini fixture leaves 0 leftovers', () => {
    const out = mkdtempSync(join(process.env.TEMP || tmpdir(), 'forge-b6-'));
    const target = join(out, 'Nova');
    try {
      const dry = clone(
        settingsToCloneOptions({
          source: fixture,
          target,
          oldName: 'Acme',
          newName: 'Nova',
          aliases: ['ACME'],
          dryRun: true,
          reportDir: join(out, 'dry-report'),
          config: false,
          git: false,
        }),
      );
      expect(dry.report.mode).toBe('dry-run');
      expect(dry.report.totals.replacements).toBeGreaterThan(0);

      const real = clone(
        settingsToCloneOptions({
          source: fixture,
          target,
          oldName: 'Acme',
          newName: 'Nova',
          aliases: ['ACME'],
          dryRun: false,
          reportDir: join(out, 'report'),
          config: false,
          git: false,
        }),
      );
      expect(real.report.totals.leftovers).toBe(0);
      expect(real.report.exitCode).toBe(0);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
