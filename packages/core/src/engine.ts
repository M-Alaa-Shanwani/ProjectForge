import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import type { BrandReportSection, PreparedBrand } from './brand/brandStage.js';
import { ConfigStage } from './config/configPlanner.js';
import { executePlan } from './execution/executor.js';
import { FileContent } from './files/fileContent.js';
import { PathFilter } from './files/pathFilter.js';
import { initializeRepository } from './git.js';
import { NameMap } from './naming/nameMap.js';
import { detectOldNames } from './naming/oldNameDetector.js';
import { planClone } from './planning/planner.js';
import type { ClonePlan, Leftover } from './planning/types.js';
import type { ProgressCallback } from './progress.js';
import { type RunReport, writeReport } from './reporting/report.js';
import { addVerification, readReport, verify, type VerifyOptions } from './verification/verify.js';
import { redactKeys, scanFolderKeys } from './verification/keyScanner.js';
import { LeftoverScanner } from './verification/leftoverScanner.js';

export const TOOL = 'ProjectForge 1.0.0';

export interface CloneOptions {
  source: string;
  /** Required unless dryRun. */
  target?: string;
  /** Detected from the source when omitted. */
  oldName?: string;
  newName: string;
  oldArabicName?: string;
  newArabicName?: string;
  aliases?: string[];
  exclude?: string[];
  include?: string[];
  wholeWord?: boolean;
  dryRun?: boolean;
  /** Default true. */
  git?: boolean;
  overwrite?: boolean;
  /** Default: <target>/.forge, or ./forge-report-<time> for dry runs. */
  reportDir?: string;
  /** Config and secrets stage (feature 002). Default on. */
  config?: boolean;
  keepSecrets?: boolean;
  keepCredentials?: boolean;
  keepPorts?: boolean;
  /** old port → new port */
  ports?: Array<[number, number]>;
  /** old domain → new domain */
  domains?: Array<[string, string]>;
  dbServer?: string;
  /** connection-string key → database name */
  dbNames?: Array<[string, string]>;
  /** Ports in use; defaults to the machine's listening ports. For tests. */
  busyPorts?: number[];
  /** Brand stage prepared asynchronously before clone (feature 003). */
  brand?: PreparedBrand;
  onProgress?: ProgressCallback;
}

export interface ScanOptions {
  source: string;
  oldName?: string;
  oldArabicName?: string;
  aliases?: string[];
  exclude?: string[];
  include?: string[];
  reportDir?: string;
  onProgress?: ProgressCallback;
}

export interface RunResult {
  report: RunReport;
  reportFiles?: { markdown: string; json: string };
}

export class ForgeError extends Error {}

function resolveOldName(source: string, oldName?: string): string {
  if (oldName?.trim()) return oldName.trim();
  const candidate = detectOldNames(source)[0];
  if (!candidate) throw new ForgeError('Could not detect the project name. Pass --old-name.');
  return candidate.name;
}

/** Preview of what the old name looks like across the source; nothing is written except the report. */
export function scan(options: ScanOptions): RunResult {
  const started = Date.now();
  const source = resolve(options.source);
  const oldName = resolveOldName(source, options.oldName);
  // Identity map (old → old): the planner counts every occurrence while the text and paths it
  // reports (connection strings, examples) stay exactly as they are in the source.
  const map = new NameMap({ oldName, newName: oldName, aliases: options.aliases ?? [], oldArabicName: options.oldArabicName, newArabicName: options.oldArabicName });
  const plan = planClone({ sourceRoot: source, map, filter: new PathFilter({ exclude: options.exclude, include: options.include }), onProgress: options.onProgress });

  // In a scan, "leftovers" are the occurrences themselves (already in the spelling counts);
  // "paths renamed" becomes the number of paths that contain the name.
  const report = buildReport('scan', started, source, undefined, map, plan, [], { newName: undefined });
  const scanner = new LeftoverScanner(map);
  report.totals.pathsRenamed =
    plan.directories.filter(([s]) => scanner.pathHasLeftover(basename(s))).length +
    plan.files.filter((f) => scanner.pathHasLeftover(basename(f.source))).length;
  report.renamedPaths = [];
  report.totals.leftovers = 0;
  report.leftovers = [];
  return { report, reportFiles: options.reportDir ? writeReport(report, options.reportDir) : undefined };
}

/**
 * Verifies a folder on its own. With the report of an earlier clone the old names are looked for again;
 * without one only the checks that need no history run.
 */
