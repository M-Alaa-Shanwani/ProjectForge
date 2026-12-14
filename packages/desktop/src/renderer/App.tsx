import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Button, FluentProvider, MessageBar, MessageBarBody } from '@fluentui/react-components';
import {
  ArrowLeft20Regular,
  ArrowRight20Regular,
  FolderOpen20Regular,
  LocalLanguage20Regular,
  Save20Regular,
  WeatherMoon20Regular,
  WeatherSunny20Regular,
} from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { StepRail } from './components/StepRail';
import { applyDocumentDirection } from './i18n';
import { canLeaveBrand, canLeaveNames, canLeaveSource, canLeaveTarget } from './lib/validation';
import { loadDark, saveDark, saveLang } from './state/prefs';
import { WizardProvider, useWizard } from './state/WizardContext';
import { STEP_IDS, type StepId, type StepState } from './steps';
import { BrandStep } from './steps/BrandStep';
import { ConfigStep } from './steps/ConfigStep';
import { NamesStep } from './steps/NamesStep';
import { PreviewStep } from './steps/PreviewStep';
import { ResultStep } from './steps/ResultStep';
import { RunStep } from './steps/RunStep';
import { SourceStep } from './steps/SourceStep';
import { TargetStep } from './steps/TargetStep';
import { darkTheme, lightTheme } from './theme';

function StepBody({
  step,
  onRunFinished,
  onNewProject,
}: {
  step: StepId;
  onRunFinished: () => void;
  onNewProject: () => void;
}): ReactElement {
  switch (step) {
    case 'source':
      return <SourceStep />;
    case 'names':
      return <NamesStep />;
    case 'brand':
      return <BrandStep />;
    case 'config':
      return <ConfigStep />;
    case 'target':
      return <TargetStep />;
    case 'preview':
      return <PreviewStep />;
    case 'run':
      return <RunStep onFinished={onRunFinished} />;
    case 'result':
      return <ResultStep onNewProject={onNewProject} />;
  }
}

