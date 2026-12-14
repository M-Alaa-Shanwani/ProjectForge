import { useState, type KeyboardEvent, type ReactElement } from 'react';
import { Button, Input } from '@fluentui/react-components';
import { ArrowRight20Regular, Dismiss16Regular } from '@fluentui/react-icons';
import { useTranslation } from 'react-i18next';

/** List of old → new values with a row to add one. */
export function PairEditor(props: {
  label: string;
  pairs: Array<[string, string]>;
  placeholders: [string, string];
  valid?: (value: string) => boolean;
  onChange: (pairs: Array<[string, string]>) => void;
}): ReactElement {
  const { t } = useTranslation();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const ok = [from, to].every((v) => v.trim() && (props.valid?.(v.trim()) ?? true));

  const add = (): void => {
    if (!ok) return;
    props.onChange([...props.pairs, [from.trim(), to.trim()]]);
    setFrom('');
    setTo('');
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Enter' && !e.ctrlKey) {
      e.preventDefault();
      add();
    }
  };

  return (
    <div>
      <p className="muted" style={{ marginBottom: 8 }}>
        {props.label}
      </p>
      <div className="pair">
        <Input value={from} onChange={(_, d) => setFrom(d.value)} onKeyDown={onKey} placeholder={props.placeholders[0]} aria-label={t('config.from')} />
        <ArrowRight20Regular aria-hidden="true" />
        <Input value={to} onChange={(_, d) => setTo(d.value)} onKeyDown={onKey} placeholder={props.placeholders[1]} aria-label={t('config.to')} />
        <Button onClick={add} disabled={!ok}>
          {t('config.add')}
        </Button>
      </div>
      {props.pairs.length ? (
        <div className="pair-list">
          {props.pairs.map(([a, b], i) => (
            <div className="pair-item" key={`${a}-${b}-${i}`}>
              <span>{a}</span>
              <ArrowRight20Regular aria-hidden="true" />
              <strong>{b}</strong>
              <Button
                size="small"
                appearance="subtle"
                icon={<Dismiss16Regular />}
                aria-label={`${t('config.remove')} ${a}`}
                onClick={() => props.onChange(props.pairs.filter((_, j) => j !== i))}
              />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
