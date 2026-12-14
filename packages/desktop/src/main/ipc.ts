import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  shell,
  utilityProcess,
} from 'electron';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectOldNames, killTree, quickStats, validateSettings } from '@forge/core';
import {
  cloneSettingsSchema,
  loadProfileSchema,
  openPathSchema,
  pathOnlySchema,
  pickFileSchema,
  pickFolderSchema,
  saveProfileSchema,
  type CloneSettingsDto,
  type WorkerRequest,
} from '../shared/ipcSchemas.js';
import { getPreviewRoot, setPreviewRoot, toPreviewUrl } from './previewProtocol.js';
import { createPreviewSession } from './previewDir.js';
import { WorkerSession, type ProgressHandler, type WorkerOutbound, type WorkerProcess } from './workerSession.js';

const MAX_RECENT = 12;

export interface RecentProject {
  path: string;
  name?: string;
  openedAt: string;
}

function remapPreviewPaths(value: unknown, root: string): unknown {
  if (typeof value === 'string') {
    const normalized = value.replace(/\//g, '\\');
    if (normalized.toLowerCase().startsWith(root.toLowerCase())) {
      return toPreviewUrl(value, root) ?? value;
    }
    return value;
  }
  if (Array.isArray(value)) return value.map((v) => remapPreviewPaths(v, root));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = remapPreviewPaths(v, root);
    }
    return out;
  }
  return value;
}

function recentFile(userData: string): string {
  return join(userData, 'recent-projects.json');
}

