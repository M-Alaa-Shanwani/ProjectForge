import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, existsSync, utimesSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPreviewSession, resolveTempRoot } from '../src/main/previewDir.js';
import { WorkerSession, type WorkerProcess } from '../src/main/workerSession.js';

class FakeWorker extends EventEmitter {
  sent: unknown[] = [];
  killed = false;
  postMessage(m: unknown): void {
    this.sent.push(m);
  }
  kill(): boolean {
    this.killed = true;
    return true;
  }
}

function setup() {
  const workers: FakeWorker[] = [];
  const session = new WorkerSession(() => {
    const w = new FakeWorker();
    workers.push(w);
    return w as unknown as WorkerProcess;
  });
  return { session, workers };
}
const req = { type: 'quickStats' as const, source: 'x' };
const run = { type: 'run' as const, settings: { source: 'x' }, previewDir: 'p' };
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('WorkerSession', () => {
  it('a late exit of a cancelled worker does not kill the next request', async () => {
    const { session, workers } = setup();
    const first = session.request(req);
    workers[0]!.emit('message', { type: 'ready' });
    await tick();
    session.cancel();
    expect(await first).toMatchObject({ cancelled: true });

    const second = session.request(req);
    workers[0]!.emit('exit', 1); // the old process dies only now
    workers[0]!.emit('message', { type: 'result', stale: true });
    workers[1]!.emit('message', { type: 'ready' });
    await tick();
    workers[1]!.emit('message', { type: 'result', ok: true });
    expect(await second).toMatchObject({ ok: true });
  });

  it('answers when cancelled while the worker is still starting, and never sends the request', async () => {
    const { session, workers } = setup();
    const pending = session.request(run, { cleanupTarget: 'D:/new' });
    expect(session.cancel()).toEqual({ cancelled: true, canCleanup: true, target: 'D:/new' });
    expect(await pending).toMatchObject({ cancelled: true });
    await tick();
    expect(workers[0]!.sent).toEqual([]);
    expect(workers[0]!.killed).toBe(true);

    // A scan afterwards keeps the offer.
    const scan = session.request(req);
    workers[1]!.emit('message', { type: 'ready' });
    await tick();
    workers[1]!.emit('message', { type: 'result' });
    await scan;
    expect(session.lastCleanupTarget).toBe('D:/new');
  });

  it('refuses a second request even before the worker is ready', async () => {
    const { session, workers } = setup();
    const first = session.request(req);
    await expect(session.request(req)).rejects.toThrow('busy');
    workers[0]!.emit('message', { type: 'ready' });
    await tick();
    workers[0]!.emit('message', { type: 'result' });
    await first;
  });

  it('offers no cleanup for a finished project', async () => {
    const { session, workers } = setup();
    const finished = session.request(run, { cleanupTarget: 'D:/new' });
    workers[0]!.emit('message', { type: 'ready' });
    await tick();
    workers[0]!.emit('message', { type: 'result' });
    await finished;
    expect(session.lastCleanupTarget).toBeUndefined();
    expect(session.cancel().canCleanup).toBe(false);
  });

  it('rejects with stderr when the worker crashes', async () => {
    const { session, workers } = setup();
    const run = session.request(req);
    workers[0]!.emit('exit', 7);
    await expect(run).rejects.toThrow('Worker exited (7)');
  });
});

describe('preview folder', () => {
  it('prefers FORGE_TEMP, then TMPDIR/TEMP/TMP, then os.tmpdir()', () => {
    expect(resolveTempRoot({ FORGE_TEMP: 'X:/t', TEMP: 'C:/t' })).toBe('X:/t');
    expect(resolveTempRoot({ TMPDIR: 'Y:/t', TEMP: 'C:/t' })).toBe('Y:/t');
    expect(resolveTempRoot({ TEMP: 'C:/t' })).toBe('C:/t');
    expect(resolveTempRoot({})).toBe(tmpdir());
  });

  it('removes folders of old sessions only', () => {
    const root = mkdtempSync(join(tmpdir(), 'forge-pv-'));
    const old = join(root, 'forge-preview', 'old');
    const recent = join(root, 'forge-preview', 'recent');
    mkdirSync(old, { recursive: true });
    mkdirSync(recent);
    const past = new Date(Date.now() - 3 * 24 * 3600 * 1000);
    utimesSync(old, past, past);
    const session = createPreviewSession(root);
    expect([existsSync(old), existsSync(recent), existsSync(session)]).toEqual([false, true, true]);
  });

  it('cannot be moved from the renderer', () => {
    const preload = readFileSync(new URL('../src/preload/index.ts', import.meta.url), 'utf8');
    const ipc = readFileSync(new URL('../src/main/ipc.ts', import.meta.url), 'utf8');
    expect(preload + ipc).not.toMatch(/forge:setPreviewRoot|forge:newPreviewDir/);
  });
});

describe('builds', () => {
  const verify = { type: 'verify' as const, root: 'D:/new', reportDir: 'D:/new/.forge' };

  it('cancelling them stops their process tree and never offers to delete the finished project', async () => {
    const order: string[] = [];
    const worker = new FakeWorker();
    worker.kill = () => order.push('kill') > 0;
    const session = new WorkerSession(() => worker as unknown as WorkerProcess, () => order.push('tree'));
    const first = session.request(run, { cleanupTarget: 'D:/new' });
    worker.emit('message', { type: 'ready' });
    await tick();
    worker.emit('message', { type: 'result' });
    await first;
    const second = session.request(verify);
    await tick();
    expect(session.cancel()).toEqual({ cancelled: true, canCleanup: false });
    expect(await second).toMatchObject({ cancelled: true });
    expect(order).toEqual(['tree', 'kill']);
    expect(session.lastCleanupTarget).toBeUndefined();
  });
});
