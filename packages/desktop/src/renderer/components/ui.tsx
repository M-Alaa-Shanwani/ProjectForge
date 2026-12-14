/** Small shared pieces of the wizard. */
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Button, Switch } from '@fluentui/react-components';
import { Dismiss16Regular } from '@fluentui/react-icons';

export function StepHeader({ title, lead, action }: { title: string; lead: string; action?: ReactNode }): ReactElement {
  return (
    <div className="step-header">
      <div>
        <h1 tabIndex={-1}>{title}</h1>
        <p>{lead}</p>
      </div>
      {action ?? null}
    </div>
  );
}

export function Panel(props: {
  title?: string;
  icon?: ReactNode;
  hint?: string;
  children: ReactNode;
  testId?: string;
}): ReactElement {
  return (
    <section className="panel" data-testid={props.testId}>
      {props.title ? (
        <div className="panel-head">
          {props.icon ? <span className="panel-icon">{props.icon}</span> : null}
          <div>
            <h2>{props.title}</h2>
            {props.hint ? <p>{props.hint}</p> : null}
          </div>
        </div>
      ) : null}
      {props.children}
    </section>
  );
}

/** Switch with a sentence that says what it does. */
export function Toggle(props: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  hint?: string;
  testId?: string;
}): ReactElement {
  return (
    <div className="toggle">
      <Switch
        checked={props.checked}
        onChange={(_, d) => props.onChange(d.checked)}
        label={
          <span className="toggle-label">
            <span>{props.label}</span>
            {props.hint ? <small>{props.hint}</small> : null}
          </span>
        }
        labelPosition="before"
        data-testid={props.testId}
      />
    </div>
  );
}

export const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Number that counts up to its value when it changes. */
export function CountUp({ value, testId }: { value: number; testId?: string }): ReactElement {
  const [shown, setShown] = useState(reducedMotion() ? value : 0);
  const last = useRef(0);
  useEffect(() => {
    if (reducedMotion()) {
      setShown(value);
      return;
    }
    const start = performance.now();
    const begin = last.current;
    let frame = 0;
    const tick = (now: number): void => {
      const p = Math.min(1, (now - start) / 700);
      last.current = Math.round(begin + (value - begin) * (1 - (1 - p) ** 3));
      setShown(last.current);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    // A hidden window runs no frames: the value must still be right.
    const done = setTimeout(() => setShown(value), 900);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(done);
    };
  }, [value]);
  return <span data-testid={testId}>{shown.toLocaleString('en-US')}</span>;
}

export function Stat(props: {
  label: string;
  value?: number;
  text?: string;
  tone?: 'good' | 'warn';
  testId?: string;
}): ReactElement {
  return (
    <div className={`stat ${props.tone ?? ''}`}>
      <strong dir="ltr">{props.text ?? <CountUp value={props.value ?? 0} testId={props.testId} />}</strong>
      <span>{props.label}</span>
    </div>
  );
}

/** Removable word or path. */
export function Chip(props: { text: string; onRemove?: () => void; removeLabel?: string; testId?: string }): ReactElement {
  return (
    <span className="chip" data-testid={props.testId} dir="ltr">
      {props.text}
      {props.onRemove ? (
        <Button
          size="small"
          appearance="transparent"
          icon={<Dismiss16Regular />}
          aria-label={`${props.removeLabel ?? ''} ${props.text}`}
          onClick={props.onRemove}
        />
      ) : null}
    </span>
  );
}

export function Empty({ text }: { text: string }): ReactElement {
  return <div className="empty">{text}</div>;
}

/** Two squares, the new one stamped on the old one: the app's mark at work. */
export function Working({ text }: { text: string }): ReactElement {
  return (
    <div className="loading-block" role="status">
      <span className="recaster" aria-hidden="true">
        <i />
        <i />
      </span>
      <span>{text}</span>
    </div>
  );
}
