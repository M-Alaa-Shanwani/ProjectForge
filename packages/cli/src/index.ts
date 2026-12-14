#!/usr/bin/env node
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { Command, InvalidArgumentError, Option } from 'commander';
import {
  addVerification,
  KEY_LABELS,
  clone,
  ForgeError,
  mergeSettings,
  parsePairs,
  parsePort,
  parseRoleColorMap,
  prepareBrand,
  scan,
  settingsToCloneOptions,
  TargetNotEmptyError,
  TOOL,
  verify,
  verifyFolder,
  validateSettings,
  wantsBrand,
  writeHtmlReport,
  type CloneSettings,
  type RunReport,
} from '@forge/core';

const collect = (value: string, previous: string[] = []): string[] => [...previous, value];

const program = new Command()
  .name('forge')
  .description('Turn a finished project into the starting point of a new one.')
  .version(TOOL);

program
  .command('scan')
  .description('Show how the old name appears across a project (nothing is changed).')
  .argument('<source>', 'project folder')
  .option('--old-name <name>', 'current English name (detected from the solution/package files when omitted)')
  .option('--old-name-ar <name>', 'current Arabic name')
  .option('--alias <name>', 'another spelling of the old name (repeatable)', collect, [])
  .option('--exclude <glob>', 'extra path to leave out (repeatable)', collect, [])
  .option('--include <glob>', 'path to keep even if excluded (repeatable)', collect, [])
  .option('--report-dir <dir>', 'also write report.md / report.json here')
  .action((source: string, o) => {
    const { report, reportFiles } = scan({
      source,
      oldName: o.oldName,
      oldArabicName: o.oldNameAr,
      aliases: o.alias,
      exclude: o.exclude,
      include: o.include,
      reportDir: o.reportDir,
      onProgress: progress,
    });
    printSummary(report);
    if (reportFiles) console.log(`\nReport: ${reportFiles.markdown}`);
  });

program
  .command('brand')
  .description('Build a brand kit (palette + logo variants) without cloning a project.')
  .requiredOption('--logo <file>', 'new logo (SVG preferred, or PNG/JPG)')
  .option('--mark <file>', 'square mark; defaults to the wordmark')
  .option('--brand-color <role=#hex>', 'override a role colour, e.g. primary=#0B7A4B (repeatable)', collect, [])
  .option('--out <dir>', 'output folder for the brand kit', 'brand')
  .option('--name <name>', 'brand name used in kit files', 'Brand')
  .action(async (o) => {
    const { map, errors } = parseRoleColorMap(o.brandColor);
    for (const e of errors) fail(formatIssue(e.code, e.params));
    const brand = await prepareBrand({
      sourceRoot: process.cwd(),
      logo: o.logo,
      mark: o.mark,
      brandColors: map,
      writeKit: true,
      brandKitDir: '.',
      newName: o.name,
      replaceColors: false,
      scanSource: false,
      onProgress: progress,
    });
    if (!brand) fail('Could not prepare a brand kit. Pass --logo.');
    const outRoot = resolve(o.out);
    mkdirSync(outRoot, { recursive: true });
    for (const file of brand.kitFiles) {
      const dest = resolve(outRoot, file.path);
      const rel = relative(outRoot, dest);
      if (rel.startsWith('..') || isAbsolute(rel)) fail(`Unsafe kit output path: ${file.path}`);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, file.content);
    }
    if (process.stdout.isTTY) process.stdout.write('\r\x1b[2K');
    console.log(`Brand kit: ${o.out}`);
    console.log(`  Primary ${brand.report.palette.primary} · Accent ${brand.report.palette.accent}`);
    console.log(`  Chart ${brand.report.validation.chart.join(', ')} · Text ${brand.report.validation.text}`);
    console.log(`  ${brand.kitFiles.length} files written.`);
    for (const w of brand.report.warnings) console.log(`! ${w}`);
  });

