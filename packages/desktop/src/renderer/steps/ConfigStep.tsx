import type { ReactElement } from 'react';
import { Field, Input } from '@fluentui/react-components';
import { Database20Regular, Globe20Regular, PlugConnected20Regular, ShieldLock20Regular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { PairEditor } from '../components/PairEditor';
import { Panel, StepHeader, Toggle } from '../components/ui';
import { useWizard } from '../state/WizardContext';

export function ConfigStep(): ReactElement {
  const { t } = useTranslation();
  const { settings, setSettings } = useWizard();

  return (
    <div className="step-panel">
      <StepHeader title={t('config.title')} lead={t('config.lead')} />

      <Panel>
        <Toggle
          checked={settings.config}
          onChange={(config) => setSettings({ config })}
          label={t('config.enable')}
          hint={t('config.enableHint')}
          testId="config-enable"
        />
      </Panel>

      {settings.config ? (
        <>
          <Panel title={t('config.keepTitle')} icon={<ShieldLock20Regular />} hint={t('config.keepHint')}>
            <Toggle checked={settings.keepSecrets} onChange={(keepSecrets) => setSettings({ keepSecrets })} label={t('config.keepSecrets')} />
            <Toggle checked={settings.keepCredentials} onChange={(keepCredentials) => setSettings({ keepCredentials })} label={t('config.keepCredentials')} />
            <Toggle checked={settings.keepPorts} onChange={(keepPorts) => setSettings({ keepPorts })} label={t('config.keepPorts')} />
          </Panel>

          <Panel title={t('config.database')} icon={<Database20Regular />}>
            <div className="stack">
              <Field label={t('config.dbServer')}>
                <Input
                  dir="ltr"
                  value={settings.dbServer}
                  onChange={(_, d) => setSettings({ dbServer: d.value })}
                  placeholder="localhost"
                  data-testid="config-db-server"
                />
              </Field>
              <PairEditor
                label={t('config.dbNames')}
                pairs={settings.dbNames}
                placeholders={['Default', 'NovaDb']}
                onChange={(dbNames) => setSettings({ dbNames })}
              />
            </div>
          </Panel>

          <Panel title={t('config.domains')} icon={<Globe20Regular />}>
            <PairEditor
              label={t('config.domainsHint')}
              pairs={settings.domains}
              placeholders={['old.com', 'new.com']}
              onChange={(domains) => setSettings({ domains })}
            />
          </Panel>

          <Panel title={t('config.ports')} icon={<PlugConnected20Regular />}>
            <PairEditor
              label={t('config.portsHint')}
              pairs={settings.ports.map(([a, b]) => [String(a), String(b)])}
              placeholders={['44372', '44380']}
              valid={(v) => /^\d{1,5}$/.test(v) && Number(v) >= 1 && Number(v) <= 65535}
              onChange={(ports) => setSettings({ ports: ports.map(([a, b]) => [Number(a), Number(b)]) })}
            />
          </Panel>
        </>
      ) : null}
    </div>
  );
}
