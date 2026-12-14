import { type CSSProperties, type ReactElement } from 'react';
import { Button } from '@fluentui/react-components';
import { Add20Regular, CheckmarkCircle20Regular, TaskListSquareLtr20Regular, Wrench20Regular, DocumentText20Regular, FolderOpen20Regular, Save20Regular, Warning20Regular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { Panel, Stat, StepHeader } from '../components/ui';
import { emptySettings, resultKind } from '../state/types';
import { AliasSuggestions } from '../components/AliasSuggestions';
import { useWizard } from '../state/WizardContext';

const SPARKS = Array.from({ length: 14 }, (_, i) => {
  const angle = (i / 14) * Math.PI * 2;
  const reach = 70 + (i % 3) * 26;
  const colour = ['var(--coral)', 'var(--brand)', 'var(--good)'][i % 3]!;
  return [Math.round(Math.cos(angle) * reach), Math.round(Math.sin(angle) * reach), colour] as const;
});

export function ResultStep({ onNewProject }: { onNewProject: () => void }): ReactElement {
  const { t } = useTranslation();
  const {
    settings,
    runReport,
    reportFiles,
    setCleanupTarget,
    replaceSettings,
    setDryRunReport,
    setRunReport,
    setReportFiles,
    setBrandPreview,
    setStats,
    setScan,
    setCandidates,
    toDto,
  } = useWizard();

  const leftovers = runReport?.totals?.leftovers ?? 0;
  const kind = resultKind(runReport);
  const todo = runReport?.todo ?? [];
  const checks = runReport?.verification?.checks ?? [];

  const openTarget = async (): Promise<void> => {
    if (settings.target) await window.forge.openPath(settings.target);
  };

  const openReport = async (): Promise<void> => {
    const path = reportFiles?.html ?? reportFiles?.markdown ?? reportFiles?.json;
    if (path) await window.forge.openPath(path);
  };

  const saveProfile = async (): Promise<void> => {
    await window.forge.saveProfile(toDto());
  };

  const reset = (): void => {
    replaceSettings(emptySettings());
    setDryRunReport(null);
    setRunReport(null);
    setReportFiles(null);
    setBrandPreview(null);
    setStats(null);
    setScan(null);
    setCandidates([]);
    setCleanupTarget(null);
    onNewProject();
  };

  return (
    <div className="step-panel">
      <StepHeader title={t('result.title')} lead={t('result.lead')} />

      <div className={`verdict ${kind}`} data-testid="result-banner" role="status">
        <svg className="seal" viewBox="0 0 76 76" aria-hidden="true">
          <circle cx="38" cy="38" r="32" transform="rotate(-90 38 38)" />
          <path d={kind === 'success' ? 'M24 39l10 10 19-21' : 'M38 22v20M38 53v.5'} />
        </svg>
        <div>
          <h2>{t(`result.${kind}`)}</h2>
          <p>{settings.target}</p>
        </div>
        {kind === 'success' ? (
          <div className="sparks" aria-hidden="true">
            {SPARKS.map(([x, y, c], i) => (
              <i key={i} style={{ '--x': `${x}px`, '--y': `${y}px`, '--c': c } as CSSProperties} />
            ))}
          </div>
        ) : null}
      </div>

      <div className="stat-grid">
        <Stat label={t('result.replacements')} value={runReport?.totals?.replacements ?? 0} />
        <Stat label={t('result.paths')} value={runReport?.totals?.pathsRenamed ?? 0} />
        <Stat label={t('result.leftovers')} value={leftovers} tone={leftovers ? 'warn' : 'good'} testId="result-leftovers" />
        <Stat label={t('result.duration')} text={`${(((runReport?.durationMs ?? 0) / 1000) || 0).toFixed(1)}s`} />
      </div>

      <div className="row">
        <Button appearance="primary" size="large" icon={<FolderOpen20Regular />} onClick={() => void openTarget()} disabled={!settings.target}>
          {t('result.openTarget')}
        </Button>
        <Button size="large" icon={<DocumentText20Regular />} onClick={() => void openReport()} disabled={!reportFiles}>
          {t('result.openReport')}
        </Button>
        <Button size="large" icon={<Save20Regular />} onClick={() => void saveProfile()}>
          {t('result.saveProfile')}
        </Button>
        <Button size="large" appearance="subtle" icon={<Add20Regular />} onClick={reset} data-testid="result-new">
          {t('result.newProject')}
        </Button>
      </div>

      {todo.length ? (
        <Panel title={t('result.todo')} icon={<TaskListSquareLtr20Regular />} hint={t('result.todoHint')} testId="result-todo">
          <ul className="todo-list">
            {todo.map((x) => (
              <li key={x.key} className={x.bad ? 'bad' : ''}>
                <b>{x.count}</b>
                {t(`todo.${x.key}`)}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {checks.length ? (
        <Panel title={t('result.builds')} icon={<Wrench20Regular />} testId="result-builds">
          <ul className="check-list">
            {checks.map((c) => (
              <li key={c.id}>
                <span className={`check-state ${c.status}`}>
                  {c.status === 'passed' ? <CheckmarkCircle20Regular /> : <Warning20Regular />}
                  {t(`checkStatus.${c.status}`)}
                </span>
                <span className="check-what" dir="ltr">
                  <b>{c.project}</b>
                  <code>{c.command}</code>
                  {c.reason || c.note ? <small>{c.reason ?? c.note}</small> : null}
                  {c.status === 'failed' && c.errors?.length ? <small>{c.errors[0]}</small> : null}
                </span>
                <span className="muted" dir="ltr">
                  {c.durationMs ? `${(c.durationMs / 1000).toFixed(1)}s` : ''}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <AliasSuggestions suggestions={runReport?.aliasSuggestions} readOnly />

      {(runReport?.warnings?.length ?? 0) > 0 ? (
        <Panel title={t('result.warnings')} icon={<Warning20Regular />}>
          <ul className="warnings">
            {runReport!.warnings!.slice(0, 8).map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}
