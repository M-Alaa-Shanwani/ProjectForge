export interface ColorRoleMap {
  primary?: string;
  accent?: string;
  neutral?: string;
}

/** Mirror of CloneSettings for the form (JSON-friendly). */
export interface WizardSettings {
  source: string;
  target: string;
  oldName: string;
  newName: string;
  oldArabicName: string;
  newArabicName: string;
  aliases: string[];
  exclude: string[];
  include: string[];
  wholeWord: boolean;
  git: boolean;
  overwrite: boolean;
  config: boolean;
  keepSecrets: boolean;
  keepCredentials: boolean;
  keepPorts: boolean;
  ports: Array<[number, number]>;
  domains: Array<[string, string]>;
  dbServer: string;
  dbNames: Array<[string, string]>;
  logo: string;
  mark: string;
  brandColors: ColorRoleMap;
  oldColors: ColorRoleMap;
  logoSlots: string[];
  keepImages: string[];
  keepColors: boolean;
  writeBrandKit: boolean;
  brandKitDir: string;
  skipBrand: boolean;
  verify: boolean;
  verifyTimeout?: number;
}

export interface QuickStatsView {
  fileCount: number;
  totalBytes: number;
  folderCount: number;
  hints: {
    hasSolution: boolean;
    hasAngular: boolean;
    hasPackageJson: boolean;
    hasPython?: boolean;
    hasPhp?: boolean;
    hasGo?: boolean;
    hasRust?: boolean;
  };
  stacks?: string[];
  markers: string[];
}

export interface NameCandidate {
  name: string;
  from: string;
}

export interface AliasSuggestionView {
  word: string;
  occurrences: number;
  exampleFile: string;
}

export interface ScanSummary {
  aliasSuggestions?: AliasSuggestionView[];
  totals?: {
    filesKept?: number;
    replacements?: number;
    pathsRenamed?: number;
  };
  formCounts?: Record<string, number>;
}

export interface RunReportView {
  mode?: string;
  durationMs?: number;
  source?: string;
  target?: string;
  totals?: {
    filesKept?: number;
    rewritten?: number;
    replacements?: number;
    pathsRenamed?: number;
    leftovers?: number;
    binary?: number;
    copied?: number;
  };
  rewrittenFiles?: Array<{ path: string; target: string; replacements: number }>;
  renamedPaths?: Array<{ from: string; to: string }>;
  aliasSuggestions?: AliasSuggestionView[];
  leftovers?: Array<{ path: string; match?: string; context?: string }>;
  configChanges?: Array<{
    path: string;
    kind?: string;
    location?: string;
    before?: string;
    after?: string;
    note?: string;
  }>;
  brand?: BrandPreviewState['brand'];
  warnings?: string[];
  exitCode?: number;
  keys?: Array<{ path: string; line: number; kind: string; masked: string }>;
  verification?: {
    durationMs: number;
    checks: Array<{ id: string; project: string; command: string; status: 'passed' | 'failed' | 'notRun' | 'cancelled'; reason?: string; note?: string; durationMs: number; errors?: string[] }>;
  };
  /** Open points, worst first; worked out by the engine, same as in the HTML report. */
  todo?: Array<{ key: string; count: number; bad: boolean }>;
  names?: { oldName?: string; newName?: string };
  formCounts?: Record<string, number>;
}

export interface ReportFilesView {
  markdown?: string;
  json?: string;
  html?: string;
}

export interface ProgressLine {
  at: string;
  message: string;
  stage?: string;
  current?: number;
  total?: number;
}

export interface BrandPreviewState {
  palette?: { primary: string; accent: string; neutral: string };
  brand?: {
    palette: {
      primary: string;
      accent: string;
      neutral: string;
      primaryAnchorStep: number;
      accentAnchorStep: number;
    };
    validation: {
      light: { ok: boolean; checks: Array<{ name: string; state: string; detail: string }> };
      dark: { ok: boolean; checks: Array<{ name: string; state: string; detail: string }> };
      chart: [string, string];
      text: string;
    };
    warnings: string[];
    imageAudit?: { flagged: Array<{ path: string; target?: string; level: 'likely' | 'byEye'; reason: string; copies?: string[] }> };
  };
  previews?: {
    slots: Array<{
      sourcePath: string;
      before?: string;
      after?: string;
      kind: string;
      variant: string;
      decision: string;
    }>;
    kit: Array<{ path: string; preview?: string }>;
  };
}

export function emptySettings(): WizardSettings {
  return {
    source: '',
    target: '',
    oldName: '',
    newName: '',
    oldArabicName: '',
    newArabicName: '',
    aliases: [],
    exclude: [],
    include: [],
    wholeWord: false,
    git: true,
    overwrite: false,
    config: true,
    keepSecrets: false,
    keepCredentials: false,
    keepPorts: false,
    ports: [],
    domains: [],
    dbServer: '',
    dbNames: [],
    logo: '',
    mark: '',
    brandColors: {},
    oldColors: {},
    logoSlots: [],
    keepImages: [],
    keepColors: false,
    writeBrandKit: true,
    brandKitDir: 'brand',
    skipBrand: false,
    verify: false,
  };
}

