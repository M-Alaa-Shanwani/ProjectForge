import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { Button, MessageBar, MessageBarBody, Tab, TabList } from '@fluentui/react-components';
import { ArrowRight16Regular, ArrowSync20Regular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { AliasSuggestions } from '../components/AliasSuggestions';
import { Empty, Stat, StepHeader, Working } from '../components/ui';
import { progressText } from '../lib/progressText';
import { folderName } from '../lib/validation';
import { useWizard } from '../state/WizardContext';
import { toBrandPreview, type RunReportView } from '../state/types';

type TabId = 'summary' | 'files' | 'config' | 'brand' | 'leftovers';

export function PreviewStep(): ReactElement {
  const { t } = useTranslation();
  const {
    dryRunReport,
    setDryRunReport,
    brandPreview,
    setBrandPreview,
    previewStale,
    clearPreviewStale,
    toDto,
    setError,
    busy,
    setBusy,
    progressLog,
    appendProgress,
    clearProgress,
  } = useWizard();
  const [tab, setTab] = useState<TabId>('summary');
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true);
    setBusy('dryRun');
    setError(null);
    clearProgress();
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
      const result = (await window.forge.dryRun(toDto())) as {
        type?: string;
        message?: string;
        report?: RunReportView;
        previews?: NonNullable<typeof brandPreview>['previews'];
        brand?: NonNullable<typeof brandPreview>['brand'];
      };
      if (result.type === 'error') throw new Error(result.message);
      setDryRunReport(result.report ?? null);
      setBrandPreview(toBrandPreview(result));
      clearPreviewStale();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      off();
      setLoading(false);
      setBusy(null);
    }
  }, [
    appendProgress,
    clearPreviewStale,
    clearProgress,
    setBrandPreview,
    setBusy,
    setDryRunReport,
    setError,
    toDto,
  ]);

  useEffect(() => {
    if ((!dryRunReport || previewStale) && busy === null) {
      void refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh on mount / when marked stale
  }, []);

  const report = dryRunReport;
  const files = (report?.rewrittenFiles ?? []).slice(0, 200);
  const configs = report?.configChanges ?? [];
  const leftovers = report?.leftovers ?? [];

  const slots = (brandPreview?.previews?.slots ?? []).filter((s) => s.after);
  const tabs: Array<{ id: TabId; label: string; count?: number; warn?: boolean }> = [
    { id: 'summary', label: t('preview.tabSummary') },
    { id: 'files', label: t('preview.tabFiles'), count: report?.rewrittenFiles?.length ?? 0 },
    { id: 'config', label: t('preview.tabConfig'), count: configs.length },
    { id: 'brand', label: t('preview.tabBrand'), count: slots.length },
    { id: 'leftovers', label: t('preview.tabLeftovers'), count: leftovers.length, warn: leftovers.length > 0 },
  ];

  return (
    <div className="step-panel step-panel-wide">
      <StepHeader
        title={t('preview.title')}
        lead={t('preview.lead')}
        action={
          <Button icon={<ArrowSync20Regular />} onClick={() => void refresh()} disabled={loading || busy !== null}>
            {t('preview.refresh')}
          </Button>
        }
      />

      {previewStale && !loading ? (
        <MessageBar intent="warning">
          <MessageBarBody>{t('preview.stale')}</MessageBarBody>
        </MessageBar>
      ) : null}

      {loading ? <Working text={progressText(t, progressLog[progressLog.length - 1]?.message) || t('preview.loading')} /> : null}

      {report && !loading ? (
        <div className="stack" style={{ gap: 18 }}>
          <AliasSuggestions suggestions={report.aliasSuggestions} />
          <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as TabId)}>
            {tabs.map((x) => (
              <Tab key={x.id} value={x.id} data-testid={`preview-tab-${x.id}`}>
                <span className="tab-label">
                  {x.label}
                  {x.count !== undefined ? <span className={`count ${x.warn ? 'warn' : ''}`}>{x.count}</span> : null}
                </span>
              </Tab>
            ))}
          </TabList>

          <div className="tab-body" key={tab}>
            {tab === 'summary' ? (
              <div className="stat-grid" data-testid="preview-summary">
                <Stat label={t('preview.files')} value={report.totals?.filesKept ?? 0} />
                <Stat label={t('preview.replacements')} value={report.totals?.replacements ?? 0} />
                <Stat label={t('preview.paths')} value={report.totals?.pathsRenamed ?? 0} />
                <Stat label={t('preview.rewritten')} value={report.totals?.rewritten ?? 0} />
                <Stat label={t('preview.tabLeftovers')} value={leftovers.length} tone={leftovers.length ? 'warn' : 'good'} />
              </div>
            ) : null}

            {tab === 'files' ? (
              files.length ? (
                <div className="stack">
                  <div className="table-wrap" data-testid="preview-files">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>{t('preview.colPath')}</th>
                          <th className="num">{t('preview.colHits')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {files.map((f) => (
                          <tr key={f.path}>
                            <td>{f.path}</td>
                            <td className="num">{f.replacements}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {(report.rewrittenFiles?.length ?? 0) > files.length ? (
                    <p className="muted">{t('preview.moreFiles', { shown: files.length, total: report.rewrittenFiles!.length })}</p>
                  ) : null}
                </div>
              ) : (
                <Empty text={t('preview.noFiles')} />
              )
            ) : null}

            {tab === 'config' ? (
              configs.length ? (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>{t('preview.colPath')}</th>
                        <th>{t('preview.colDetail')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {configs.slice(0, 200).map((c, i) => (
                        <tr key={`${c.path}-${i}`}>
                          <td>{c.path}</td>
                          <td>{c.note ?? c.location ?? c.kind ?? `${c.before ?? ''} → ${c.after ?? ''}`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty text={t('preview.empty')} />
              )
            ) : null}

            {tab === 'brand' ? (
              <div data-testid="preview-brand">
                {slots.length ? (
                  <div className="brand-compare">
                    {slots.map((s) => (
                      <div key={s.sourcePath} className="brand-compare-card">
                        <div className="brand-compare-imgs">
                          <figure>{s.before ? <img src={s.before} alt={t('preview.before')} loading="lazy" /> : null}</figure>
                          <ArrowRight16Regular aria-hidden="true" />
                          <figure>{s.after ? <img src={s.after} alt={t('preview.after')} loading="lazy" /> : null}</figure>
                        </div>
                        <small title={s.sourcePath}>
                          <bdi>{folderName(s.sourcePath)}</bdi>
                        </small>
                      </div>
                    ))}
                  </div>
                ) : (
                  <Empty text={t('preview.noBrand')} />
                )}
              </div>
            ) : null}

            {tab === 'leftovers' ? (
              leftovers.length ? (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>{t('preview.colPath')}</th>
                        <th>{t('preview.colMatch')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {leftovers.slice(0, 100).map((l, i) => (
                        <tr key={`${l.path}-${i}`}>
                          <td>{l.path}</td>
                          <td>{l.match ?? l.context ?? ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty text={t('preview.noLeftovers')} />
              )
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
