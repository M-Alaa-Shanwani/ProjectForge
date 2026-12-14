import { useEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { Button, MessageBar, MessageBarBody } from '@fluentui/react-components';
import { ArrowRight24Regular, Flash24Filled, Stop20Regular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { Panel, StepHeader } from '../components/ui';
import { progressText } from '../lib/progressText';
import { useWizard } from '../state/WizardContext';
import { toBrandPreview, type ReportFilesView, type RunReportView } from '../state/types';

type RunStage = 'brand' | 'config' | 'planning' | 'writing' | 'verifying' | 'git' | 'checking';

function Elapsed(): ReactElement {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  const text = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return (
    <span className="muted" dir="ltr">
      {text}
    </span>
  );
}

export function RunStep({ onFinished }: { onFinished: () => void }): ReactElement {
  const { t } = useTranslation();
  const {
    settings,
    toDto,
    previewStale,
    dryRunReport,
    runReport,
    setRunReport,
    setReportFiles,
    setBrandPreview,
    progressLog,
    appendProgress,
    clearProgress,
    cleanupTarget,
    setCleanupTarget,
    busy,
    setBusy,
    setError,
  } = useWizard();
  const [confirmed, setConfirmed] = useState(false);
  const [running, setRunning] = useState(false);
  const [building, setBuilding] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [progressLog]);

  const last = progressLog[progressLog.length - 1];
  const ratio =
    last?.total && last.total > 0 && typeof last.current === 'number'
      ? Math.min(1, last.current / last.total)
      : undefined;

  const start = async (): Promise<void> => {
    if (previewStale || !dryRunReport) {
      setError(t('run.needPreview'));
      return;
    }
    setConfirmed(true);
    setRunning(true);
    setBusy('run');
    setError(null);
    clearProgress();
    setCleanupTarget(null);
    const off = window.forge.onProgress((p) => {
      appendProgress({
        at: new Date().toISOString(),
        message: p.message,
        stage: p.stage,
        current: p.current,
        total: p.total,
      });
    });
    try {
      const result = (await window.forge.run(toDto())) as {
        type?: string;
        message?: string;
        cancelled?: boolean;
        report?: RunReportView;
        reportFiles?: ReportFilesView;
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
        brand?: RunReportView['brand'];
      };
      if (result.cancelled) {
        setError(t('run.cancelled'));
        return;
      }
      if (result.type === 'error') throw new Error(result.message);
      setRunReport(result.report ?? null);
      setReportFiles(result.reportFiles ?? null);
      setBrandPreview(toBrandPreview(result));
      if (settings.verify) {
        // The project is complete: whatever happens to the builds, it stays and its result is shown.
        setBuilding(true);
        try {
          const built = (await window.forge.verify()) as {
            type?: string;
            message?: string;
            cancelled?: boolean;
            report?: RunReportView;
            reportFiles?: ReportFilesView;
          };
          if (built.type === 'error') setError(built.message ?? '');
          else if (built.cancelled) setError(t('run.buildsCancelled'));
          else {
            setRunReport(built.report ?? null);
            setReportFiles(built.reportFiles ?? null);
          }
        } catch (e) {
          setError((e as Error).message);
        }
      }
      onFinished();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      off();
      setBuilding(false);
      setRunning(false);
      setBusy(null);
    }
  };

  const cancel = async (): Promise<void> => {
    const res = await window.forge.cancel();
    if (res.canCleanup && res.target) setCleanupTarget(res.target);
    if (building) return; // start() goes on to the result
    setError(t('run.cancelled'));
    setRunning(false);
    setBusy(null);
  };

  const cleanup = async (): Promise<void> => {
    if (!cleanupTarget) return;
    try {
      await window.forge.cleanupTarget(cleanupTarget);
      setCleanupTarget(null);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const stages: RunStage[] = [
    ...(settings.skipBrand || !(settings.logo || settings.brandColors.primary) ? [] : (['brand'] as const)),
    ...(settings.config ? (['config'] as const) : []),
    'planning',
    'writing',
    'verifying',
    ...(settings.git ? (['git'] as const) : []),
    ...(settings.verify ? (['checking'] as const) : []),
  ];
  // Planning runs twice with the config stage: the bar never goes back.
  const reached = Math.max(0, ...progressLog.map((l) => stages.indexOf(l.stage as RunStage)));

  return (
    <div className="step-panel">
      <StepHeader title={t('run.title')} lead={t('run.lead')} />

      {previewStale ? (
        <MessageBar intent="warning">
          <MessageBarBody>{t('run.needPreview')}</MessageBarBody>
        </MessageBar>
      ) : null}

      <Panel>
        <div className="route">
          <div>
            <b>{settings.oldName}</b>
            <small title={settings.source}>
              <bdi>{settings.source}</bdi>
            </small>
          </div>
          <ArrowRight24Regular aria-hidden="true" />
          <div>
            <b>
              {settings.newName}
              {settings.newArabicName ? <bdi> · {settings.newArabicName}</bdi> : null}
            </b>
            <small title={settings.target}>
              <bdi>{settings.target}</bdi>
            </small>
          </div>
        </div>
      </Panel>

      <div className="row">
        <Button
          className="start-button"
          size="large"
          icon={<Flash24Filled />}
          onClick={() => void start()}
          disabled={running || previewStale || !dryRunReport || busy !== null}
          data-testid="run-start"
        >
          {running ? t('run.running') : t('run.start')}
        </Button>
        <Button size="large" icon={<Stop20Regular />} onClick={() => void cancel()} disabled={!running} data-testid="run-cancel">
          {t(building ? 'run.cancelBuilds' : 'run.cancel')}
        </Button>
        {running ? <Elapsed /> : null}
      </div>

      {cleanupTarget && !running ? (
        <MessageBar intent="info" layout="multiline">
          <MessageBarBody>
            {t('result.cleanupOffer')} <bdi>{cleanupTarget}</bdi>{' '}
            <Button size="small" onClick={() => void cleanup()} data-testid="run-cleanup">
              {t('result.cleanup')}
            </Button>
          </MessageBarBody>
        </MessageBar>
      ) : null}

      {confirmed ? (
        <Panel>
          <div className="stack">
            <div className="stages">
              {stages.map((id, i) => {
                const active = running && i === reached;
                const done = i < reached || (!running && runReport !== null);
                const known = active && typeof ratio === 'number' && last?.stage === id;
                return (
                  <div
                    key={id}
                    className={['stage', active ? 'active' : '', done ? 'done' : '', active && !known ? 'unknown' : ''].filter(Boolean).join(' ')}
                    style={{ '--p': done ? 1 : known ? ratio : 0 } as CSSProperties}
                  >
                    <i />
                    <span>{t(`stages.${id}`)}</span>
                  </div>
                );
              })}
            </div>
            <p className="muted" role="status">
              {progressText(t, last?.message) || t('run.waiting')}
            </p>
            <details>
              <summary>{t('run.log')}</summary>
              <div className="progress-log" ref={logRef} data-testid="run-log">
                {progressLog.map((line, i) => (
                  <div key={`${line.at}-${i}`}>
                    [{line.stage ?? '…'}] {line.message}
                  </div>
                ))}
              </div>
            </details>
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