program
  .command('clone')
  .description('Copy a project under a new name, verify it and start a fresh git history.')
  .argument('<source>', 'project folder to copy from (never modified)')
  .argument('[target]', 'new, empty folder (not needed with --dry-run)')
  .option('--new-name <name>', 'new English name, e.g. Nova')
  .option('--old-name <name>', 'current English name (detected when omitted)')
  .option('--old-name-ar <name>', 'current Arabic name')
  .option('--new-name-ar <name>', 'new Arabic name')
  .option('--alias <name>', 'another spelling of the old name, e.g. a typo (repeatable)', collect, [])
  .option('--exclude <glob>', 'extra path to leave out, e.g. "**/uploads/**" (repeatable)', collect, [])
  .option('--include <glob>', 'path to keep even if excluded (repeatable)', collect, [])
  .option('--whole-word', 'only replace the name as a whole word (for short names like "App")')
  .option('--dry-run', 'show what would change without writing anything')
  .option('--no-git', 'do not create a git repository')
  .option('--overwrite', 'allow a target folder that is not empty')
  .option('--report-dir <dir>', 'where to write report.md / report.json')
  .option('--db-server <server>', 'server for connection strings that point at a remote server (default localhost)')
  .option('--db-name <key=name>', 'database name for a connection string, e.g. Default=NovaMain (repeatable)', collect, [])
  .option('--domain <old=new>', 'map a domain, e.g. old-example.com=new-example.com (repeatable)', collect, [])
  .option('--port <old=new>', 'use this port instead of a generated one, e.g. 44372=44380 (repeatable)', collect, [])
  .option('--keep-ports', 'keep the old local ports')
  .option('--keep-secrets', 'keep the old secrets (not recommended)')
  .option('--keep-credentials', "keep the old client's credentials (not recommended)")
  .option('--no-config', 'skip the config and secrets stage entirely')
  .option('--logo <file>', 'new logo (SVG preferred)')
  .option('--mark <file>', 'square mark for favicons and icons')
  .option('--brand-color <role=#hex>', 'override a new brand role colour (repeatable)', collect, [])
  .option('--old-color <role=#hex>', 'state an old brand role colour (repeatable)', collect, [])
  .option('--logo-slot <glob>', 'force-replace an image as a logo slot (repeatable)', collect, [])
  .option('--keep-image <glob>', 'never replace this image (repeatable)', collect, [])
  .option('--keep-colors', 'do not map old brand colours')
  .option('--no-brand-kit', 'do not write the brand/ kit folder')
  .option('--brand-kit-dir <dir>', 'kit folder name inside the target', 'brand')
  .option('--verify', "build the new project afterwards (runs the project's own scripts and downloads packages)")
  .option('--verify-timeout <seconds>', 'time limit of each build command', parseSeconds)
  .addOption(new Option('--settings <file>', 'JSON file with the same options (command-line values win)'))
  .action(async (source: string, target: string | undefined, o) => {
    const fromFile: Partial<CloneSettings> = o.settings ? JSON.parse(readFileSync(o.settings, 'utf8')) : {};

    const brandColors = o.brandColor.length ? parseRoleColorMap(o.brandColor) : { map: fromFile.brandColors, errors: [] };
    const oldColors = o.oldColor.length ? parseRoleColorMap(o.oldColor) : { map: fromFile.oldColors, errors: [] };
    for (const e of [...brandColors.errors, ...oldColors.errors]) fail(formatIssue(e.code, e.params));

    const ports: Array<[number, number]> | undefined = o.port.length
      ? o.port.map((v: string) => {
          const p = v.split('=');
          if (p.length !== 2) fail(`--port expects old=new, got "${v}".`);
          const a = parsePort(p[0]!);
          const b = parsePort(p[1]!);
          if (a === undefined || b === undefined) fail(`"${v}" is not a valid port pair.`);
          return [a, b] as [number, number];
        })
      : fromFile.ports;

    const settings = mergeSettings(fromFile, {
      source: source ?? fromFile.source,
      target: target ?? fromFile.target,
      newName: o.newName ?? fromFile.newName,
      oldName: o.oldName ?? fromFile.oldName,
      oldArabicName: o.oldNameAr ?? fromFile.oldArabicName,
      newArabicName: o.newNameAr ?? fromFile.newArabicName,
      aliases: o.alias.length ? o.alias : fromFile.aliases,
      exclude: o.exclude.length ? o.exclude : fromFile.exclude,
      include: o.include.length ? o.include : fromFile.include,
      wholeWord: o.wholeWord ?? fromFile.wholeWord,
      dryRun: o.dryRun ?? fromFile.dryRun,
      git: o.git === false ? false : (fromFile.git ?? true),
      overwrite: o.overwrite ?? fromFile.overwrite,
      reportDir: o.reportDir ?? fromFile.reportDir,
      config: o.config === false ? false : (fromFile.config ?? true),
      dbServer: o.dbServer ?? fromFile.dbServer,
      dbNames: o.dbName.length ? parsePairs(o.dbName) : fromFile.dbNames,
      domains: o.domain.length ? parsePairs(o.domain) : fromFile.domains,
      ports,
      keepPorts: o.keepPorts ?? fromFile.keepPorts,
      keepSecrets: o.keepSecrets ?? fromFile.keepSecrets,
      keepCredentials: o.keepCredentials ?? fromFile.keepCredentials,
      logo: o.logo ?? fromFile.logo,
      mark: o.mark ?? fromFile.mark,
      brandColors: brandColors.map,
      oldColors: oldColors.map,
      logoSlots: o.logoSlot.length ? o.logoSlot : fromFile.logoSlots,
      keepImages: o.keepImage.length ? o.keepImage : fromFile.keepImages,
      keepColors: o.keepColors ?? fromFile.keepColors,
      writeBrandKit: o.brandKit === false ? false : (fromFile.writeBrandKit ?? true),
      verify: o.verify ?? fromFile.verify,
      verifyTimeout: o.verifyTimeout ?? fromFile.verifyTimeout,
      brandKitDir: o.brandKitDir ?? fromFile.brandKitDir ?? 'brand',
    });

    for (const issue of validateSettings(settings)) {
      fail(formatIssue(issue.code, issue.params));
    }

    let brand;
    if (wantsBrand(settings)) {
      brand = await prepareBrand({
        sourceRoot: settings.source,
        logo: settings.logo,
        mark: settings.mark,
        brandColors: settings.brandColors,
        oldColors: settings.oldColors,
        logoSlots: settings.logoSlots,
        keepImages: settings.keepImages,
        replaceColors: settings.keepColors ? false : true,
        writeKit: settings.writeBrandKit !== false,
        brandKitDir: settings.brandKitDir ?? 'brand',
        oldName: settings.oldName,
        aliases: settings.aliases,
        newName: settings.newName,
        exclude: settings.exclude,
        include: settings.include,
        onProgress: progress,
      });
    }

    const options = settingsToCloneOptions(settings, { brand, onProgress: progress });
    const result = clone(options);
    const { report } = result;
    let { reportFiles } = result;
    if (settings.verify && !settings.dryRun && reportFiles) {
      const section = await verify({ root: settings.target!, timeoutMs: milliseconds(settings.verifyTimeout), signal: stopSignal(), onProgress: progress });
      reportFiles = addVerification(report, section, dirname(reportFiles.json));
    }
    printSummary(report);
    if (reportFiles) console.log(`\nReport: ${await writeHtmlReport(report, dirname(reportFiles.json))}`);
    process.exitCode = report.exitCode;
  });

