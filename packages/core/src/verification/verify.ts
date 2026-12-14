/** Builds every project of a folder, one at a time, and says what happened. Off unless asked for. */
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, rmSync, statfsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { detectProjects, PROFILES, type CheckCommand, type ProfileId, type StackProject } from '../profiles/index.js';
import type { ProgressCallback } from '../progress.js';
import { writeReport, type RunReport } from '../reporting/report.js';
import { redactKeys } from './keyScanner.js';
import { runTool, type RunOutcome } from './runner.js';

export type CheckStatus = 'passed' | 'failed' | 'notRun' | 'cancelled';

export interface CheckResult {
  id: string;
  profile: ProfileId;
  /** Folder relative to the target, '.' for the root. */
  project: string;
  kind: CheckCommand['kind'];
  command: string;
  status: CheckStatus;
  /** Why it did not run, or what stopped it. */
  reason?: string;
  note?: string;
  durationMs: number;
  toolVersion?: string;
  /** Full output, relative to the target. */
  log?: string;
  /** Lines of the output that name an error. */
  errors?: string[];
  tail?: string[];
}

export interface VerificationSection {
  startedAt: string;
  durationMs: number;
  checks: CheckResult[];
  /** Files git sees as changed after the builds; undefined when git cannot tell. */
  changedFiles?: string[];
  notes: string[];
}

export interface VerifyOptions {
  root: string;
  /** Per command. Default 15 minutes. */
  timeoutMs?: number;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
  onProgress?: ProgressCallback;
  /** For tests: free bytes at the root. */
  freeBytes?: number;
}

export const DEFAULT_TIMEOUT_MS = 15 * 60_000;
const NEEDED_BYTES = 2 * 1024 ** 3;
const TAIL_LINES = 40;
const ERROR_LINE = /\berror(?:\s+[A-Z]{2,}-?\d+|\s*:|!)|^\s*(?:✘|×|npm (?:ERR!|error))|\bERESOLVE\b|\bFATAL\b/i;
const NOT_ERROR = /\b0 errors?\b/i;
const BUILD_ENV = {
  // Build servers would outlive the build.
  MSBUILDDISABLENODEREUSE: '1',
  DOTNET_CLI_USE_MSBUILD_SERVER: '0',
  DOTNET_CLI_TELEMETRY_OPTOUT: '1',
  DOTNET_NOLOGO: '1',
  NG_CLI_ANALYTICS: 'false',
};

