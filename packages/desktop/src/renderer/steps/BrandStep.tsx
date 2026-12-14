import { useState, type CSSProperties, type ReactElement } from 'react';
import { Button, Field, Input } from '@fluentui/react-components';
import { Checkmark16Filled, Color20Regular, Dismiss16Regular, Image20Regular, Wand20Regular, Warning16Filled } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';
import { Panel, StepHeader, Toggle, Working } from '../components/ui';
import { folderName, isHex, toHash } from '../lib/validation';
import { useWizard } from '../state/WizardContext';
import type { BrandPreviewState } from '../state/types';

const ROLES = ['primary', 'accent', 'neutral'] as const;
/** Steps shown around the brand colour, light to dark. */
const RAMP = ['white 88%', 'white 70%', 'white 48%', 'white 24%', 'white 0%', 'black 20%', 'black 40%', 'black 60%'];

function ColorField(props: {
  label: string;
  value: string;
  /** Read from the logo; used until another colour is chosen. */
  extracted?: string;
  onChange: (hex: string) => void;
  testId: string;
}): ReactElement {
  const { t } = useTranslation();
  const bad = props.value !== '' && !isHex(props.value);
  return (
    <Field label={props.label} validationState={bad ? 'error' : 'none'} validationMessage={bad ? t('errors.invalid_color') : undefined}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input
          type="color"
          value={/^#[0-9a-fA-F]{6}$/.test(props.value) ? props.value : (props.extracted ?? '#888888')}
          onChange={(e) => props.onChange(e.target.value.toUpperCase())}
          aria-label={props.label}
        />
        <Input
          className="grow"
          dir="ltr"
          style={{ minWidth: 0 }}
          value={props.value}
          onChange={(_, d) => props.onChange(d.value)}
          placeholder={props.extracted ?? '#74142F'}
          data-testid={props.testId}
        />
      </div>
    </Field>
  );
}

function FileTile(props: { label: string; path: string; empty: string; disabled: boolean; onPick: () => void; testId?: string }): ReactElement {
  return (
    <button type="button" className={`file-tile ${props.path ? 'set' : ''}`} disabled={props.disabled} onClick={props.onPick} title={props.path} data-testid={props.testId}>
      <b>
        <Image20Regular /> {props.label}
      </b>
      <small>
        <bdi>{props.path ? folderName(props.path) : props.empty}</bdi>
      </small>
    </button>
  );
}

const CHECK_ICON = { pass: <Checkmark16Filled />, warn: <Warning16Filled />, fail: <Dismiss16Regular /> };

function CheckBadges({
  title,
  report,
}: {
  title: string;
  report?: { ok: boolean; checks: Array<{ name: string; state: string; detail: string }> };
}): ReactElement | null {
  const { t } = useTranslation();
  if (!report) return null;
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="muted">{title}</span>
      <div className="checks">
        {report.checks.map((c) => {
          const state = c.state === 'pass' || c.state === 'warn' ? c.state : 'fail';
          return (
            <span key={c.name} className={`check ${state}`} title={c.detail}>
              {CHECK_ICON[state]} {t(`checks.${c.name}`, { defaultValue: c.name, nsSeparator: false, keySeparator: '.' })}
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** A small page painted in the chosen colours: what they will look like together. */
function BrandMock(): ReactElement {
  const { t } = useTranslation();
  const { settings, brandPreview } = useWizard();
  const pick = (role: (typeof ROLES)[number], fallback: string): string => {
    const own = settings.brandColors[role];
    return own && isHex(own) ? toHash(own) : (brandPreview?.palette?.[role] ?? fallback);
  };
  const primary = pick('primary', '#8AA3A8');
  const accent = pick('accent', primary);
  const chart = brandPreview?.brand?.validation.chart;
  const vars = {
    '--m-primary': primary,
    '--m-accent': accent,
    '--m-neutral': pick('neutral', '#55686C'),
    '--m-chart1': chart?.[0] ?? primary,
    '--m-chart2': chart?.[1] ?? accent,
  } as CSSProperties;
  const logo = brandPreview?.previews?.kit?.[0]?.preview;
  return (
    <div className="mock" style={vars} aria-label={t('brand.mockTitle')} role="img" dir="ltr">
      <div className="mock-bar">
        <i />
        <i />
        <i />
      </div>
      <div className="mock-logo">{logo ? <img src={logo} alt="" /> : settings.newName || t('card.newName')}</div>
      <div className="mock-body">
        <div className="mock-lines">
          <i style={{ width: '88%' }} />
          <i style={{ width: '72%' }} />
          <i style={{ width: '40%' }} />
        </div>
        <div className="mock-bars">
          {[44, 70, 58, 92, 66, 80, 38, 60].map((h, i) => (
            <i key={i} style={{ height: `${h}%`, animationDelay: `${0.2 + i * 0.05}s` }} />
          ))}
        </div>
        <div className="mock-actions">
          <b>{t('brand.mockMain')}</b>
          <b>{t('brand.mockSecond')}</b>
        </div>
      </div>
    </div>
  );
}

export function BrandStep(): ReactElement {
  const { t } = useTranslation();
  const {
    settings,
    setSettings,
    brandPreview,
    setBrandPreview,
    toDto,
    setError,
    busy,
    setBusy,
  } = useWizard();
  const [preparing, setPreparing] = useState(false);

  const pickLogo = async (kind: 'logo' | 'mark'): Promise<void> => {
    const path = await window.forge.pickFile({
      title: kind === 'logo' ? t('brand.pickLogo') : t('brand.pickMark'),
      filters: [{ name: 'Logo', extensions: ['svg', 'png', 'jpg', 'jpeg', 'webp'] }],
    });
    if (!path) return;
    const picked = kind === 'logo' ? { logo: path } : { mark: path };
    setSettings(picked);
    setBrandPreview(null); // its colours belong to the previous logo
    await prepare(picked);
  };

  const prepare = async (picked: { logo?: string; mark?: string } = {}): Promise<void> => {
    if (settings.skipBrand) {
      setBrandPreview(null);
      return;
    }
    setPreparing(true);
    setBusy('prepareBrand');
    setError(null);
    try {
      const result = (await window.forge.prepareBrand({ ...toDto(), ...picked })) as BrandPreviewState & {
        type?: string;
        message?: string;
      };
      if (result.type === 'error') throw new Error(result.message);
      setBrandPreview({
        palette: result.palette,
        brand: result.brand ?? undefined,
        previews: result.previews ?? undefined,
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPreparing(false);
      setBusy(null);
    }
  };

  return (
    <div className="step-panel step-panel-wide">
      <StepHeader title={t('brand.title')} lead={t('brand.lead')} />

      <Panel>
        <Toggle
          checked={!settings.skipBrand}
          onChange={(on) => setSettings({ skipBrand: !on })}
          label={t('brand.enable')}
          hint={t('brand.enableHint')}
          testId="brand-enable"
        />
      </Panel>

      {!settings.skipBrand ? (
        <div className="brand-layout">
          <div className="stack" style={{ gap: 18 }}>
            <Panel title={t('brand.logosTitle')} icon={<Image20Regular />}>
              <div className="stack">
                <div className="form-grid">
                  <FileTile label={t('brand.logo')} path={settings.logo} empty={t('brand.pickLogo')} disabled={busy !== null} onPick={() => void pickLogo('logo')} testId="brand-logo" />
                  <FileTile label={t('brand.mark')} path={settings.mark} empty={t('brand.pickMark')} disabled={busy !== null} onPick={() => void pickLogo('mark')} />
                </div>
                {settings.logo && !/\.svg$/i.test(settings.logo) ? <p className="notice">{t('brand.rasterHint')}</p> : null}
              </div>
            </Panel>

            <Panel title={t('brand.colorsTitle')} icon={<Color20Regular />} hint={t('brand.colorsHint')}>
              <div className="form-grid">
                <ColorField
                  label={t('brand.primary')}
                  value={settings.brandColors.primary ?? ''}
                  extracted={brandPreview?.palette?.primary}
                  onChange={(primary) => setSettings({ brandColors: { ...settings.brandColors, primary } })}
                  testId="brand-primary"
                />
                <ColorField
                  label={t('brand.accent')}
                  value={settings.brandColors.accent ?? ''}
                  extracted={brandPreview?.palette?.accent}
                  onChange={(accent) => setSettings({ brandColors: { ...settings.brandColors, accent } })}
                  testId="brand-accent"
                />
                <ColorField
                  label={t('brand.neutral')}
                  value={settings.brandColors.neutral ?? ''}
                  extracted={brandPreview?.palette?.neutral}
                  onChange={(neutral) => setSettings({ brandColors: { ...settings.brandColors, neutral } })}
                  testId="brand-neutral"
                />
                <ColorField
                  label={t('brand.oldPrimary')}
                  value={settings.oldColors.primary ?? ''}
                  onChange={(primary) => setSettings({ oldColors: { ...settings.oldColors, primary } })}
                  testId="brand-old-primary"
                />
              </div>
            </Panel>

            <Panel title={t('brand.checkTitle')} icon={<Wand20Regular />} hint={t('brand.checkHint')}>
              {preparing ? (
                <Working text={t('brand.preparing')} />
              ) : (
                <Button onClick={() => void prepare()} disabled={busy !== null} data-testid="brand-prepare">
                  {t('brand.prepare')}
                </Button>
              )}
              {brandPreview?.palette && !preparing ? (
                <div className="stack" style={{ marginTop: 16 }} data-testid="brand-palette">
                  <div className="ramps">
                    {ROLES.map((role) => (
                      <div key={role} className="ramp">
                        <span>{t(`brand.${role}`)}</span>
                        <div aria-hidden="true">
                          {RAMP.map((mix) => (
                            <i key={mix} style={{ background: `color-mix(in oklab, ${brandPreview.palette![role]}, ${mix})` }} />
                          ))}
                        </div>
                        <code>{brandPreview.palette![role]}</code>
                      </div>
                    ))}
                  </div>
                  <CheckBadges title={t('brand.validateLight')} report={brandPreview.brand?.validation.light} />
                  <CheckBadges title={t('brand.validateDark')} report={brandPreview.brand?.validation.dark} />
                </div>
              ) : null}
            </Panel>

            <Panel>
              <Toggle checked={!settings.keepColors} onChange={(on) => setSettings({ keepColors: !on })} label={t('brand.mapColors')} hint={t('brand.mapColorsHint')} />
              <Toggle checked={settings.writeBrandKit} onChange={(writeBrandKit) => setSettings({ writeBrandKit })} label={t('brand.writeKit')} hint={t('brand.writeKitHint')} />
            </Panel>
          </div>

          <BrandMock />
        </div>
      ) : null}
    </div>
  );
}