program
  .command('verify')
  .description("Build a project and report what passed (runs the project's own scripts).")
  .argument('<folder>', 'project folder, usually the target of a clone')
  .option('--verify-timeout <seconds>', 'time limit of each build command', parseSeconds)
  .option('--report-dir <dir>', 'where to write the report (default <folder>/.forge)')
  .action(async (folder: string, o) => {
    const { report, reportFiles } = await verifyFolder({
      root: folder,
      timeoutMs: milliseconds(o.verifyTimeout),
      reportDir: o.reportDir,
      signal: stopSignal(),
      onProgress: progress,
    });
    if (process.stdout.isTTY) process.stdout.write('\r\x1b[2K');
    printKeys(report);
    printChecks(report);
    if (report.mode !== 'verify') {
      console.log(report.totals.leftovers ? `\n✗ ${report.totals.leftovers} leftover(s) of the old name` : '\n✓ No trace of the old names left in text or paths.');
    }
    if (reportFiles) console.log(`\nReport: ${await writeHtmlReport(report, dirname(reportFiles.json))}`);
    process.exitCode = report.exitCode;
  });

function parseSeconds(value: string): number {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 86_400) throw new InvalidArgumentError('Pass a number of seconds.');
  return seconds;
}

function milliseconds(seconds: number | undefined): number | undefined {
  return seconds === undefined ? undefined : seconds * 1000;
}

/** Ctrl+C stops the build and everything it started, and the report still gets written. */
function stopSignal(): AbortSignal {
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  process.once('SIGTERM', () => controller.abort());
  return controller.signal;
}

function printKeys(r: RunReport): void {
  if (!r.keys?.length) return;
  console.log(`\n⚠ ${r.keys.length} key(s) written in files; they may belong to the old client:`);
  for (const k of r.keys.slice(0, 10)) console.log(`  ${k.path}:${k.line}  ${KEY_LABELS[k.kind]}  ${k.masked}`);
}

