import type { ReactElement } from 'react';
import { Checkmark16Filled } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { folderName, isHex, toHash } from '../lib/validation';
import { useWizard } from '../state/WizardContext';
import { STEP_IDS, type StepId, type StepState } from '../steps';

/** The project as it will come out: follows every answer of the wizard. */
function ProjectCard(): ReactElement {
  const { t } = useTranslation();
  const { settings, brandPreview } = useWizard();
  const palette = (['primary', 'accent', 'neutral'] as const)
    .map((role) => settings.brandColors[role] || brandPreview?.palette?.[role] || '')
    .filter(isHex);
  const oldName = settings.oldName || folderName(settings.source);

  return (
    <div className="project-card">
      <div className="project-names">
        <span className={`project-old ${settings.newName ? 'struck' : ''}`}>{oldName || '—'}</span>
        <span key={settings.newName ? 'set' : 'unset'} className={`project-new ${settings.newName ? '' : 'waiting'}`}>
          {settings.newName || t('card.newName')}
        </span>
      </div>
      {settings.newArabicName ? <div className="project-arabic">{settings.newArabicName}</div> : null}
      {!settings.skipBrand && palette.length ? (
        <div className="project-palette">
          {palette.map((c, i) => (
            <span key={i} style={{ background: toHash(c) }} />
          ))}
        </div>
      ) : null}
      {settings.target ? (
        <div className="project-target" title={settings.target}>
          <bdi>{settings.target}</bdi>
        </div>
      ) : null}
    </div>
  );
}

export function StepRail(props: {
  current: StepId;
  states: Record<StepId, StepState>;
  disabled: boolean;
  onGo: (id: StepId) => void;
}): ReactElement {
  const { t } = useTranslation();
  const index = STEP_IDS.indexOf(props.current);
  return (
    <aside className="step-rail">
      <nav aria-label={t('card.steps')} className="step-list">
        <span className="step-track" aria-hidden="true">
          <span style={{ transform: `scaleY(${index / (STEP_IDS.length - 1)})` }} />
        </span>
        {STEP_IDS.map((id, i) => {
          const done = i < index;
          return (
            <button
              key={id}
              type="button"
              className={['step-item', i === index ? 'current' : '', done ? 'done' : ''].filter(Boolean).join(' ')}
              aria-current={i === index ? 'step' : undefined}
              disabled={!done || props.disabled}
              onClick={() => props.onGo(id)}
              data-testid={`rail-${id}`}
            >
              <span className="step-index">{done ? <Checkmark16Filled /> : i + 1}</span>
              <span>{t(`steps.${id}`)}</span>
            </button>
          );
        })}
      </nav>
      <ProjectCard />
    </aside>
  );
}