function WizardShell(): ReactElement {
  const { t, i18n } = useTranslation();
  const { settings, toDto, loadDto, setError, error, previewStale, dryRunReport, runReport, busy } = useWizard();
  const [step, setStep] = useState<StepId>('source');
  const [forward, setForward] = useState(true);
  const [dark, setDark] = useState(loadDark);
  const mainRef = useRef<HTMLElement>(null);
  const lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const dir = lang === 'ar' ? 'rtl' : 'ltr';

  const states = useMemo(() => {
    const idx = STEP_IDS.indexOf(step);
    const map = {} as Record<StepId, StepState>;
    STEP_IDS.forEach((id, i) => {
      map[id] = i < idx ? 'done' : i === idx ? 'current' : 'todo';
    });
    if (step === 'preview' && previewStale) map.preview = 'error';
    return map;
  }, [step, previewStale]);

  const setLang = (next: 'ar' | 'en'): void => {
    void i18n.changeLanguage(next);
    applyDocumentDirection(next);
    saveLang(next);
  };

  const toggleTheme = (): void => {
    saveDark(!dark);
    setDark(!dark);
  };

  const show = (next: StepId, isForward: boolean): void => {
    setForward(isForward);
    setStep(next);
  };

  /** Steps already passed can be opened again from the rail. */
  const jump = (id: StepId): void => {
    setError(null);
    show(id, false);
  };

  // A new step starts at its top, and a screen reader hears its title.
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
    mainRef.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
  }, [step]);

  const gateFor = (id: StepId): { ok: boolean; codes: string[] } => {
    if (id === 'source') return canLeaveSource(settings);
    if (id === 'names') return canLeaveNames(settings);
    if (id === 'brand') return canLeaveBrand(settings);
    if (id === 'target') return canLeaveTarget(settings);
    if (id === 'preview') {
      if (previewStale || !dryRunReport) return { ok: false, codes: ['preview_stale'] };
      return { ok: true, codes: [] };
    }
    if (id === 'run') {
      if (!runReport) return { ok: false, codes: ['run_required'] };
      return { ok: true, codes: [] };
    }
    return { ok: true, codes: [] };
  };

  const go = (delta: number): void => {
    const i = STEP_IDS.indexOf(step);
    if (delta > 0) {
      const gate = gateFor(step);
      if (!gate.ok) {
        setError(gate.codes.map((c) => t(`errors.${c}`, { defaultValue: c })).join(' · '));
        return;
      }
    }
    const next = STEP_IDS[i + delta];
    if (next) {
      setError(null);
      show(next, delta > 0);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && busy === null) {
        e.preventDefault();
        go(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, settings, previewStale, dryRunReport, runReport, busy]);

  const openProfile = async (): Promise<void> => {
    try {
      const loaded = await window.forge.loadProfile();
      if (!loaded) return;
      loadDto(loaded.settings as Record<string, unknown>);
      show('source', false);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const saveProfile = async (): Promise<void> => {
    try {
      await window.forge.saveProfile(toDto());
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const nextLabel = step === 'target' ? t('footer.preview') : step === 'preview' ? t('footer.run') : t('footer.next');
  const Forward = lang === 'ar' ? ArrowLeft20Regular : ArrowRight20Regular;
  const Back = lang === 'ar' ? ArrowRight20Regular : ArrowLeft20Regular;

  return (
    <FluentProvider theme={dark ? darkTheme : lightTheme} dir={dir} className="forge-root" data-theme={dark ? 'dark' : 'light'}>
      <div className="app-shell">
        <header className="app-header">
          <div className="brand-title" dir="ltr">
            <span className="brand-glyph" aria-hidden="true" />
            {t('app.title')}
          </div>
          <div className="header-tools no-drag">
            <Button appearance="transparent" size="small" icon={<FolderOpen20Regular />} disabled={busy !== null} onClick={() => void openProfile()}>
              {t('header.openProfile')}
            </Button>
            <Button appearance="transparent" size="small" icon={<Save20Regular />} disabled={busy !== null} onClick={() => void saveProfile()}>
              {t('header.saveProfile')}
            </Button>
            <Button
              appearance="transparent"
              size="small"
              icon={<LocalLanguage20Regular />}
              onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}
              data-testid="header-lang"
            >
              {lang === 'ar' ? 'English' : 'العربية'}
            </Button>
            <Button
              appearance="transparent"
              size="small"
              icon={dark ? <WeatherSunny20Regular /> : <WeatherMoon20Regular />}
              aria-label={dark ? t('header.themeLight') : t('header.themeDark')}
              title={dark ? t('header.themeLight') : t('header.themeDark')}
              onClick={toggleTheme}
              data-testid="header-theme"
            />
          </div>
        </header>

        <div className="app-body">
          <StepRail current={step} states={states} disabled={busy !== null} onGo={jump} />
          <div className="workspace">
            <main className="step-main" ref={mainRef}>
              <div key={step} className={`step-stage ${forward ? 'from-next' : 'from-back'}`}>
                <StepBody step={step} onRunFinished={() => show('result', true)} onNewProject={() => show('source', false)} />
              </div>
            </main>
            {error ? (
              <MessageBar key={error} intent="error" role="alert" className="app-error">
                <MessageBarBody>{error}</MessageBarBody>
              </MessageBar>
            ) : null}
            <footer className="app-footer">
              <Button
                appearance="subtle"
                size="large"
                icon={<Back />}
                disabled={step === 'source' || busy !== null}
                onClick={() => go(-1)}
                data-testid="footer-back"
              >
                {t('footer.back')}
              </Button>
              <span className="footer-hint">{t('footer.progress', { step: STEP_IDS.indexOf(step) + 1, total: STEP_IDS.length })}</span>
              {step === 'result' ? (
                <span />
              ) : (
                <Button
                  appearance="primary"
                  size="large"
                  icon={<Forward />}
                  iconPosition="after"
                  disabled={busy !== null || (step === 'run' && !runReport)}
                  onClick={() => go(1)}
                  data-testid="footer-next"
                  title="Ctrl + Enter"
                >
                  {nextLabel}
                </Button>
              )}
            </footer>
          </div>
        </div>
      </div>
    </FluentProvider>
  );
}

export function App(): ReactElement {
  return (
    <WizardProvider>
      <WizardShell />
    </WizardProvider>
  );
}
