import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GitResult } from '../git.js';
import type { AliasSuggestion, ConnectionStringFinding, Leftover } from '../planning/types.js';
import type { BrandReportSection } from '../brand/brandStage.js';
import type { VerificationSection } from '../verification/verify.js';
import type { KeyFinding } from '../verification/keyScanner.js';
import type { ConfigChange } from '../config/configPlanner.js';

export interface RunReport {
  tool: string;
  mode: 'scan' | 'dry-run' | 'clone' | 'verify';
  startedAt: string;
  durationMs: number;
  source: string;
  target?: string;
  names: { oldName: string; newName?: string; oldArabicName?: string; newArabicName?: string; aliases: string[] };
  totals: {
    filesKept: number;
    excludedEntries: number;
    rewritten: number;
    copied: number;
    binary: number;
    links: number;
    skipped: number;
    replacements: number;
    pathsRenamed: number;
    leftovers: number;
  };
  formCounts: Record<string, number>;
  rewrittenFiles: Array<{ path: string; target: string; replacements: number }>;
  renamedPaths: Array<{ from: string; to: string }>;
  binaryFilesWithOldName: string[];
  skipped: Array<{ path: string; reason: string }>;
  leftovers: Leftover[];
  aliasSuggestions: AliasSuggestion[];
  connectionStrings: ConnectionStringFinding[];
  configChanges: ConfigChange[];
  /** Keys written in code, masked. Never edited. */
  keys?: KeyFinding[];
  brand?: BrandReportSection;
  git?: GitResult;
  /** Builds of the target, when they were asked for. */
  verification?: VerificationSection;
  warnings: string[];
  exitCode: 0 | 1 | 2;
}

/** English names of the key formats, for Markdown and the console. */
export const KEY_LABELS: Record<KeyFinding['kind'], string> = {
  privateKey: 'private key',
  serviceAccount: 'Google service account',
  google: 'Google API key',
  googleOAuth: 'Google OAuth secret',
  firebaseServer: 'Firebase server key',
  aws: 'AWS access key',
  stripe: 'Stripe live key',
  github: 'GitHub token',
  slack: 'Slack token',
  sendgrid: 'SendGrid key',
  jwt: 'signed token (JWT)',
};

export function writeReport(report: RunReport, directory: string): { markdown: string; json: string } {
  mkdirSync(directory, { recursive: true });
  const json = join(directory, 'report.json');
  const markdown = join(directory, 'report.md');
  writeFileSync(json, JSON.stringify(report, null, 2), 'utf8');
  writeFileSync(markdown, renderMarkdown(report), 'utf8');
  return { markdown, json };
}