function printChecks(r: RunReport): void {
  const v = r.verification;
  if (!v) return;
  console.log('\nBuilds:');
  const sign = { passed: '✓', failed: '✗', notRun: '–', cancelled: '–' };
  const word = { passed: 'passed', failed: 'failed', notRun: 'not run', cancelled: 'cancelled' };
  for (const c of v.checks) {
    const command = c.command.split(' ').slice(0, 3).join(' ');
    console.log(`  ${sign[c.status]} ${c.project.padEnd(24)} ${command.padEnd(30)} ${word[c.status].padEnd(10)} ${(c.durationMs / 1000).toFixed(1)} s${c.reason ? `  ${c.reason}` : ''}`);
    for (const e of c.errors?.slice(0, 5) ?? []) console.log(`      ${e.slice(0, 200)}`);
  }
  if (v.changedFiles?.length) console.log(`  ! The builds changed ${v.changedFiles.length} file(s), e.g. ${v.changedFiles.slice(0, 3).join(', ')}`);
  for (const n of v.notes) console.log(`  ! ${n}`);
}

function formatIssue(code: string, params?: Record<string, string | number>): string {
  switch (code) {
    case 'source_required':
      return 'Pass a source folder.';
    case 'target_required':
      return 'A target folder is required (or use --dry-run).';
    case 'new_name_required':
      return 'Pass --new-name (the new English name).';
    case 'new_name_not_identifier':
      return `"${params?.value}" cannot be used in code. Use letters and digits only, starting with a letter (e.g. NovaStore).`;
    case 'arabic_pair_required':
      return 'Pass both --old-name-ar and --new-name-ar, or neither.';
    case 'target_inside_source':
      return 'The target must not be the source or a folder inside it.';
    case 'source_inside_target':
      return 'The source must not be inside the target folder.';
    case 'invalid_color':
      return `"${params?.value}" is not a colour like #1A2B3C.`;
    case 'invalid_port':
      return `"${params?.value}" is not a port number.`;
    case 'invalid_role_color':
      return `--brand-color / --old-color expects role=#hex, got "${params?.value}".`;
    case 'unknown_color_role':
      return `Unknown colour role "${params?.role}". Use primary, accent or neutral.`;
    case 'invalid_brand_kit_dir':
      return `--brand-kit-dir must be a relative folder inside the target, got "${params?.value}".`;
    default:
      return code;
  }
}

function progress(message: string): void {
  if (process.stdout.isTTY) process.stdout.write(`\r\x1b[2K${message}`);
}

