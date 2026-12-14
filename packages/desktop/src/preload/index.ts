import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import type { CloneSettingsDto } from '../shared/ipcSchemas.js';

export interface ForgeProgressEvent {
  runId: string;
  message: string;
  stage?: string;
  current?: number;
  total?: number;
}

export interface ForgeApi {
  platform: string;
  versions: { electron?: string; chrome?: string; node?: string };
  pickFolder: (opts?: { title?: string }) => Promise<string | null>;
  pickFile: (opts?: {
    title?: string;
    filters?: Array<{ name: string; extensions: string[] }>;
  }) => Promise<string | null>;
  openPath: (path: string) => Promise<boolean>;
  showItemInFolder: (path: string) => Promise<boolean>;
  getRecent: () => Promise<Array<{ path: string; name?: string; openedAt: string }>>;
  addRecent: (path: string) => Promise<Array<{ path: string; name?: string; openedAt: string }>>;
  clearRecent: () => Promise<unknown[]>;
  saveProfile: (settings: CloneSettingsDto, filePath?: string) => Promise<string | null>;
  loadProfile: (filePath?: string) => Promise<{ filePath: string; settings: CloneSettingsDto } | null>;
  quickStats: (source: string) => Promise<unknown>;
  detectNames: (source: string) => Promise<unknown>;
  scan: (settings: CloneSettingsDto) => Promise<unknown>;
  prepareBrand: (settings: CloneSettingsDto) => Promise<unknown>;
  dryRun: (settings: CloneSettingsDto) => Promise<unknown>;
  run: (settings: CloneSettingsDto) => Promise<unknown>;
  /** Builds the project the last run wrote. */
  verify: () => Promise<unknown>;
  cancel: () => Promise<{ cancelled: true; canCleanup: boolean; target?: string }>;
  cleanupTarget: (path: string) => Promise<boolean>;
  validateSettings: (settings: CloneSettingsDto) => Promise<Array<{ field: string; code: string }>>;
  onProgress: (handler: (event: ForgeProgressEvent) => void) => () => void;
  getPathForFile: (file: File) => string;
}

const forge: ForgeApi = {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  pickFolder: (opts) => ipcRenderer.invoke('forge:pickFolder', opts ?? {}),
  pickFile: (opts) => ipcRenderer.invoke('forge:pickFile', opts ?? {}),
  openPath: (path) => ipcRenderer.invoke('forge:openPath', { path }),
  showItemInFolder: (path) => ipcRenderer.invoke('forge:showItemInFolder', { path }),
  getRecent: () => ipcRenderer.invoke('forge:getRecent'),
  addRecent: (path) => ipcRenderer.invoke('forge:addRecent', { path }),
  clearRecent: () => ipcRenderer.invoke('forge:clearRecent'),
  saveProfile: (settings, filePath) => ipcRenderer.invoke('forge:saveProfile', { settings, filePath }),
  loadProfile: (filePath) => ipcRenderer.invoke('forge:loadProfile', { filePath }),
  quickStats: (source) => ipcRenderer.invoke('forge:quickStats', { path: source }),
  detectNames: (source) => ipcRenderer.invoke('forge:detectNames', { path: source }),
  scan: (settings) => ipcRenderer.invoke('forge:scan', settings),
  prepareBrand: (settings) => ipcRenderer.invoke('forge:prepareBrand', settings),
  dryRun: (settings) => ipcRenderer.invoke('forge:dryRun', settings),
  run: (settings) => ipcRenderer.invoke('forge:run', settings),
  verify: () => ipcRenderer.invoke('forge:verify'),
  cancel: () => ipcRenderer.invoke('forge:cancel'),
  cleanupTarget: (path) => ipcRenderer.invoke('forge:cleanupTarget', { path }),
  validateSettings: (settings) => ipcRenderer.invoke('forge:validateSettings', settings),
  onProgress: (handler) => {
    const listener = (_event: IpcRendererEvent, payload: ForgeProgressEvent) => handler(payload);
    ipcRenderer.on('forge:progress', listener);
    return () => ipcRenderer.removeListener('forge:progress', listener);
  },
  getPathForFile: (file) => webUtils.getPathForFile(file),
};

contextBridge.exposeInMainWorld('forge', forge);