export async function verifyFolder(options: VerifyOptions & { reportDir?: string }): Promise<RunResult> {
  const started = Date.now();
  const root = resolve(options.root);
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new ForgeError(`No such folder: ${root}`);
  const earlier = readReport(join(root, '.forge'));
  const report = earlier ?? emptyReport(root, started);

  if (earlier?.names.newName) {
    options.onProgress?.('Scanning the result for leftovers…', { stage: 'verifying' });
    const { names } = earlier;
    const map = new NameMap({
      oldName: names.oldName,
      newName: names.newName!,
      aliases: names.aliases,
      oldArabicName: names.oldArabicName,
      newArabicName: names.newArabicName,
    });
    report.leftovers = withoutKeys(scanTree(root, new LeftoverScanner(map), undefined, new PathFilter()));
    report.totals.leftovers = report.leftovers.length;
  }
  report.keys = scanFolderKeys(root);
  const section = await verify({ ...options, root });
  if (!earlier) section.notes.push('This folder has no report of a clone: old names, old colours and old logos were not checked.');
  report.exitCode = report.skipped.length ? 2 : 0;
  return { report, reportFiles: addVerification(report, section, options.reportDir ?? join(root, '.forge')) };
}

/** The brand section of a report, with the new path of every flagged picture. */
function brandSection(brand: PreparedBrand, plan: ClonePlan): BrandReportSection {
  const audit = brand.report.imageAudit;
  if (!audit) return brand.report;
  const targets = new Map(plan.files.map((f) => [f.source, f.target]));
  return { ...brand.report, imageAudit: { ...audit, flagged: audit.flagged.map((f) => ({ ...f, target: targets.get(f.path) })) } };
}

const withoutKeys = (leftovers: Leftover[]): Leftover[] => leftovers.map((l) => ({ ...l, context: redactKeys(l.context) }));

function emptyReport(root: string, started: number): RunReport {
  return {
    tool: TOOL,
    mode: 'verify',
    startedAt: new Date(started).toISOString(),
    durationMs: 0,
    source: root,
    names: { oldName: basename(root), aliases: [] },
    totals: { filesKept: 0, excludedEntries: 0, rewritten: 0, copied: 0, binary: 0, links: 0, skipped: 0, replacements: 0, pathsRenamed: 0, leftovers: 0 },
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
  };
}

