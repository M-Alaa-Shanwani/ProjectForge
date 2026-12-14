import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  emptySettings,
  fromCloneSettingsDto,
  toCloneSettingsDto,
  type BrandPreviewState,
  type NameCandidate,
  type ProgressLine,
  type ReportFilesView,
  type QuickStatsView,
  type RunReportView,
  type ScanSummary,
  type WizardSettings,
} from './types';

interface RecentProject {
  path: string;
  name?: string;
  openedAt: string;
}

interface WizardContextValue {
  settings: WizardSettings;
  setSettings: (patch: Partial<WizardSettings> | ((prev: WizardSettings) => WizardSettings)) => void;
  replaceSettings: (next: WizardSettings) => void;
  stats: QuickStatsView | null;
  setStats: (s: QuickStatsView | null) => void;
  candidates: NameCandidate[];
  setCandidates: (c: NameCandidate[]) => void;
  scan: ScanSummary | null;
  setScan: (s: ScanSummary | null) => void;
  brandPreview: BrandPreviewState | null;
  setBrandPreview: (b: BrandPreviewState | null) => void;
  dryRunReport: RunReportView | null;
  setDryRunReport: (r: RunReportView | null) => void;
  runReport: RunReportView | null;
  setRunReport: (r: RunReportView | null) => void;
  reportFiles: ReportFilesView | null;
  setReportFiles: (f: ReportFilesView | null) => void;
  progressLog: ProgressLine[];
  appendProgress: (line: ProgressLine) => void;
  clearProgress: () => void;
  cleanupTarget: string | null;
  setCleanupTarget: (p: string | null) => void;
  scanning: boolean;
  setScanning: (v: boolean) => void;
  loadingSource: boolean;
  setLoadingSource: (v: boolean) => void;
  recent: RecentProject[];
  setRecent: (r: RecentProject[]) => void;
  previewStale: boolean;
  markPreviewStale: () => void;
  clearPreviewStale: () => void;
  busy: string | null;
  setBusy: (v: string | null) => void;
  error: string | null;
  setError: (v: string | null) => void;
  toDto: () => Record<string, unknown>;
  loadDto: (raw: Record<string, unknown>) => void;
}

const WizardContext = createContext<WizardContextValue | null>(null);

export function WizardProvider({ children }: { children: ReactNode }): ReactElement {
  const [settings, setSettingsState] = useState<WizardSettings>(emptySettings);
  const [stats, setStats] = useState<QuickStatsView | null>(null);
  const [candidates, setCandidates] = useState<NameCandidate[]>([]);
  const [scan, setScan] = useState<ScanSummary | null>(null);
  const [brandPreview, setBrandPreview] = useState<BrandPreviewState | null>(null);
  const [dryRunReport, setDryRunReport] = useState<RunReportView | null>(null);
  const [runReport, setRunReport] = useState<RunReportView | null>(null);
  const [reportFiles, setReportFiles] = useState<ReportFilesView | null>(null);
  const [progressLog, setProgressLog] = useState<ProgressLine[]>([]);
  const [cleanupTarget, setCleanupTarget] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [loadingSource, setLoadingSource] = useState(false);
  const [recent, setRecent] = useState<RecentProject[]>([]);
  const [previewStale, setPreviewStale] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const setSettings = useCallback(
    (patch: Partial<WizardSettings> | ((prev: WizardSettings) => WizardSettings)) => {
      setSettingsState((prev) => {
        const next = typeof patch === 'function' ? patch(prev) : { ...prev, ...patch };
        return next;
      });
      setPreviewStale(true);
      setError(null);
      // The last run no longer describes these settings.
      setRunReport(null);
      setReportFiles(null);
    },
    [],
  );

  const replaceSettings = useCallback((next: WizardSettings) => {
    setSettingsState(next);
    setPreviewStale(true);
    setCleanupTarget(null);
  }, []);

  const value = useMemo<WizardContextValue>(
    () => ({
      settings,
      setSettings,
      replaceSettings,
      stats,
      setStats,
      candidates,
      setCandidates,
      scan,
      setScan,
      brandPreview,
      setBrandPreview,
      dryRunReport,
      setDryRunReport,
      runReport,
      setRunReport,
      reportFiles,
      setReportFiles,
      progressLog,
      appendProgress: (line) => setProgressLog((prev) => [...prev.slice(-400), line]),
      clearProgress: () => setProgressLog([]),
      cleanupTarget,
      setCleanupTarget,
      scanning,
      setScanning,
      loadingSource,
      setLoadingSource,
      recent,
      setRecent,
      previewStale,
      markPreviewStale: () => setPreviewStale(true),
      clearPreviewStale: () => setPreviewStale(false),
      busy,
      setBusy,
      error,
      setError,
      toDto: () => toCloneSettingsDto(settings),
      loadDto: (raw) => {
        replaceSettings(fromCloneSettingsDto(raw));
        setStats(null);
        setScan(null);
        setBrandPreview(null);
        setDryRunReport(null);
        setRunReport(null);
        setReportFiles(null);
        setCandidates([]);
      },
    }),
    [
      settings,
      setSettings,
      replaceSettings,
      stats,
      candidates,
      scan,
      brandPreview,
      dryRunReport,
      runReport,
      reportFiles,
      progressLog,
      cleanupTarget,
      scanning,
      loadingSource,
      recent,
      previewStale,
      busy,
      error,
    ],
  );

  return <WizardContext.Provider value={value}>{children}</WizardContext.Provider>;
}

export function useWizard(): WizardContextValue {
  const ctx = useContext(WizardContext);
  if (!ctx) throw new Error('useWizard outside provider');
  return ctx;
}