/** Strip empties for IPC / profile JSON. */
export function toCloneSettingsDto(s: WizardSettings): Record<string, unknown> {
  const dto: Record<string, unknown> = {
    source: s.source,
    git: s.git,
    overwrite: s.overwrite,
    config: s.config,
    wholeWord: s.wholeWord,
    keepSecrets: s.keepSecrets,
    keepCredentials: s.keepCredentials,
    keepPorts: s.keepPorts,
    writeBrandKit: s.writeBrandKit,
    brandKitDir: s.brandKitDir,
    skipBrand: s.skipBrand,
    keepColors: s.keepColors,
    verify: s.verify,
  };
  if (s.verifyTimeout) dto.verifyTimeout = s.verifyTimeout;
  if (s.target) dto.target = s.target;
  if (s.oldName) dto.oldName = s.oldName;
  if (s.newName) dto.newName = s.newName;
  if (s.oldArabicName) dto.oldArabicName = s.oldArabicName;
  if (s.newArabicName) dto.newArabicName = s.newArabicName;
  if (s.aliases.length) dto.aliases = s.aliases;
  if (s.exclude.length) dto.exclude = s.exclude;
  if (s.include.length) dto.include = s.include;
  if (s.ports.length) dto.ports = s.ports;
  if (s.domains.length) dto.domains = s.domains;
  if (s.dbServer) dto.dbServer = s.dbServer;
  if (s.dbNames.length) dto.dbNames = s.dbNames;
  if (s.logo) dto.logo = s.logo;
  if (s.mark) dto.mark = s.mark;
  if (s.brandColors.primary || s.brandColors.accent || s.brandColors.neutral) dto.brandColors = s.brandColors;
  if (s.oldColors.primary || s.oldColors.accent || s.oldColors.neutral) dto.oldColors = s.oldColors;
  if (s.logoSlots.length) dto.logoSlots = s.logoSlots;
  if (s.keepImages.length) dto.keepImages = s.keepImages;
  return dto;
}

export function fromCloneSettingsDto(raw: Record<string, unknown>): WizardSettings {
  const base = emptySettings();
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
  const strArr = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  return {
    ...base,
    source: str(raw.source),
    target: str(raw.target),
    oldName: str(raw.oldName),
    newName: str(raw.newName),
    oldArabicName: str(raw.oldArabicName),
    newArabicName: str(raw.newArabicName),
    aliases: strArr(raw.aliases),
    exclude: strArr(raw.exclude),
    include: strArr(raw.include),
    wholeWord: bool(raw.wholeWord, false),
    git: bool(raw.git, true),
    overwrite: bool(raw.overwrite, false),
    config: bool(raw.config, true),
    keepSecrets: bool(raw.keepSecrets, false),
    keepCredentials: bool(raw.keepCredentials, false),
    keepPorts: bool(raw.keepPorts, false),
    ports: Array.isArray(raw.ports) ? (raw.ports as Array<[number, number]>) : [],
    domains: Array.isArray(raw.domains) ? (raw.domains as Array<[string, string]>) : [],
    dbServer: str(raw.dbServer),
    dbNames: Array.isArray(raw.dbNames) ? (raw.dbNames as Array<[string, string]>) : [],
    logo: str(raw.logo),
    mark: str(raw.mark),
    brandColors: (raw.brandColors as ColorRoleMap) ?? {},
    oldColors: (raw.oldColors as ColorRoleMap) ?? {},
    logoSlots: strArr(raw.logoSlots),
    keepImages: strArr(raw.keepImages),
    keepColors: bool(raw.keepColors, false),
    writeBrandKit: bool(raw.writeBrandKit, true),
    brandKitDir: str(raw.brandKitDir) || 'brand',
    skipBrand: bool(raw.skipBrand, false),
    verify: bool(raw.verify, false),
    verifyTimeout: typeof raw.verifyTimeout === 'number' ? raw.verifyTimeout : undefined,
  };
}

/** Selecting another project drops what belonged to the previous one. */
export function withSource(prev: WizardSettings, source: string, detectedName?: string): WizardSettings {
  const same = prev.source.replace(/[\\/]+$/, '').toLowerCase() === source.replace(/[\\/]+$/, '').toLowerCase();
  if (same) return { ...prev, source, oldName: prev.oldName || detectedName || '' };
  return { ...prev, source, oldName: detectedName ?? '', oldArabicName: '', aliases: [], oldColors: {}, logoSlots: [], keepImages: [] };
}

/** Look-alike spellings not accepted as aliases yet. */
export function openSuggestions(suggestions: AliasSuggestionView[] | undefined, aliases: readonly string[]): AliasSuggestionView[] {
  const known = new Set(aliases.map((a) => a.toLowerCase()));
  return (suggestions ?? []).filter((s) => !known.has(s.word.toLowerCase()));
}

export type ResultKind = 'success' | 'lookalikes' | 'review' | 'buildFailed' | 'withIssues';

/** "No leftovers" may only be claimed when no look-alike spelling stayed either. */
export function resultKind(report: RunReportView | null): ResultKind {
  const onlyBuilds = report?.totals?.leftovers === 0 && report.todo?.every((x) => !x.bad || x.key === 'todoBuild');
  if (onlyBuilds && report?.verification?.checks.some((c) => c.status === 'failed')) return 'buildFailed';
  if ((report?.exitCode ?? 1) !== 0 || (report?.totals?.leftovers ?? 0) > 0) return 'withIssues';
  if (report?.aliasSuggestions?.length) return 'lookalikes';
  return report?.todo?.length ? 'review' : 'success';
}

/** Brand part of a worker answer; null when the run had no brand stage, so an old preview never stays. */
export function toBrandPreview(result: {
  brand?: BrandPreviewState['brand'] | null;
  previews?: BrandPreviewState['previews'] | null;
}): BrandPreviewState | null {
  if (!result.brand) return null;
  const { primary, accent, neutral } = result.brand.palette;
  return { palette: { primary, accent, neutral }, brand: result.brand, previews: result.previews ?? undefined };
}
