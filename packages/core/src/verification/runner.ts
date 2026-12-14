import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, statSync, writeSync } from 'node:fs';
import { delimiter, dirname, extname, isAbsolute, join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';

export interface RunOptions {
  cwd: string;
  logFile: string;
  timeoutMs: number;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
}

export interface RunOutcome {
  result: 'ok' | 'failed' | 'timeout' | 'cancelled' | 'missing';
  exitCode?: number | null;
  durationMs: number;
  /** Last part of the output, without colour codes. */
  output: string;
}

const KEPT_OUTPUT = 256 * 1024;

/** Full path of a tool on PATH, never in the working folder. */
export function findTool(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const path = env.PATH ?? env.Path ?? '';
  const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : [''];
  for (const dir of path.split(delimiter)) {
    const clean = dir.replace(/^"|"$/g, '');
    if (!clean || !isAbsolute(clean)) continue;
    for (const ext of extensions) {
      const file = join(clean, name + ext);
      if (existsSync(file) && statSync(file).isFile()) return file;
    }
  }
  return undefined;
}

/** Program and arguments for spawn: npm and yarn are .cmd files on Windows and need cmd.exe. */
function commandLine(tool: string, args: readonly string[]): { file: string; args: string[]; verbatim: boolean } {
  const ext = extname(tool).toLowerCase();
  if (process.platform !== 'win32' || (ext !== '.cmd' && ext !== '.bat')) return { file: tool, args: [...args], verbatim: false };
  // Only fixed words reach cmd.exe; anything it could interpret is refused.
  const unsafe = args.find((a) => !/^[\w.:/=@-]+$/.test(a));
  if (unsafe !== undefined) throw new Error(`Argument not allowed for ${tool}: ${unsafe}`);
  return { file: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `""${tool}" ${args.join(' ')}"`], verbatim: true };
}

/** Stops a process and everything it started. */
export function killTree(child: Pick<ChildProcess, 'pid'>): void {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    /* already gone */
  }
}

const COLOUR_CODES = /\u001b\[[0-9;?]*[A-Za-z]/g;

/** Runs a tool with its output in a log file, a time limit and tree stop. */
export function runTool(tool: string, args: readonly string[], options: RunOptions): Promise<RunOutcome> {
  const started = Date.now();
  const env = { ...process.env };
  for (const [key, value] of Object.entries(options.env ?? {})) {
    // Windows spells it Path or PATH; two spellings in one environment would fight.
    for (const own of Object.keys(env)) if (own.toLowerCase() === key.toLowerCase()) delete env[own];
    env[key] = value;
  }
  const done = (result: RunOutcome['result'], output: string, exitCode?: number | null): RunOutcome => ({
    result,
    exitCode,
    durationMs: Date.now() - started,
    output: output.replace(COLOUR_CODES, '').replace(/\r\n?/g, '\n'),
  });
  if (options.signal?.aborted) return Promise.resolve(done('cancelled', ''));
  const path = isAbsolute(tool) ? tool : findTool(tool, env);
  if (!path) return Promise.resolve(done('missing', ''));
  const line = commandLine(path, args);

  mkdirSync(dirname(options.logFile), { recursive: true });
  const log = openSync(options.logFile, 'a');
  writeSync(log, `> ${tool} ${args.join(' ')}\n`);

  return new Promise((resolve) => {
    let output = '';
    let stopped: 'timeout' | 'cancelled' | undefined;
    let settled = false;
    const child = spawn(line.file, line.args, {
      cwd: options.cwd,
      env: { ...env, NoDefaultCurrentDirectoryInExePath: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      windowsVerbatimArguments: line.verbatim,
      detached: process.platform !== 'win32',
    });
    const finish = (outcome: RunOutcome): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      closeSync(log);
      resolve(outcome);
    };
    const stop = (why: 'timeout' | 'cancelled'): void => {
      if (stopped || settled) return;
      stopped = why;
      killTree(child);
      // A grandchild that survived could keep the pipes open: do not wait for it.
      setTimeout(() => finish(done(why, output)), 3000);
    };
    const onAbort = (): void => stop('cancelled');
    const timer = setTimeout(() => stop('timeout'), options.timeoutMs);
    options.signal?.addEventListener('abort', onAbort, { once: true });

    for (const stream of [child.stdout, child.stderr]) {
      const decoder = new StringDecoder('utf8');
      stream.on('data', (bytes: Buffer) => {
        if (settled) return;
        writeSync(log, bytes);
        output = (output + decoder.write(bytes)).slice(-KEPT_OUTPUT);
      });
    }
    child.on('error', (error) => finish(done('failed', output + error.message)));
    child.on('close', (exitCode) => finish(done(stopped ?? (exitCode === 0 ? 'ok' : 'failed'), output, exitCode)));
  });
}