/** Changed files as git sees them; undefined when the folder is not a repository of its own. */
function gitChanges(root: string): Set<string> | undefined {
  const git = (...args: string[]) =>
    spawnSync('git', ['-c', 'core.quotepath=off', ...args], { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  const top = git('rev-parse', '--show-toplevel');
  // Inside another repository git would answer for that one.
  if (top.status !== 0 || realpathSync.native(top.stdout.trim()).toLowerCase() !== realpathSync.native(root).toLowerCase()) return undefined;
  const status = git('status', '--porcelain', '-z', '--no-renames');
  if (status.status !== 0) return undefined;
  return new Set(
    status.stdout
      .split('\0')
      .filter(Boolean)
      .map((l) => l.slice(3))
      .filter((p) => !p.startsWith('.forge/')),
  );
}

function errorLines(output: string): string[] {
  const found = new Set<string>();
  for (const raw of output.split('\n')) {
    const line = raw.trim();
    if (line && ERROR_LINE.test(line) && !NOT_ERROR.test(line)) found.add(redactKeys(line.slice(0, 400)));
    if (found.size >= 20) break;
  }
  return [...found];
}

const tailLines = (output: string): string[] =>
  output
    .split('\n')
    .map((l) => l.trimEnd())
    .filter(Boolean)
    .slice(-TAIL_LINES)
    .map((l) => redactKeys(l.slice(0, 400)));

export async function verify(options: VerifyOptions): Promise<VerificationSection> {
  const root = resolve(options.root);
  const started = Date.now();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const section: VerificationSection = { startedAt: new Date(started).toISOString(), durationMs: 0, checks: [], notes: [] };
  const env = { ...BUILD_ENV, ...options.env };
  const logs = join(root, '.forge', 'logs');

  const projects = detectProjects(root);
  if (!projects.length) section.notes.push('No known stack was found, so nothing was built.');
  const free = options.freeBytes ?? ((disk) => disk.bavail * disk.bsize)(statfsSync(root));
  const noSpace = free < NEEDED_BYTES ? `Only ${(free / 1024 ** 3).toFixed(1)} GB free on the target's disk; a build needs 2 GB.` : undefined;

  const before = gitChanges(root);
  if (!before) section.notes.push('The target has no git repository of its own, so files changed by the builds are not listed.');

  const steps = projects.flatMap((project) => PROFILES[project.profile].checks(project).map((command) => ({ project, command })));
  rmSync(logs, { recursive: true, force: true });

  const versions = new Map<string, string | undefined>();
  const toolVersion = async (tool: string, cwd: string): Promise<string | undefined> => {
    if (!versions.has(tool)) {
      const out = await runTool(tool, ['--version'], { cwd, logFile: join(logs, 'versions.log'), timeoutMs: 30_000, signal: options.signal, env });
      versions.set(tool, out.result === 'ok' ? out.output.trim().split('\n')[0] : undefined);
    }
    return versions.get(tool);
  };

  const installedWith = new Map<StackProject, string>();
  let index = 0;
  const blocked = new Map<StackProject, string>();
  for (const { project, command } of steps) {
    const id = `${++index}-${project.profile}-${command.kind}`;
    const check: CheckResult = {
      id,
      profile: project.profile,
      project: project.skip ? project.file : project.dir || '.',
      kind: command.kind,
      command: `${command.tool} ${command.args.join(' ')}`,
      status: 'notRun',
      durationMs: 0,
    };
    section.checks.push(check);
    if (options.signal?.aborted) {
      check.status = 'cancelled';
      continue;
    }
    const reason = project.skip ?? noSpace ?? blocked.get(project);
    if (reason) {
      check.reason = reason;
      continue;
    }

    options.onProgress?.(`Checking… ${index}/${steps.length}`, { stage: 'checking', current: index - 1, total: steps.length });
    const cwd = join(root, project.dir);
    const log = `.forge/logs/${id}.log`;
    const run = (name: string, args: string[]): Promise<RunOutcome> =>
      runTool(name, args, { cwd, logFile: join(root, log), timeoutMs, signal: options.signal, env });

    let tool = command.kind === 'build' ? (installedWith.get(project) ?? command.tool) : command.tool;
    if (tool !== command.tool) check.command = `${tool} ${command.args.join(' ')}`;
    let outcome = await run(tool, command.args);
    check.durationMs = outcome.durationMs;
    for (const fallback of command.fallbacks ?? []) {
      if (outcome.result !== 'failed') break;
      const next = await run(fallback.tool, fallback.args);
      check.durationMs += next.durationMs;
      // The first failure says what is wrong; a later one only counts when it changes the result.
      if (next.result === 'failed' || next.result === 'missing') continue;
      outcome = next;
      if (next.result === 'ok') {
        tool = fallback.tool;
        check.note = fallback.note;
        check.command = `${tool} ${fallback.args.join(' ')}`;
      }
    }
    if (command.kind === 'install') installedWith.set(project, tool);

    if (options.signal?.aborted && outcome.result !== 'ok') outcome.result = 'cancelled';
    switch (outcome.result) {
      case 'missing':
        check.reason = `${command.tool} is not installed or not on PATH.`;
        break;
      case 'ok':
        check.status = 'passed';
        break;
      case 'cancelled':
        check.status = 'cancelled';
        break;
      case 'timeout':
        check.status = 'failed';
        check.reason = `Stopped after the time limit (${Math.round(timeoutMs / 1000)} s).`;
        break;
      case 'failed':
        check.status = 'failed';
        check.errors = errorLines(outcome.output);
        break;
    }
    if (outcome.result !== 'missing') {
      check.log = log;
      check.tail = tailLines(outcome.output);
      check.toolVersion = await toolVersion(tool, cwd);
    }
    if (check.status !== 'passed' && command.kind === 'install') blocked.set(project, 'Its packages could not be installed.');
  }

  if (before) {
    const after = gitChanges(root);
    section.changedFiles = after ? [...after].filter((p) => !before.has(p)).sort() : undefined;
  }
  section.durationMs = Date.now() - started;
  return section;
}

/** Adds a verification to a run's report and writes it again. */
export function addVerification(report: RunReport, section: VerificationSection, directory: string): ReturnType<typeof writeReport> {
  report.verification = section;
  if (section.checks.some((c) => c.status === 'failed' || c.status === 'cancelled')) report.exitCode = 2;
  return writeReport(report, directory);
}

/** Report left in a target by an earlier clone. */
export function readReport(directory: string): RunReport | undefined {
  try {
    return JSON.parse(readFileSync(join(directory, 'report.json'), 'utf8')) as RunReport;
  } catch {
    return undefined;
  }
}