const code = (value: string): string => '`' + value.replace(/`/g, "'") + '`';
const cell = (value: string): string => value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export function renderMarkdown(r: RunReport): string {
  const t = r.totals;
  const lines: string[] = [];
  const title = r.mode === 'scan' ? 'Scan' : r.mode === 'dry-run' ? 'Clone preview (dry run)' : r.mode === 'verify' ? 'Verification' : 'Clone';
  lines.push(`# ${title}: ${r.names.oldName}${r.names.newName ? ` → ${r.names.newName}` : ''}`, '');
  lines.push(`- **Source**: ${code(r.source)}`);
  if (r.target) lines.push(`- **Target**: ${code(r.target)}`);
  if (r.names.oldArabicName) lines.push(`- **Arabic**: ${r.names.oldArabicName}${r.names.newArabicName ? ` → ${r.names.newArabicName}` : ''}`);
  if (r.names.aliases.length) lines.push(`- **Aliases**: ${r.names.aliases.map(code).join(', ')}`);
  lines.push(`- **Started**: ${r.startedAt} · **Duration**: ${(r.durationMs / 1000).toFixed(1)} s · **Result**: ${['success', 'failed', 'partial'][r.exitCode]}`, '');

  lines.push('## Totals', '', '| | |', '|---|---:|');
  lines.push(`| Files kept | ${t.filesKept} |`, `| Excluded entries | ${t.excludedEntries} |`, `| Rewritten | ${t.rewritten} |`);
  lines.push(`| Copied unchanged | ${t.copied} |`, `| Binary | ${t.binary} |`, `| Links | ${t.links} |`, `| Skipped | ${t.skipped} |`);
  lines.push(`| Replacements | ${t.replacements} |`, `| Paths renamed | ${t.pathsRenamed} |`, `| **Leftovers** | **${t.leftovers}** |`, '');

  if (Object.keys(r.formCounts).length) {
    lines.push('## Spellings found', '', '| Spelling | Count |', '|---|---:|');
    for (const [form, count] of Object.entries(r.formCounts)) lines.push(`| ${code(form)} | ${count} |`);
    lines.push('');
  }

  lines.push('## Leftovers', '');
  if (r.mode === 'verify') lines.push('Not checked: the old name is not known.', '');
  else if (r.leftovers.length === 0) {
    lines.push('None. No trace of the old names in text or paths.', '');
    if (r.aliasSuggestions.length) lines.push('Look-alike spellings stayed, see *Possible aliases*.', '');
  } else {
    lines.push('| Path | Line | Match | Context |', '|---|---:|---|---|');
    for (const l of r.leftovers.slice(0, 500)) lines.push(`| ${code(l.path)} | ${l.line || 'path'} | ${code(l.match)} | ${cell(l.context)} |`);
    if (r.leftovers.length > 500) lines.push(`| … ${r.leftovers.length - 500} more in report.json | | | |`);
    lines.push('');
  }

  if (r.aliasSuggestions.length) {
    lines.push('## Possible aliases', '', 'Words one letter away from the old name. Add the real ones with `--alias` and run again.', '');
    lines.push('| Word | Occurrences | Example |', '|---|---:|---|');
    for (const a of r.aliasSuggestions.slice(0, 20)) lines.push(`| ${code(a.word)} | ${a.occurrences} | ${code(a.exampleFile)} |`);
    lines.push('');
  }

  if (r.binaryFilesWithOldName.length) {
    lines.push('## Binary files that contain an old name', '', 'Copied unchanged. Check them by hand (images with the old logo, archives, compiled files).', '');
    for (const f of r.binaryFilesWithOldName) lines.push(`- ${code(f)}`);
    lines.push('');
  }

  if (r.configChanges.length) {
    const labels: Record<string, string> = {
      secret: 'Secrets regenerated',
      credential: 'Credentials of the old client',
      connectionString: 'Connection strings rewritten',
      port: 'Ports moved',
      domain: 'Domains mapped',
      certificate: 'Certificates',
      devDefault: 'Development defaults (left as is)',
    };
    lines.push('## Configuration', '', 'Values are masked. New secrets exist only in the project files.', '');
    for (const kind of Object.keys(labels)) {
      const items = r.configChanges.filter((c) => c.kind === kind);
      if (!items.length) continue;
      lines.push(`### ${labels[kind]} (${items.length})`, '', '| File | Where | Before | After | Note |', '|---|---|---|---|---|');
      for (const c of items) lines.push(`| ${code(c.path)} | ${code(c.location)} | ${code(c.before)} | ${code(c.after)} | ${cell(c.note ?? '')} |`);
      lines.push('');
    }
    const needs = r.configChanges.filter((c) => c.kind === 'credential' && c.after === '(empty)');
    if (needs.length) {
      lines.push(`**Needs a value for the new project:** ${needs.map((c) => code(`${c.path} → ${c.location}`)).join(', ')}`, '');
    }
  }

  if (r.connectionStrings.length) {
    const intro = r.configChanges.length
      ? 'As they are in the new project (passwords masked).'
      : 'Carried over as they are (passwords masked here). Point them at the new project\'s databases before running it.';
    lines.push('## Connection strings', '', intro, '');
    lines.push('| File | Line | Value |', '|---|---:|---|');
    for (const c of r.connectionStrings) lines.push(`| ${code(c.path)} | ${c.line} | ${code(c.masked)} |`);
    lines.push('');
  }

  if (r.keys?.length) {
    lines.push(`## Keys written in files (${r.keys.length})`, '', 'They may belong to the old client. Nothing was edited, because the project may need them to run: replace them with keys of the new client.', '');
    lines.push('| File | Line | Kind | Value |', '|---|---:|---|---|');
    for (const k of r.keys.slice(0, 200)) lines.push(`| ${code(k.path)} | ${k.line} | ${KEY_LABELS[k.kind]} | ${code(k.masked)} |`);
    lines.push('');
  }

  if (r.brand) {
    const b = r.brand;
    lines.push('## Brand', '');
    lines.push(
      `- **Primary**: ${code(b.palette.primary)} (ramp step ${b.palette.primaryAnchorStep}) · **Accent**: ${code(b.palette.accent)} (step ${b.palette.accentAnchorStep}) · **Neutral**: ${code(b.palette.neutral)}`,
    );
    lines.push(
      `- **Chart pair**: ${code(b.validation.chart[0])}, ${code(b.validation.chart[1])} · **Text**: ${code(b.validation.text)}`,
      '',
    );
    lines.push('### Validation (light)', '');
    for (const c of b.validation.light.checks) lines.push(`- [${c.state}] ${c.name}: ${cell(c.detail)}`);
    lines.push('', '### Validation (dark)', '');
    for (const c of b.validation.dark.checks) lines.push(`- [${c.state}] ${c.name}: ${cell(c.detail)}`);
    lines.push('');
    if (b.slotsReplaced.length) {
      lines.push(`### Logo slots replaced (${b.slotsReplaced.length})`, '', '| Path | Size | Format | Kind | Variant |', '|---|---|---|---|---|');
      for (const s of b.slotsReplaced) lines.push(`| ${code(s.path)} | ${s.size} | ${s.format} | ${s.kind} | ${s.variant} |`);
      lines.push('');
    }
    if (b.slotsSkipped.length) {
      lines.push(`### Logo slots skipped (${b.slotsSkipped.length})`, '', '| Path | Reason |', '|---|---|');
      for (const s of b.slotsSkipped) lines.push(`| ${code(s.path)} | ${cell(s.reason)} |`);
      lines.push('');
    }
    if (b.colourMappings.length) {
      lines.push(`### Colour mappings (${b.colourMappings.length})`, '', '| Old | New | Family | Count | Ambiguous |', '|---|---|---|---:|---|');
      for (const m of b.colourMappings.slice(0, 200)) {
        lines.push(`| ${code(m.oldHex)} | ${code(m.newHex)} | ${m.family} | ${m.count} | ${m.ambiguous ? 'yes' : ''} |`);
      }
      if (b.colourMappings.length > 200) lines.push(`| … ${b.colourMappings.length - 200} more in report.json | | | | |`);
      lines.push('');
    }
    if (b.ambiguousColours.length) {
      lines.push(`### Ambiguous colours (${b.ambiguousColours.length})`, '', '| File | Line | Old | New | Reason |', '|---|---:|---|---|---|');
      for (const a of b.ambiguousColours.slice(0, 100)) {
        lines.push(`| ${code(a.path)} | ${a.line} | ${code(a.oldHex)} | ${code(a.newHex)} | ${cell(a.reason)} |`);
      }
      lines.push('');
    }
    if (b.duplicateTokens.length) {
      lines.push('### Duplicate token definitions', '');
      for (const d of b.duplicateTokens) {
        lines.push(`- ${code(d.name)}: ${d.locations.map((l) => `${code(l.path)}:${l.line}`).join(', ')}`);
      }
      lines.push('');
    }
    if (b.imageAudit) {
      const a = b.imageAudit;
      const why = { logoShape: 'shape of an old logo', logoNotReplaced: 'old logo that was not replaced', oldColours: 'flat drawing in the old colours', oldName: 'old name in the file name' };
      lines.push(`### Pictures to check (${a.flagged.length} of ${a.checked})`, '');
      if (a.flagged.length) {
        lines.push('Replace one with `--logo-slot`, or accept it with `--keep-image` (both take the source path), and run again.', '');
        lines.push('| Picture | In the source | Level | Why | Copies |', '|---|---|---|---|---:|');
        for (const f of a.flagged.slice(0, 200)) {
          lines.push(`| ${code(f.target ?? f.path)} | ${code(f.path)} | ${f.level === 'likely' ? '**likely old brand**' : 'check by eye'} | ${why[f.reason]} | ${f.copies?.length ?? ''} |`);
        }
        lines.push('');
      }
      if (a.tooLarge || a.unreadable) lines.push(`Not checked: ${a.tooLarge} larger than 2 MB, ${a.unreadable} not readable.`, '');
    }
    if (b.kitFiles.length) {
      lines.push(`### Brand kit (${b.kitFiles.length} files)`, '');
      for (const f of b.kitFiles.slice(0, 40)) lines.push(`- ${code(f)}`);
      if (b.kitFiles.length > 40) lines.push(`- … ${b.kitFiles.length - 40} more`);
      lines.push('');
    }
  }

  if (r.skipped.length) {
    lines.push('## Skipped', '', '| Path | Reason |', '|---|---|');
    for (const s of r.skipped) lines.push(`| ${code(s.path)} | ${cell(s.reason)} |`);
    lines.push('');
  }

  if (r.verification) {
    const v = r.verification;
    const label = { passed: 'passed', failed: '**failed**', notRun: 'not run', cancelled: 'cancelled' };
    lines.push('## Builds', '');
    if (v.checks.length) {
      lines.push('| Project | Check | Result | Time | Tool | Note |', '|---|---|---|---:|---|---|');
      for (const c of v.checks) {
        const version = c.toolVersion ? `${c.command.split(' ')[0]} ${c.toolVersion}` : '';
        const note = [c.reason, c.note].filter(Boolean).join(' ');
        lines.push(`| ${code(c.project)} | ${code(c.command)} | ${label[c.status]} | ${(c.durationMs / 1000).toFixed(1)} s | ${cell(version)} | ${cell(note)} |`);
      }
      lines.push('');
    }
    for (const c of v.checks.filter((x) => x.status === 'failed')) {
      lines.push(`### ${c.project}: ${c.kind} failed`, '', `Full log: ${code(c.log ?? '')}`, '', '```text');
      lines.push(...(c.errors?.length ? c.errors : (c.tail ?? [])).map((l) => l.replace(/```/g, "'''")), '```', '');
    }
    if (v.changedFiles?.length) {
      lines.push(`Files changed by the builds (${v.changedFiles.length}):`, '');
      for (const f of v.changedFiles.slice(0, 50)) lines.push(`- ${code(f)}`);
      lines.push('');
    }
    for (const n of v.notes) lines.push(`- ${n}`);
    if (v.notes.length) lines.push('');
  }

  if (r.git) {
    lines.push('## Git', '', r.git.commit ? `New repository, initial commit ${code(r.git.commit)}.` : `Not committed: ${r.git.warning ?? 'skipped'}`, '');
  }

  if (r.warnings.length) {
    lines.push('## Warnings', '');
    for (const w of r.warnings) lines.push(`- ${w}`);
    lines.push('');
  }

  if (r.renamedPaths.length) {
    lines.push(`## Renamed paths (${r.renamedPaths.length})`, '');
    for (const p of r.renamedPaths.slice(0, 300)) lines.push(`- ${code(p.from)} → ${code(p.to)}`);
    if (r.renamedPaths.length > 300) lines.push(`- … ${r.renamedPaths.length - 300} more in report.json`);
    lines.push('');
  }
  return lines.join('\n');
}
