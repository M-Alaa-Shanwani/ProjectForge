import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clone } from '../src/engine.js';
import { renderHtml, writeHtmlReport } from '../src/reporting/html.js';
import { HTML_STRINGS } from '../src/reporting/htmlStrings.js';
import type { RunReport } from '../src/reporting/report.js';

const evil = '<img src=x onerror="alert(1)">\'`&';

function report(extra: Partial<RunReport> = {}): RunReport {
  return {
    tool: 'forge',
    mode: 'clone',
    startedAt: '2026-12-03T10:00:00.000Z',
    durationMs: 1000,
    source: `C:\\${evil}`,
    target: 'D:\\out',
    names: { oldName: evil, newName: 'Nova', aliases: [] },
    totals: { filesKept: 1, excludedEntries: 0, rewritten: 0, copied: 0, binary: 0, links: 0, skipped: 0, replacements: 0, pathsRenamed: 0, leftovers: 0 },
    formCounts: {},
    rewrittenFiles: [],
    renamedPaths: [],
    binaryFilesWithOldName: [],
    skipped: [],
    leftovers: [],
    aliasSuggestions: [],
    connectionStrings: [],
    configChanges: [],
    warnings: [],
    exitCode: 0,
    ...extra,
  };
}

describe('renderHtml', () => {
  it('escapes everything that comes from the project', () => {
    const html = renderHtml(
      report({
        warnings: [evil],
        skipped: [{ path: evil, reason: evil }],
        leftovers: [{ path: evil, line: 1, match: evil, context: evil }],
        aliasSuggestions: [{ word: evil, occurrences: 1, exampleFile: evil }],
        configChanges: [{ path: evil, location: evil, kind: 'secret', before: evil, after: evil, note: evil }],
        keys: [{ path: evil, line: 1, kind: 'google', masked: evil }],
        verification: {
          startedAt: '',
          durationMs: 1,
          changedFiles: [evil],
          notes: [evil],
          checks: [{ id: 'x', profile: 'node', project: evil, kind: 'build', command: evil, status: 'failed', durationMs: 1, errors: [evil], log: evil }],
        },
        brand: {
          palette: { primary: 'red;}</style><script>', accent: '#112233', neutral: '#222222', primaryAnchorStep: 500, accentAnchorStep: 500 },
          slotsReplaced: [],
          colourMappings: [],
          imageAudit: { checked: 1, unreadable: 0, tooLarge: 0, flagged: [{ path: evil, level: 'likely', reason: 'logoShape' }] },
        } as unknown as RunReport['brand'],
      }),
    );
    expect(html).not.toContain('<img src=x');
    expect(html.match(/<script>/g)).toHaveLength(1);
    expect(html.match(/<\/style>/g)).toHaveLength(1);
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/(?:src|href)="https?:|url\(|@import/i);
  });

  it('gives the verdict from what was found', () => {
    expect(renderHtml(report())).toContain('verdict clean');
    expect(renderHtml(report({ keys: [{ path: 'a', line: 1, kind: 'google', masked: 'x' }] }))).toContain('verdict check');
    expect(renderHtml(report({ exitCode: 2 }))).toContain('verdict bad');
    expect(renderHtml(report({ mode: 'dry-run' }))).toContain('verdict preview');
  });

  it('has every text in both languages', () => {
    expect(Object.keys(HTML_STRINGS.ar).sort()).toEqual(Object.keys(HTML_STRINGS.en).sort());
    for (const value of [...Object.values(HTML_STRINGS.ar), ...Object.values(HTML_STRINGS.en)]) expect(value.trim()).not.toBe('');
  });

  it('is written next to the other reports', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forge-html-'));
    try {
      mkdirSync(join(root, 'src'));
      writeFileSync(join(root, 'src', 'a.txt'), 'Acme');
      const run = clone({ source: join(root, 'src'), target: join(root, 'out'), oldName: 'Acme', newName: 'Nova', git: false });
      const file = await writeHtmlReport(run.report, join(root, 'out', '.forge'));
      expect(readFileSync(file, 'utf8')).toContain('Nova');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
