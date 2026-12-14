import { useState, type KeyboardEvent, type ReactElement } from 'react';
import { Button, Field, Input, MessageBar, MessageBarBody } from '@fluentui/react-components';
import { Add16Regular, ArrowRight20Regular, Search20Regular, TextCaseTitle20Regular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { Chip, Panel, Stat, StepHeader, Toggle, Working } from '../components/ui';
import { previewNameForms } from '../lib/validation';
import { AliasSuggestions } from '../components/AliasSuggestions';
import { useWizard } from '../state/WizardContext';
import type { ScanSummary } from '../state/types';

export function NamesStep(): ReactElement {
  const { t } = useTranslation();
  const {
    settings,
    setSettings,
    scan,
    setScan,
    scanning,
    setScanning,
    setError,
    busy,
    setBusy,
    toDto,
  } = useWizard();
  const [aliasDraft, setAliasDraft] = useState('');

  const oldForms = previewNameForms(settings.oldName);
  const newForms = previewNameForms(settings.newName);

  const addAlias = (): void => {
    const value = aliasDraft.trim();
    if (!value) return;
    if (settings.aliases.some((a) => a.toLowerCase() === value.toLowerCase())) {
      setAliasDraft('');
      return;
    }
    setSettings({ aliases: [...settings.aliases, value] });
    setAliasDraft('');
  };

  const onAliasKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addAlias();
    }
  };

  const runScan = async (): Promise<void> => {
    setScanning(true);
    setBusy('scan'); // the worker does one thing at a time
    setError(null);
    try {
      const result = (await window.forge.scan(toDto())) as {
        type?: string;
        message?: string;
        report?: ScanSummary;
      };
      if (result.type === 'error') throw new Error(result.message);
      setScan(result.report ?? null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setScanning(false);
      setBusy(null);
    }
  };

  return (
    <div className="step-panel">
      <StepHeader title={t('names.title')} lead={t('names.lead')} />

      <Panel>
        <div className="recast">
          <Field label={t('names.oldName')} required>
            <Input size="large" dir="ltr" value={settings.oldName} onChange={(_, d) => setSettings({ oldName: d.value })} data-testid="old-name" />
          </Field>
          <span className="recast-arrow" aria-hidden="true">
            <ArrowRight20Regular className="flip" />
          </span>
          <Field label={t('names.newName')} required>
            <Input
              size="large"
              dir="ltr"
              value={settings.newName}
              onChange={(_, d) => setSettings({ newName: d.value })}
              placeholder="Nova"
              data-testid="new-name"
            />
          </Field>
          <Field label={t('names.oldArabic')}>
            <Input size="large" dir="rtl" value={settings.oldArabicName} onChange={(_, d) => setSettings({ oldArabicName: d.value })} data-testid="old-arabic" />
          </Field>
          <span className="recast-arrow" aria-hidden="true">
            <ArrowRight20Regular className="flip" />
          </span>
          <Field label={t('names.newArabic')}>
            <Input
              size="large"
              dir="rtl"
              value={settings.newArabicName}
              onChange={(_, d) => setSettings({ newArabicName: d.value })}
              placeholder="نوفا"
              data-testid="new-arabic"
            />
          </Field>
        </div>
        <div style={{ marginTop: 12 }}>
          <Toggle
            checked={settings.wholeWord}
            onChange={(wholeWord) => setSettings({ wholeWord })}
            label={t('names.wholeWord')}
            hint={t('names.wholeWordHint')}
            testId="names-whole-word"
          />
        </div>
        {settings.oldName.trim().length > 0 && settings.oldName.trim().length <= 4 && !settings.wholeWord ? (
          <MessageBar intent="warning" style={{ marginTop: 10 }}>
            <MessageBarBody>{t('names.shortNameWarn', { word: settings.oldName.trim() })}</MessageBarBody>
          </MessageBar>
        ) : null}
      </Panel>

      {oldForms.length ? (
        <Panel title={t('names.formsTitle')} icon={<TextCaseTitle20Regular />} hint={t('names.formsHint')}>
          <table className="forms">
            <tbody>
              {oldForms.map((f, i) => (
                <tr key={f.kind}>
                  <td>{f.kind}</td>
                  <td className={newForms[i] ? 'old' : ''}>{f.value}</td>
                  <td className="new">{newForms[i]?.value ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      ) : null}

      <Panel
        title={t('names.scanTitle')}
        icon={<Search20Regular />}
        hint={t('names.scanHint')}
      >
        <div className="stack">
          {scanning ? (
            <Working text={t('names.scanning')} />
          ) : (
            <div className="row">
              <Button onClick={() => void runScan()} disabled={busy !== null || !settings.source} data-testid="names-scan">
                {t('names.scan')}
              </Button>
            </div>
          )}
          {scan && !scanning ? (
            <div data-testid="scan-summary" className="stack">
              <div className="stat-grid">
                <Stat label={t('preview.replacements')} value={scan.totals?.replacements ?? 0} />
                <Stat label={t('names.scanPaths')} value={scan.totals?.pathsRenamed ?? 0} />
                <Stat label={t('preview.files')} value={scan.totals?.filesKept ?? 0} />
              </div>
              <AliasSuggestions suggestions={scan.aliasSuggestions} />
            </div>
          ) : null}
        </div>
        <div style={{ marginTop: 12 }}>
          <Toggle
            checked={settings.wholeWord}
            onChange={(wholeWord) => setSettings({ wholeWord })}
            label={t('names.wholeWord')}
            hint={t('names.wholeWordHint')}
            testId="names-whole-word"
          />
        </div>
        {settings.oldName.trim().length > 0 && settings.oldName.trim().length <= 4 && !settings.wholeWord ? (
          <MessageBar intent="warning" style={{ marginTop: 10 }}>
            <MessageBarBody>{t('names.shortNameWarn', { word: settings.oldName.trim() })}</MessageBarBody>
          </MessageBar>
        ) : null}
      </Panel>

      <Panel title={t('names.aliases')} hint={t('names.aliasHint')} icon={<Add16Regular />}>
        <div className="row">
          <Input
            className="grow"
            dir="ltr"
            value={aliasDraft}
            onChange={(_, d) => setAliasDraft(d.value)}
            onKeyDown={onAliasKey}
            placeholder={t('names.aliasPlaceholder')}
            data-testid="alias-input"
          />
          <Button onClick={addAlias} disabled={!aliasDraft.trim()} data-testid="alias-add">
            {t('names.addAlias')}
          </Button>
        </div>
        {settings.aliases.length ? (
          <div className="chips" style={{ marginTop: 12 }}>
            {settings.aliases.map((a) => (
              <Chip
                key={a}
                text={a}
                removeLabel={t('config.remove')}
                onRemove={() => setSettings({ aliases: settings.aliases.filter((x) => x !== a) })}
                testId={`alias-tag-${a}`}
              />
            ))}
          </div>
        ) : null}
      </Panel>
    </div>
  );
}
