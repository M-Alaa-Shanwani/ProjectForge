import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clone, verifyFolder } from '../src/engine.js';
import { findTool } from '../src/verification/runner.js';
import { verify } from '../src/verification/verify.js';

const win = process.platform === 'win32';
let base: string;
let root: string;
let tools: string;
let env: NodeJS.ProcessEnv;

const put = (rel: string, content: string): void => {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};

/** A fake tool on PATH; `script` is JavaScript. */
function fakeTool(name: string, script: string): void {
  const js = join(tools, `${name}.mjs`);
  writeFileSync(js, `const args = process.argv.slice(2); if (args[0] === '--version') { console.log('9.9'); process.exit(0); }\n${script}`);
  if (win) writeFileSync(join(tools, `${name}.cmd`), `@"${process.execPath}" "${js}" %*\r\n`);
  else {
    writeFileSync(join(tools, name), `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`);
    chmodSync(join(tools, name), 0o755);
  }
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(check: () => boolean, ms = 8000): Promise<void> {
  for (const end = Date.now() + ms; !check() && Date.now() < end; ) await wait(50);
  expect(check()).toBe(true);
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'forge verify-'));
  root = join(base, 'my project & co');
  tools = join(base, 'tool box');
  mkdirSync(root);
  mkdirSync(tools);
  // Only the fake tools, plus what the system itself needs.
  const system = win ? [join(process.env.SystemRoot!, 'System32')] : ['/usr/bin', '/bin'];
  env = { PATH: [tools, ...system].join(delimiter) };
  put('package.json', JSON.stringify({ name: 'x', scripts: { build: 'x' } }));
});
afterEach(() => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/** A tool that starts another process and never ends. */
function endlessTool(): string {
  const pidFile = join(base, 'pid');
  fakeTool(
    'npm',
    `import { spawn } from 'node:child_process'; import { writeFileSync } from 'node:fs';
    const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
    writeFileSync(${JSON.stringify(pidFile)}, String(c.pid)); setInterval(() => {}, 1000);`,
  );
  return pidFile;
}

describe('verify', () => {
  it('reports pass with the tool version and the log', async () => {
    fakeTool('npm', "console.log('did ' + args.join(' '));");
    const v = await verify({ root, env });
    expect(v.checks.map((c) => [c.kind, c.status, c.toolVersion])).toEqual([
      ['install', 'passed', '9.9'],
      ['build', 'passed', '9.9'],
    ]);
    expect(readFileSync(join(root, v.checks[1]!.log!), 'utf8')).toContain('did run build');
    expect(v.changedFiles).toBeUndefined();
    expect(v.notes.join()).toContain('git');
  });

  it('reports a failing build with the line that says why', async () => {
    fakeTool('npm', "if (args[0] === 'run') { console.log('\\u001b[31mprogress\\u001b[0m'); console.error('src/a.ts(3,1): error TS2304: Cannot find name'); process.exit(3); }");
    const { report, reportFiles } = await verifyFolder({ root, env });
    const build = report.verification!.checks[1]!;
    expect(build.status).toBe('failed');
    expect(build.errors).toEqual(['src/a.ts(3,1): error TS2304: Cannot find name']);
    expect(build.tail).toContain('progress');
    expect(report.exitCode).toBe(2);
    expect(readFileSync(reportFiles!.markdown, 'utf8')).toContain('Not checked');
  });

  it('never calls a missing tool passed, and a failed install blocks the build', async () => {
    const missing = await verify({ root, env });
    expect(missing.checks.map((c) => c.status)).toEqual(['notRun', 'notRun']);
    expect(missing.checks[0]!.reason).toContain('not installed');
    fakeTool('npm', 'process.exit(1);');
    const failed = await verify({ root, env });
    expect(failed.checks.map((c) => c.status)).toEqual(['failed', 'notRun']);
  });

  it('falls back when the lock file is out of date and says so', async () => {
    put('package-lock.json', '{}');
    fakeTool('npm', "process.exit(args[0] === 'ci' ? 1 : 0);");
    const v = await verify({ root, env });
    expect(v.checks[0]).toMatchObject({ status: 'passed' });
    expect(v.checks[0]!.note).toContain('lock file');
  });

  it('uses the other lock file when the newer one cannot be installed, and builds with it', async () => {
    put('package-lock.json', '{}');
    put('yarn.lock', '');
    fakeTool('npm', "console.error('npm error code ERESOLVE'); process.exit(1);");
    fakeTool('yarn', '');
    const v = await verify({ root, env });
    expect(v.checks.map((c) => [c.status, c.command.split(' ')[0]])).toEqual([['passed', 'yarn'], ['passed', 'yarn']]);
    expect(v.checks[0]!.note).toContain('out of date');
  });

  it('stops everything at the time limit', async () => {
    const pidFile = endlessTool();
    const v = await verify({ root, env, timeoutMs: 2500 });
    expect(v.checks[0]).toMatchObject({ status: 'failed' });
    expect(v.checks[0]!.reason).toContain('time limit');
    await until(() => !alive(Number(readFileSync(pidFile, 'utf8'))));
  }, 30_000);

  it('cancel leaves nothing running', async () => {
    const pidFile = endlessTool();
    const controller = new AbortController();
    const running = verify({ root, env, signal: controller.signal });
    await until(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').length > 0);
    controller.abort();
    const v = await running;
    expect(v.checks.map((c) => c.status)).toEqual(['cancelled', 'cancelled']);
    await until(() => !alive(Number(readFileSync(pidFile, 'utf8'))));
  }, 30_000);

  it('lists files the build changed', async () => {
    fakeTool('npm', "import { writeFileSync } from 'node:fs'; if (args[0] === 'run') writeFileSync('tracked.txt', 'new');");
    put('tracked.txt', 'old');
    const git = (...a: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: root });
    git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', 'x');
    expect((await verify({ root, env })).changedFiles).toEqual(['tracked.txt']);
  });

  it('does not build without disk space or a known stack', async () => {
    expect((await verify({ root, env, freeBytes: 1e9 })).checks[0]!.reason).toContain('GB free');
    rmSync(join(root, 'package.json'));
    const v = await verify({ root, env });
    expect(v.checks).toEqual([]);
    expect(v.notes[0]).toContain('No known stack');
  });

  it('does not take a tool from the project folder', () => {
    writeFileSync(join(root, win ? 'npm.cmd' : 'npm'), '');
    expect(findTool('npm', { PATH: ['.', tools].join(delimiter) })).toBeUndefined();
  });

  it('looks for the old name again in a cloned folder', async () => {
    fakeTool('npm', '');
    const target = join(base, 'out');
    clone({ source: root, target, oldName: 'Acme', newName: 'Nova', git: false });
    mkdirSync(join(target, 'node_modules'));
    writeFileSync(join(target, 'node_modules', 'a.txt'), 'Acme');
    writeFileSync(join(target, 'late.txt'), 'Acme');
    const { report } = await verifyFolder({ root: target, env });
    expect(report.leftovers.map((l) => l.path)).toEqual(['late.txt']);
    expect(report.mode).toBe('clone');
  });
});