function readRecent(userData: string): RecentProject[] {
  try {
    const raw = JSON.parse(readFileSync(recentFile(userData), 'utf8')) as RecentProject[];
    return Array.isArray(raw) ? raw.slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

function writeRecent(userData: string, items: RecentProject[]): void {
  writeFileSync(recentFile(userData), JSON.stringify(items.slice(0, MAX_RECENT), null, 2), 'utf8');
}

function pushRecent(userData: string, entry: RecentProject): RecentProject[] {
  const rest = readRecent(userData).filter((r) => r.path.toLowerCase() !== entry.path.toLowerCase());
  const next = [entry, ...rest].slice(0, MAX_RECENT);
  writeRecent(userData, next);
  return next;
}

function senderWindow(event: Electron.IpcMainInvokeEvent): BrowserWindow | undefined {
  return BrowserWindow.fromWebContents(event.sender) ?? undefined;
}

function validateOrThrow<T>(
  schema: {
    safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { message: string } };
  },
  raw: unknown,
): T {
  const parsed = schema.safeParse(raw ?? {});
  if (!parsed.success) {
    throw new Error(`Invalid IPC args: ${parsed.error.message}`);
  }
  return parsed.data;
}

function isEmptyOrMissing(dir: string): boolean {
  if (!existsSync(dir)) return true;
  try {
    return readdirSync(dir).length === 0;
  } catch {
    return false;
  }
}

export function registerIpcHandlers(options: {
  userData: string;
  workerPath: string;
  tempRoot: string;
}): { dispose: () => void } {
  const session = new WorkerSession(() => {
    if (!existsSync(options.workerPath)) throw new Error(`Worker script missing: ${options.workerPath}`);
    const nodePath = join(options.workerPath, '..', '..', '..', 'node_modules'); // …/app.asar.unpacked/node_modules
    return utilityProcess.fork(options.workerPath, [], {
      serviceName: 'forge-worker',
      stdio: 'pipe',
      env: { ...process.env, NODE_PATH: [nodePath, process.env.NODE_PATH].filter(Boolean).join(delimiter) },
    }) as unknown as WorkerProcess;
  }, killTree);
  /** What the last run wrote; the only folder whose builds may be started. */
  let lastRun: { root: string; reportDir: string; timeoutMs?: number } | undefined;
  // One folder per app session: earlier previews stay visible while a later step makes new ones.
  const previewSession = createPreviewSession(options.tempRoot);
  setPreviewRoot(previewSession);

  const broadcastProgress: ProgressHandler = (payload) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send('forge:progress', payload);
    }
  };

  const freshPreviewDir = (): string => {
    const dir = join(previewSession, randomUUID());
    mkdirSync(dir, { recursive: true });
    return dir;
  };

  const invokeWorker = async (request: WorkerRequest, trackCleanupTarget?: string): Promise<unknown> => {
    const runId = randomUUID();
    const cleanupTarget = trackCleanupTarget && isEmptyOrMissing(trackCleanupTarget) ? trackCleanupTarget : undefined;
    try {
      const result = (await session.request(request, {
        runId,
        onProgress: broadcastProgress,
        cleanupTarget,
      })) as WorkerOutbound;
      const root = getPreviewRoot();
      const payload: Record<string, unknown> = { ...result, runId, previewDir: root };
      if (root && result.previews) {
        payload.previews = remapPreviewPaths(result.previews, root);
      }
      return payload;
    } catch (error) {
      const err = error as Error & { code?: string; issues?: unknown };
      return {
        type: 'error',
        runId,
        code: err.code ?? 'worker',
        message: err.message,
        issues: err.issues,
        stack: err.stack,
      };
    }
  };

  ipcMain.handle('forge:pickFolder', async (event, raw) => {
    const args = validateOrThrow(pickFolderSchema, raw);
    const opts = { title: args.title, properties: ['openDirectory' as const] };
    const win = senderWindow(event);
    const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.handle('forge:pickFile', async (event, raw) => {
    const args = validateOrThrow(pickFileSchema, raw);
    const opts = {
      title: args.title,
      properties: ['openFile' as const],
      filters: args.filters?.map((f) => ({ name: f.name, extensions: f.extensions })),
    };
    const win = senderWindow(event);
    const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.handle('forge:openPath', async (_event, raw) => {
    const args = validateOrThrow(openPathSchema, raw);
    const err = await shell.openPath(args.path);
    if (err) throw new Error(err);
    return true;
  });

  ipcMain.handle('forge:showItemInFolder', async (_event, raw) => {
    const args = validateOrThrow(pathOnlySchema, raw);
    shell.showItemInFolder(args.path);
    return true;
  });

  ipcMain.handle('forge:getRecent', async () => readRecent(options.userData));

  ipcMain.handle('forge:addRecent', async (_event, raw) => {
    const args = validateOrThrow(pathOnlySchema, raw);
    return pushRecent(options.userData, {
      path: args.path,
      openedAt: new Date().toISOString(),
    });
  });

  ipcMain.handle('forge:clearRecent', async () => {
    writeRecent(options.userData, []);
    return [];
  });

  ipcMain.handle('forge:saveProfile', async (event, raw) => {
    const args = validateOrThrow(saveProfileSchema, raw);
    let filePath = args.filePath;
    if (!filePath) {
      const opts = {
        title: 'Save profile',
        filters: [{ name: 'ProjectForge profile', extensions: ['json'] }],
        defaultPath: 'projectforge-settings.json',
      };
      const win = senderWindow(event);
      const result = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
      if (result.canceled || !result.filePath) return null;
      filePath = result.filePath;
    }
    writeFileSync(filePath, JSON.stringify(args.settings, null, 2), 'utf8');
    return filePath;
  });

  ipcMain.handle('forge:loadProfile', async (event, raw) => {
    const args = validateOrThrow(loadProfileSchema, raw);
    let filePath = args.filePath;
    if (!filePath) {
      const opts = {
        title: 'Open profile',
        properties: ['openFile' as const],
        filters: [{ name: 'ProjectForge profile', extensions: ['json'] }],
      };
      const win = senderWindow(event);
      const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      if (result.canceled || !result.filePaths[0]) return null;
      filePath = result.filePaths[0];
    }
    const parsed = cloneSettingsSchema.safeParse(JSON.parse(readFileSync(filePath, 'utf8')));
    if (!parsed.success) throw new Error(`Invalid profile: ${parsed.error.message}`);
    return { filePath, settings: parsed.data };
  });

  // Light sync reads stay on main so Source works even if the utility worker fails to boot from asar.
  ipcMain.handle('forge:quickStats', async (_event, raw) => {
    const args = validateOrThrow(pathOnlySchema, raw);
    return { type: 'result', stats: quickStats(args.path) };
  });

  ipcMain.handle('forge:detectNames', async (_event, raw) => {
    const args = validateOrThrow(pathOnlySchema, raw);
    return { type: 'result', names: detectOldNames(args.path) };
  });

  ipcMain.handle('forge:scan', async (_event, raw) => {
    const settings = validateOrThrow(cloneSettingsSchema, raw);
    return invokeWorker({
      type: 'scan',
      settings: {
        source: settings.source,
        oldName: settings.oldName,
        oldArabicName: settings.oldArabicName,
        aliases: settings.aliases,
        exclude: settings.exclude,
        include: settings.include,
      },
    });
  });

  ipcMain.handle('forge:prepareBrand', async (_event, raw) => {
    const settings = validateOrThrow(cloneSettingsSchema, raw) as CloneSettingsDto;
    const previewDir = freshPreviewDir();
    return invokeWorker({ type: 'prepareBrand', settings, previewDir });
  });

  ipcMain.handle('forge:dryRun', async (_event, raw) => {
    const settings = validateOrThrow(cloneSettingsSchema, raw) as CloneSettingsDto;
    const previewDir = freshPreviewDir();
    return invokeWorker({ type: 'dryRun', settings, previewDir });
  });

  ipcMain.handle('forge:run', async (_event, raw) => {
    const settings = validateOrThrow(cloneSettingsSchema, raw) as CloneSettingsDto;
    const previewDir = freshPreviewDir();
    lastRun = undefined;
    const result = (await invokeWorker({ type: 'run', settings, previewDir }, settings.target)) as {
      report?: { target?: string };
      reportFiles?: { json: string };
    };
    if (result.report?.target && result.reportFiles) {
      lastRun = {
        root: result.report.target,
        reportDir: dirname(result.reportFiles.json),
        timeoutMs: settings.verifyTimeout ? settings.verifyTimeout * 1000 : undefined,
      };
    }
    return result;
  });

  ipcMain.handle('forge:verify', async () => {
    if (!lastRun) throw new Error('Nothing to build yet');
    return invokeWorker({ type: 'verify', ...lastRun });
  });

  ipcMain.handle('forge:cancel', async () => session.cancel());

  ipcMain.handle('forge:cleanupTarget', async (_event, raw) => {
    const args = validateOrThrow(pathOnlySchema, raw);
    if (!session.lastCleanupTarget || session.lastCleanupTarget.toLowerCase() !== args.path.toLowerCase()) {
      throw new Error('Cleanup not allowed for this target');
    }
    if (existsSync(args.path)) {
      rmSync(args.path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
    session.lastCleanupTarget = undefined;
    return true;
  });

  ipcMain.handle('forge:validateSettings', async (_event, raw) => {
    const settings = validateOrThrow(cloneSettingsSchema, raw);
    return validateSettings(settings);
  });

  const handlers = [
    'forge:pickFolder',
    'forge:pickFile',
    'forge:openPath',
    'forge:showItemInFolder',
    'forge:getRecent',
    'forge:addRecent',
    'forge:clearRecent',
    'forge:saveProfile',
    'forge:loadProfile',
    'forge:quickStats',
    'forge:detectNames',
    'forge:scan',
    'forge:prepareBrand',
    'forge:dryRun',
    'forge:run',
    'forge:verify',
    'forge:cancel',
    'forge:cleanupTarget',
    'forge:validateSettings',
  ] as const;

  return {
    dispose: () => {
      session.dispose();
      for (const name of handlers) ipcMain.removeHandler(name);
    },
  };
}

/** Resolve worker.js next to the main bundle; prefer asar.unpacked when packaged. */
export function resolveWorkerPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const unpacked = here.includes(`${sep}app.asar${sep}`)
    ? here.replace(`${sep}app.asar${sep}`, `${sep}app.asar.unpacked${sep}`)
    : here.replace(/app\.asar$/i, 'app.asar.unpacked');
  const dirs = app.isPackaged ? [unpacked, here] : [here];
  for (const dir of dirs) {
    for (const name of ['worker.js', 'worker.mjs']) {
      const candidate = join(dir, name);
      if (existsSync(candidate)) return candidate;
    }
  }
  return join(here, 'worker.js');
}
