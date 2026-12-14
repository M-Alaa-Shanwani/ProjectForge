/**
 * One worker at a time: start, request, cancel. No Electron imports, so it can be tested.
 */
import type { WorkerRequest } from '../shared/ipcSchemas.js';

/** The part of Electron's UtilityProcess that is used here. */
export interface WorkerProcess {
  readonly pid?: number;
  postMessage(message: unknown): void;
  kill(): boolean;
  on(event: 'message' | 'exit', listener: (value: unknown) => void): unknown;
  stderr?: { on(event: 'data', listener: (buf: Buffer) => void): unknown } | null;
}

export interface CancelResult {
  cancelled: true;
  canCleanup: boolean;
  target?: string;
}

export interface WorkerOutbound {
  type: 'ready' | 'progress' | 'result' | 'error';
  message?: string;
  stage?: string;
  current?: number;
  total?: number;
  code?: string;
  stack?: string;
  issues?: unknown;
  previews?: unknown;
  [key: string]: unknown;
}

export type ProgressHandler = (payload: {
  runId: string;
  message: string;
  stage?: string;
  current?: number;
  total?: number;
}) => void;

export class WorkerSession {
  private child: WorkerProcess | undefined;
  private ready = false;
  private readyWaiters: Array<() => void> = [];
  private pending:
    | {
        resolve: (value: unknown) => void;
        reject: (err: Error) => void;
      }
    | undefined;
  private requestType: WorkerRequest['type'] | undefined;
  private runId: string | undefined;
  private onProgress: ProgressHandler | undefined;
  /** Target that was empty/missing when the last write run started. */
  lastCleanupTarget: string | undefined;

  constructor(
    private readonly spawn: () => WorkerProcess,
    /** Stops what the worker itself started (builds); killing the worker alone would leave them running. */
    private readonly killTree: (child: WorkerProcess) => void = () => {},
  ) {}

  private lastStderr = '';

  private ensureChild(): WorkerProcess {
    if (this.child) return this.child;
    this.ready = false;
    this.lastStderr = '';
    const child = this.spawn();
    this.child = child;
    // Events of a worker that was cancelled and replaced must not touch its successor.
    child.on('message', (msg: unknown) => {
      if (this.child === child) this.onMessage(msg as WorkerOutbound);
    });
    child.stderr?.on('data', (buf: Buffer) => {
      const text = buf.toString();
      if (this.child === child) this.lastStderr = (this.lastStderr + text).slice(-4000);
      console.error('[forge-worker]', text);
    });
    child.on('exit', (code: unknown) => {
      if (this.child !== child) return;
      const detail = this.lastStderr.trim();
      this.settle();
      this.fail(new Error(`Worker exited (${code ?? 'unknown'})${detail ? `: ${detail}` : ''}`));
    });
    return child;
  }

  /** Forget the current worker. */
  private settle(): void {
    this.child = undefined;
    this.ready = false;
    this.runId = undefined;
  }

  private fail(error: Error): void {
    const pending = this.pending;
    this.pending = undefined;
    this.flushReady();
    pending?.reject(error);
  }

  private flushReady(): void {
    const waiters = this.readyWaiters;
    this.readyWaiters = [];
    for (const w of waiters) w();
  }

  private onMessage(msg: WorkerOutbound): void {
    if (msg.type === 'ready') {
      this.ready = true;
      this.flushReady();
      return;
    }
    if (msg.type === 'progress' && this.runId && this.onProgress) {
      this.onProgress({
        runId: this.runId,
        message: msg.message ?? '',
        stage: msg.stage,
        current: msg.current,
        total: msg.total,
      });
      return;
    }
    if (msg.type === 'error') {
      const pending = this.pending;
      this.pending = undefined;
      this.runId = undefined;
      if (pending) {
        const err = new Error(msg.message ?? msg.code ?? 'Worker error') as Error & {
          code?: string;
          issues?: unknown;
        };
        err.code = msg.code;
        err.issues = msg.issues;
        if (msg.stack) err.stack = msg.stack;
        pending.reject(err);
      }
      return;
    }
    if (msg.type === 'result') {
      const pending = this.pending;
      this.pending = undefined;
      this.runId = undefined;
      // The project is complete now: it must not be offered for deletion any more.
      if (this.requestType === 'run') this.lastCleanupTarget = undefined;
      pending?.resolve(msg);
    }
  }

  private waitReady(ms = 20_000): Promise<void> {
    if (this.ready) return Promise.resolve();
    return new Promise((resolveWait, reject) => {
      const timer = setTimeout(() => reject(new Error(`Worker failed to start within ${ms}ms`)), ms);
      this.readyWaiters.push(() => {
        clearTimeout(timer);
        resolveWait();
      });
    });
  }

  request(req: WorkerRequest, options: { runId?: string; onProgress?: ProgressHandler; cleanupTarget?: string } = {}): Promise<unknown> {
    if (this.pending) return Promise.reject(new Error('Worker is busy'));
    // Previews and scans in between do not forget a cancelled run's half-written target.
    if (req.type === 'run') this.lastCleanupTarget = options.cleanupTarget;
    this.requestType = req.type;
    return new Promise((resolve, reject) => {
      const pending = { resolve, reject };
      this.pending = pending;
      let child: WorkerProcess;
      try {
        child = this.ensureChild();
      } catch (error) {
        this.pending = undefined;
        reject(error as Error);
        return;
      }
      this.runId = options.runId;
      this.onProgress = options.onProgress;
      this.waitReady().then(
        () => {
          // Cancelled or crashed while starting: already answered.
          if (this.pending === pending && this.child === child) child.postMessage(req);
        },
        (error: Error) => {
          if (this.pending !== pending) return;
          this.settle();
          child.kill();
          this.fail(error);
        },
      );
    });
  }

  /** Kill the worker (FR-008). Returns whether target cleanup may be offered. */
  cancel(): CancelResult {
    const pending = this.pending;
    if (!pending) return { cancelled: true, canCleanup: false };
    const target = this.requestType === 'run' ? this.lastCleanupTarget : undefined;
    const child = this.child;
    this.pending = undefined;
    this.settle();
    this.flushReady();
    this.stop(child);
    const result: CancelResult = { cancelled: true, canCleanup: !!target, ...(target ? { target } : {}) };
    pending.resolve({ type: 'result', ...result });
    return result;
  }

  dispose(): void {
    const child = this.child;
    this.settle();
    this.fail(new Error('Application closed'));
    this.stop(child);
  }

  private stop(child: WorkerProcess | undefined): void {
    if (!child) return;
    this.killTree(child);
    child.kill();
  }
}