/** Plans and (unless dryRun) writes the clone, verifies it and reports. */
export function clone(options: CloneOptions): RunResult {
  const started = Date.now();
  const source = resolve(options.source);
  const target = options.target ? resolve(options.target) : undefined;
  if (!options.dryRun && !target) throw new ForgeError('A target folder is required (or use --dry-run).');
  if (target) {
    const rel = relative(
      process.platform === 'win32' ? source.toLowerCase() : source,
      process.platform === 'win32' ? target.toLowerCase() : target,
    );
    if (!rel.startsWith('..') && !isAbsolute(rel)) {
      throw new ForgeError('The target must not be the source or a folder inside it.');
    }
  }

  const oldName = resolveOldName(source, options.oldName);
  const map = new NameMap({
    oldName,
    newName: options.newName,
    aliases: options.aliases ?? [],
    oldArabicName: options.oldArabicName,
    newArabicName: options.newArabicName,
    wholeWord: options.wholeWord,
  });
  const filter = new PathFilter({ exclude: options.exclude, include: options.include });

  const brand = options.brand;
  let plan;
  let stage: ConfigStage | undefined;
  if (options.config ?? true) {
    stage = new ConfigStage({
      newName: map.newName,
      keepSecrets: options.keepSecrets,
      keepCredentials: options.keepCredentials,
      keepPorts: options.keepPorts,
      portOverrides: new Map(options.ports ?? []),
      domains: options.domains ?? [],
      dbServer: options.dbServer,
      dbNames: new Map(options.dbNames ?? []),
      busyPorts: options.busyPorts ? new Set(options.busyPorts) : undefined,
    });
    options.onProgress?.('Reading configuration…', { stage: 'config' });
    planClone({
      sourceRoot: source,
      map,
      filter,
      config: { stage, mode: 'observe' },
      onProgress: (m, info) => options.onProgress?.(m, info ?? { stage: 'planning' }),
    });
    stage.decide();
    plan = planClone({
      sourceRoot: source,
      map,
      filter,
      config: { stage, mode: 'transform' },
      brand,
      onProgress: (m, info) => options.onProgress?.(m, info ?? { stage: 'planning' }),
    });
  } else {
    plan = planClone({
      sourceRoot: source,
      map,
      filter,
      brand,
      onProgress: (m, info) => options.onProgress?.(m, info ?? { stage: 'planning' }),
    });
  }
  const configChanges = stage?.changes ?? [];

  if (options.dryRun) {
    const report = buildReport('dry-run', started, source, target, map, plan, []);
    report.configChanges = configChanges;
    if (brand) {
      report.brand = brandSection(brand, plan);
      report.warnings.push(...brand.report.warnings);
    }
    const dir = options.reportDir ?? join(process.cwd(), `forge-report-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    return { report, reportFiles: writeReport(report, dir) };
  }

  const writable = plan.files.filter((f) => f.action !== 'skip').length;
  options.onProgress?.('Writing files…', { stage: 'writing', current: 0, total: writable });
  const execution = executePlan(plan, map, target!, {
    overwrite: options.overwrite,
    onProgress: (m, info) => options.onProgress?.(m, info ?? { stage: 'writing', total: writable }),
  });

  // Verify what was actually written, not what was planned.
  options.onProgress?.('Scanning the result for leftovers…', { stage: 'verifying', current: 0, total: writable });
  const written = scanTree(target!, new LeftoverScanner(map), (current) => {
    const total = Math.max(current, writable);
    options.onProgress?.(`Verifying… ${current}/${total}`, { stage: 'verifying', current, total });
  });

  const report = buildReport('clone', started, source, target, map, plan, execution.failures);
  report.configChanges = configChanges;
  if (brand) {
    report.brand = brandSection(brand, plan);
    report.warnings.push(...brand.report.warnings);
  }
  report.leftovers = withoutKeys(written);
  report.totals.leftovers = written.length;
  report.warnings.push(...execution.warnings);

  if (options.git ?? true) {
    options.onProgress?.('Creating a fresh git repository…', { stage: 'git' });
    report.git = initializeRepository(target!, `Initial commit: ${map.newName} (from ${basename(source)} via ${TOOL})`);
    if (report.git.warning) report.warnings.push(report.git.warning);
  }

  report.durationMs = Date.now() - started;
  const reportFiles = writeReport(report, options.reportDir ?? join(target!, '.forge'));
  return { report, reportFiles };
}

function buildReport(
  mode: RunReport['mode'],
  started: number,
  source: string,
  target: string | undefined,
  map: NameMap,
  plan: ClonePlan,
  failures: Array<{ path: string; reason: string }>,
  overrides: { newName?: string | undefined } = { newName: map.newName },
): RunReport {
  const by = (a: string) => plan.files.filter((f) => f.action === a);
  const skipped = [
    ...plan.files.filter((f) => f.action === 'skip').map((f) => ({ path: f.source, reason: f.skipReason ?? 'skipped' })),
    ...failures,
  ];
  const renamed = [
    ...plan.directories.filter(([s, t]) => s !== t).map(([from, to]) => ({ from: from + '/', to: to + '/' })),
    ...plan.files.filter((f) => f.source !== f.target).map((f) => ({ from: f.source, to: f.target })),
  ];
  const rewritten = by('rewrite');

  const report: RunReport = {
    tool: TOOL,
    mode,
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    source,
    target,
    names: {
      oldName: map.oldName,
      newName: 'newName' in overrides ? overrides.newName : map.newName,
      oldArabicName: map.oldArabicName,
      newArabicName: mode === 'scan' ? undefined : map.newArabicName,
      aliases: [...map.aliases],
    },
    totals: {
      filesKept: plan.files.length - by('skip').length,
      excludedEntries: plan.excluded.length,
      rewritten: rewritten.length,
      copied: by('copy').length,
      binary: by('copyBinary').length,
      links: by('copyLink').length,
      skipped: skipped.length,
      replacements: rewritten.reduce((sum, f) => sum + f.replacements, 0),
      pathsRenamed: renamed.length,
      leftovers: plan.leftovers.length,
    },
    formCounts: plan.formCounts,
    rewrittenFiles: rewritten.map((f) => ({ path: f.source, target: f.target, replacements: f.replacements })),
    renamedPaths: renamed,
    binaryFilesWithOldName: by('copyBinary').filter((f) => f.binaryContainsOldName).map((f) => f.source),
    skipped,
    leftovers: withoutKeys(plan.leftovers),
    aliasSuggestions: plan.aliasSuggestions,
    connectionStrings: plan.connectionStrings,
    keys: plan.keys,
    configChanges: [],
    warnings: [...plan.warnings],
    exitCode: skipped.length > 0 ? 2 : 0,
  };
  return report;
}

/** Leftover scan of a written folder (skips .git and the report folder). */
export function scanTree(
  root: string,
  scanner: LeftoverScanner,
  onProgress?: (current: number) => void,
  filter?: PathFilter,
): Leftover[] {
  const found: Leftover[] = [];
  let seen = 0;
  const walk = (rel: string): void => {
    for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
      if (!rel && (entry.name === '.git' || entry.name === '.forge')) continue;
      const path = rel ? join(rel, entry.name) : entry.name;
      if (filter?.isExcluded(path, entry.isDirectory())) continue;
      if (scanner.pathHasLeftover(entry.name)) found.push({ path, line: 0, match: entry.name, context: entry.isDirectory() ? 'folder name' : 'file name' });
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) {
        seen++;
        if (onProgress && seen % 500 === 0) onProgress(seen);
        const content = FileContent.fromBytes(readFileSync(join(root, path)));
        if (!content.isBinary) found.push(...scanner.scan(path, content.text, content.isLatin1View));
      }
    }
  };
  walk('');
  onProgress?.(seen);
  return found;
}
