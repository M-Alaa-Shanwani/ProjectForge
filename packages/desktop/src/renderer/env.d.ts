/// <reference types="vite/client" />

interface ForgeProgressEvent {
  runId: string;
  message: string;
  stage?: string;
  current?: number;
  total?: number;
}

interface ForgeApi {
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
  saveProfile: (settings: Record<string, unknown>, filePath?: string) => Promise<string | null>;
  loadProfile: (
    filePath?: string,
  ) => Promise<{ filePath: string; settings: Record<string, unknown> } | null>;
  quickStats: (source: string) => Promise<unknown>;
  detectNames: (source: string) => Promise<unknown>;
  scan: (settings: Record<string, unknown>) => Promise<unknown>;
  prepareBrand: (settings: Record<string, unknown>) => Promise<unknown>;
  dryRun: (settings: Record<string, unknown>) => Promise<unknown>;
  run: (settings: Record<string, unknown>) => Promise<unknown>;
  verify: () => Promise<unknown>;
  cancel: () => Promise<{ cancelled: true; canCleanup: boolean; target?: string }>;
  cleanupTarget: (path: string) => Promise<boolean>;
  validateSettings: (settings: Record<string, unknown>) => Promise<Array<{ field: string; code: string }>>;
  onProgress: (handler: (event: ForgeProgressEvent) => void) => () => void;
  getPathForFile?: (file: File) => string;
}

interface Window {
  forge: ForgeApi;
}