function printSummary(r: RunReport): void {
  if (process.stdout.isTTY) process.stdout.write('\r\x1b[2K');
  const t = r.totals;
  const title = { scan: 'Scan', 'dry-run': 'Dry run (nothing written)', clone: 'Clone', verify: 'Verification' }[r.mode];
  console.log(`${title}: ${r.names.oldName}${r.names.newName ? ` → ${r.names.newName}` : ''}${r.names.newArabicName ? `  |  ${r.names.oldArabicName} → ${r.names.newArabicName}` : ''}`);
  if (r.target) console.log(`Target: ${r.target}`);
  console.log('');

  const rows: Array<[string, string | number]> = [
    ['Files kept', t.filesKept],
    ['Excluded folders/files', t.excludedEntries],
    [r.mode === 'scan' ? 'Files containing the name' : 'Files rewritten', t.rewritten],
    ['Replacements', t.replacements],
    [r.mode === 'scan' ? 'Paths containing the name' : 'Paths renamed', t.pathsRenamed],
    ['Binary files with the old name', r.binaryFilesWithOldName.length],
    ['Skipped', t.skipped],
  ];
  if (r.mode !== 'scan') rows.push(['Leftovers', t.leftovers]);
  for (const [label, value] of rows) console.log(`  ${label.padEnd(32)} ${String(value).padStart(8)}`);

  const forms = Object.entries(r.formCounts);
  if (forms.length) {
    console.log('\nSpellings found:');
    for (const [form, count] of forms.slice(0, 12)) console.log(`  ${form.padEnd(32)} ${String(count).padStart(8)}`);
  }
  if (r.aliasSuggestions.length) {
    console.log('\nPossible aliases (add with --alias if they are the same name):');
    for (const a of r.aliasSuggestions.slice(0, 8)) console.log(`  ${a.word.padEnd(32)} ${String(a.occurrences).padStart(8)}   e.g. ${a.exampleFile}`);
  }
  const config = r.configChanges ?? [];
  if (config.length) {
    const count = (kind: string) => config.filter((c) => c.kind === kind).length;
    console.log('\nConfiguration:');
    console.log(`  ${'Secrets regenerated'.padEnd(32)} ${String(count('secret')).padStart(8)}`);
    console.log(`  ${'Credentials cleared'.padEnd(32)} ${String(config.filter((c) => c.kind === 'credential' && c.after === '(empty)').length).padStart(8)}`);
    console.log(`  ${'Connection strings rewritten'.padEnd(32)} ${String(count('connectionString')).padStart(8)}`);
    console.log(`  ${'Certificates replaced'.padEnd(32)} ${String(config.filter((c) => c.kind === 'certificate' && c.after !== 'kept').length).padStart(8)}`);
    const ports = config.filter((c) => c.kind === 'port');
    if (ports.length) console.log(`  Ports: ${ports.map((p) => `${p.before}→${p.after}`).join(', ')}`);
    const domains = config.filter((c) => c.kind === 'domain');
    if (domains.length) console.log(`  Domains: ${domains.map((d) => `${d.before}→${d.after}`).join(', ')}`);
    const needs = config.filter((c) => c.kind === 'credential' && c.after === '(empty)');
    if (needs.length) {
      console.log(`\n⚠ ${needs.length} credential(s) of the old client were cleared and need new values:`);
      for (const n of needs.slice(0, 8)) console.log(`  ${n.path} → ${n.location}`);
    }
  }
  if (r.brand) {
    const b = r.brand;
    console.log('\nBrand:');
    console.log(`  ${'Primary / accent'.padEnd(32)} ${b.palette.primary} / ${b.palette.accent}`);
    console.log(`  ${'Logo slots replaced'.padEnd(32)} ${String(b.slotsReplaced.length).padStart(8)}`);
    console.log(`  ${'Logo slots skipped'.padEnd(32)} ${String(b.slotsSkipped.length).padStart(8)}`);
    console.log(`  ${'Colour mappings'.padEnd(32)} ${String(b.colourMappings.length).padStart(8)}`);
    console.log(`  ${'Ambiguous colours'.padEnd(32)} ${String(b.ambiguousColours.length).padStart(8)}`);
    if (b.imageAudit) {
      const likely = b.imageAudit.flagged.filter((f) => f.level === 'likely').length;
      console.log(`  ${'Pictures likely old brand'.padEnd(32)} ${String(likely).padStart(8)}`);
      console.log(`  ${'Pictures to check by eye'.padEnd(32)} ${String(b.imageAudit.flagged.length - likely).padStart(8)}`);
    }
    console.log(`  Chart pair: ${b.validation.chart.join(', ')}`);
  }
  if (r.connectionStrings.length) {
    const verb = config.length ? 'in the new project' : 'carried over — point them at the new databases';
    console.log(`\n${config.length ? '' : '⚠ '}${r.connectionStrings.length} connection string(s) ${verb}:`);
    for (const c of r.connectionStrings.slice(0, 6)) console.log(`  ${c.path}:${c.line}  ${c.masked}`);
  }
  if (r.mode !== 'scan' && t.leftovers > 0) {
    console.log(`\n✗ ${t.leftovers} leftover(s) of the old name:`);
    for (const l of r.leftovers.slice(0, 10)) console.log(`  ${l.path}${l.line ? `:${l.line}` : ''}  ${l.match}  ${l.context}`);
  } else if (r.mode !== 'scan') {
    console.log('\n✓ No trace of the old names left in text or paths.');
    if (r.aliasSuggestions.length) console.log('! Look-alike spellings stayed (see "Possible aliases"); add the real ones with --alias and run again.');
  }
  if (r.git?.commit) console.log(`✓ New git repository, initial commit ${r.git.commit}`);
  printKeys(r);
  printChecks(r);
  for (const w of r.warnings.slice(0, 10)) console.log(`! ${w}`);
  console.log(`\nDone in ${(r.durationMs / 1000).toFixed(1)} s.`);
}

function fail(message: string): never {
  console.error(`forge: ${message}`);
  process.exit(1);
}

try {
  await program.parseAsync();
} catch (error) {
  if (error instanceof ForgeError || error instanceof TargetNotEmptyError) fail(error.message);
  throw error;
}
