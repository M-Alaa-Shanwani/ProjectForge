import type { ReactElement } from 'react';
import { Button, MessageBar, MessageBarBody } from '@fluentui/react-components';
import { useTranslation } from 'react-i18next';
import { openSuggestions, type AliasSuggestionView } from '../state/types';
import { useWizard } from '../state/WizardContext';

const SHOWN = 8;

/** Words one letter away from the old name that stay in the clone, each with a one-click "add as alias". */
export function AliasSuggestions({ suggestions, readOnly }: { suggestions?: AliasSuggestionView[]; readOnly?: boolean }): ReactElement | null {
  const { t } = useTranslation();
  const { settings, setSettings } = useWizard();
  // After a run the list is what really stayed; before it, accepted words drop out.
  const open = readOnly ? (suggestions ?? []) : openSuggestions(suggestions, settings.aliases);
  if (!open.length) return null;

  return (
    <div data-testid="alias-suggestions">
      <MessageBar intent="warning" layout="multiline">
        <MessageBarBody>{t(readOnly ? 'lookalikes.left' : 'lookalikes.found')}</MessageBarBody>
      </MessageBar>
      <div className="lookalikes">
        {open.slice(0, SHOWN).map((s) => (
          <div key={s.word} className="lookalike">
            <b dir="ltr">{s.word}</b>
            <span className="count warn">{t('lookalikes.count', { hits: s.occurrences })}</span>
            <small dir="ltr" title={s.exampleFile}>
              {s.exampleFile}
            </small>
            {readOnly ? (
              <span />
            ) : (
              <Button
                size="small"
                appearance="primary"
                onClick={() => setSettings((prev) => ({ ...prev, aliases: [...prev.aliases, s.word] }))}
                data-testid={`alias-suggest-${s.word}`}
              >
                {t('lookalikes.add')}
              </Button>
            )}
          </div>
        ))}
      </div>
      {open.length > SHOWN ? <p className="muted">{t('lookalikes.more', { hits: open.length - SHOWN })}</p> : null}
    </div>
  );
}
