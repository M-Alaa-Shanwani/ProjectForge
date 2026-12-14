import { useCallback, useEffect, useState, type DragEvent, type ReactElement } from 'react';
import { Button, Spinner } from '@fluentui/react-components';
import { Folder24Filled, History20Regular, Search20Regular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { Chip, Panel, Stat, StepHeader } from '../components/ui';
import { folderName, formatBytes } from '../lib/validation';
import { useWizard } from '../state/WizardContext';
import { withSource, type NameCandidate, type QuickStatsView } from '../state/types';

export function SourceStep(): ReactElement {
  const { t } = useTranslation();
  const {
    settings,
    setSettings,
    stats,
    setStats,
    setScan,
    candidates,
    setCandidates,
    loadingSource,
    setLoadingSource,
    recent,
    setRecent,
    setError,
  } = useWizard();

  const [over, setOver] = useState(false);

  useEffect(() => {
    void window.forge?.getRecent?.().then(setRecent).catch(() => undefined);
  }, [setRecent]);

  const loadSource = useCallback(
    async (path: string) => {
      if (!path) return;
      setLoadingSource(true);
      setError(null);
      try {
        const [statsRes, namesRes] = await Promise.all([
          window.forge.quickStats(path),
          window.forge.detectNames(path),
        ]);
        const statsPayload = statsRes as { stats?: QuickStatsView; type?: string; message?: string };
        const namesPayload = namesRes as { names?: NameCandidate[]; type?: string; message?: string };
        if (statsPayload.type === 'error') throw new Error(statsPayload.message);
        if (namesPayload.type === 'error') throw new Error(namesPayload.message);
        setStats(statsPayload.stats ?? null);
        const names = namesPayload.names ?? [];
        setCandidates(names);
        setSettings((prev) => withSource(prev, path, names[0]?.name));
        setScan(null);
        await window.forge.addRecent(path);
        setRecent(await window.forge.getRecent());
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoadingSource(false);
      }
    },
    [setCandidates, setError, setLoadingSource, setRecent, setScan, setSettings, setStats],
  );

  const pick = async (): Promise<void> => {
    const path = await window.forge.pickFolder({ title: t('source.pickTitle') });
    if (path) await loadSource(path);
  };

  const onDrop = async (e: DragEvent): Promise<void> => {
    e.preventDefault();
    setOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const path = window.forge.getPathForFile?.(file) ?? (file as File & { path?: string }).path;
    if (path) await loadSource(path);
  };

  return (
    <div className="step-panel">
      <StepHeader title={t('source.title')} lead={t('source.lead')} />

      <div
        className={['drop-zone', over ? 'over' : '', settings.source ? 'chosen' : ''].filter(Boolean).join(' ')}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => void onDrop(e)}
        data-testid="source-drop"
      >
        <svg className="folder-art" viewBox="0 0 132 96" aria-hidden="true">
          <path className="back" d="M10 18a10 10 0 0 1 10-10h28l12 12h52a10 10 0 0 1 10 10v50a10 10 0 0 1-10 10H20a10 10 0 0 1-10-10z" />
          <rect className="paper" x="28" y="26" width="76" height="46" rx="6" />
          <path className="front" d="M4 46a8 8 0 0 1 8-8h108a8 8 0 0 1 8 9l-6 36a9 9 0 0 1-9 8H19a9 9 0 0 1-9-8z" />
        </svg>
        <div>
          {settings.source ? (
            <>
              <strong>{settings.oldName || folderName(settings.source)}</strong>
              <span className="muted">
                <bdi>{settings.source}</bdi>
              </span>
            </>
          ) : (
            <strong>{t('source.dropHint')}</strong>
          )}
        </div>
        {loadingSource ? (
          <Spinner size="tiny" label={t('source.loading')} />
        ) : (
          <Button appearance={settings.source ? 'secondary' : 'primary'} size="large" onClick={() => void pick()} data-testid="source-pick">
            {settings.source ? t('source.change') : t('source.browse')}
          </Button>
        )}
      </div>

      {stats ? (
        <div className="stat-grid">
          <Stat label={t('source.files')} value={stats.fileCount} />
          <Stat label={t('source.folders')} value={stats.folderCount} />
          <Stat label={t('source.size')} text={formatBytes(stats.totalBytes)} />
        </div>
      ) : null}

      {stats || candidates.length ? (
        <Panel title={t('source.detectedNames')} icon={<Search20Regular />} hint={t('source.detectedHint')}>
          <div className="stack">
            <div className="chips">
              {candidates.map((c) => (
                <button
                  key={c.name}
                  type="button"
                  dir="ltr"
                  className={`name-pick ${settings.oldName === c.name ? 'on' : ''}`}
                  aria-pressed={settings.oldName === c.name}
                  onClick={() => setSettings({ oldName: c.name })}
                  data-testid={`name-chip-${c.name}`}
                >
                  {c.name}
                </button>
              ))}
            </div>
            {stats ? (
              <div className="chips">
                {stats.stacks?.length ? (
                  stats.stacks.map((stack) => <Chip key={stack} text={stack} />)
                ) : (
                  <>
                    {stats.hints.hasAngular ? <Chip text={t('source.hintAngular')} /> : null}
                    {stats.hints.hasSolution ? <Chip text={t('source.hintSolution')} /> : null}
                    {stats.hints.hasPackageJson ? <Chip text="package.json" /> : null}
                  </>
                )}
              </div>
            ) : null}
          </div>
        </Panel>
      ) : null}

      {recent.length ? (
        <Panel title={t('source.recent')} icon={<History20Regular />}>
          <ul className="recent-list">
            {recent.slice(0, 6).map((r) => (
              <li key={r.path}>
                <button type="button" disabled={loadingSource} onClick={() => void loadSource(r.path)}>
                  <Folder24Filled />
                  <span>
                    <b>{folderName(r.path)}</b>
                    <small>
                      <bdi>{r.path}</bdi>
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}
