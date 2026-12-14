import { useState, type ReactElement } from 'react';
import { Button, Field, Input, MessageBar, MessageBarBody } from '@fluentui/react-components';
import { BranchFork20Regular, Filter20Regular, FolderArrowRight20Regular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { Chip, Panel, StepHeader, Toggle } from '../components/ui';
import { suggestTarget, targetInsideSource } from '../lib/validation';
import { useWizard } from '../state/WizardContext';

const DEFAULT_EXCLUDES = [
  '.git', '.vs', '.idea', '.vscode', 'node_modules', 'vendor',
  'bin', 'obj', 'dist', 'build', 'out', 'target', '.venv', 'venv',
  '__pycache__', '.angular', '.next', '.nuxt', 'coverage', 'Logs',
];

function GlobInput(props: { draft: string; setDraft: (v: string) => void; add: () => void; label: string; placeholder: string }): ReactElement {
  return (
    <div className="row">
      <Input
        className="grow"
        dir="ltr"
        value={props.draft}
        placeholder={props.placeholder}
        onChange={(_, d) => props.setDraft(d.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.ctrlKey) {
            e.preventDefault();
            props.add();
          }
        }}
      />
      <Button onClick={props.add} disabled={!props.draft.trim()}>
        {props.label}
      </Button>
    </div>
  );
}

export function TargetStep(): ReactElement {
  const { t } = useTranslation();
  const { settings, setSettings } = useWizard();
  const [excludeDraft, setExcludeDraft] = useState('');
  const [includeDraft, setIncludeDraft] = useState('');

  const suggestion = suggestTarget(settings.source, settings.newName);
  const inside = targetInsideSource(settings.source, settings.target);

  const pick = async (): Promise<void> => {
    const path = await window.forge.pickFolder({ title: t('target.pickTitle') });
    if (path) setSettings({ target: path });
  };

  const addExclude = (): void => {
    const v = excludeDraft.trim();
    if (!v) return;
    if (!settings.exclude.includes(v)) setSettings({ exclude: [...settings.exclude, v] });
    setExcludeDraft('');
  };

  const addInclude = (): void => {
    const v = includeDraft.trim();
    if (!v) return;
    if (!settings.include.includes(v)) setSettings({ include: [...settings.include, v] });
    setIncludeDraft('');
  };

  return (
    <div className="step-panel">
      <StepHeader title={t('target.title')} lead={t('target.lead')} />

      <Panel title={t('target.path')} icon={<FolderArrowRight20Regular />}>
        <div className="stack">
          <div className="row">
            <Input
              className="grow"
              size="large"
              dir="ltr"
              aria-label={t('target.path')}
              value={settings.target}
              onChange={(_, d) => setSettings({ target: d.value })}
              data-testid="target-path"
            />
            <Button size="large" onClick={() => void pick()}>
              {t('target.browse')}
            </Button>
          </div>
          {suggestion && suggestion !== settings.target ? (
            <div className="row">
              <span className="muted">{t('target.suggested')}</span>
              <button type="button" className="name-pick" dir="ltr" onClick={() => setSettings({ target: suggestion })} data-testid="target-suggest">
                {suggestion}
              </button>
            </div>
          ) : null}
          {inside ? (
            <MessageBar intent="error" role="alert">
              <MessageBarBody>{t('errors.target_inside_source')}</MessageBarBody>
            </MessageBar>
          ) : null}
        </div>
      </Panel>

      <Panel title={t('target.optionsTitle')} icon={<BranchFork20Regular />}>
        <Toggle checked={settings.git} onChange={(git) => setSettings({ git })} label={t('target.git')} hint={t('target.gitHint')} />
        <Toggle checked={settings.overwrite} onChange={(overwrite) => setSettings({ overwrite })} label={t('target.overwrite')} />
        {settings.overwrite ? <p className="notice">{t('target.overwriteWarn')}</p> : null}
        <Toggle checked={settings.verify} onChange={(verify) => setSettings({ verify })} label={t('target.verify')} hint={t('target.verifyHint')} testId="target-verify" />
      </Panel>

      <Panel title={t('target.defaults')} icon={<Filter20Regular />} hint={t('target.defaultsHint')}>
        <div className="stack">
          <div className="chips">
            {DEFAULT_EXCLUDES.map((x) => (
              <Chip key={x} text={x} />
            ))}
          </div>
          <div className="form-grid">
            <Field label={t('target.exclude')}>
              <GlobInput draft={excludeDraft} setDraft={setExcludeDraft} add={addExclude} label={t('target.add')} placeholder="**/uploads/**" />
              <div className="chips" style={{ marginTop: 8 }}>
                {settings.exclude.map((x) => (
                  <Chip key={x} text={x} removeLabel={t('config.remove')} onRemove={() => setSettings({ exclude: settings.exclude.filter((y) => y !== x) })} />
                ))}
              </div>
            </Field>
            <Field label={t('target.include')}>
              <GlobInput draft={includeDraft} setDraft={setIncludeDraft} add={addInclude} label={t('target.add')} placeholder="**/dist/keep/**" />
              <div className="chips" style={{ marginTop: 8 }}>
                {settings.include.map((x) => (
                  <Chip key={x} text={x} removeLabel={t('config.remove')} onRemove={() => setSettings({ include: settings.include.filter((y) => y !== x) })} />
                ))}
              </div>
            </Field>
          </div>
        </div>
      </Panel>
    </div>
  );
}
