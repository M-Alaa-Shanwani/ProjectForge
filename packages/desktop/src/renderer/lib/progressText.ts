import type { TFunction } from 'i18next';

/** The engine speaks English: "Writing… 12/90" becomes the wizard's own words plus the numbers. */
export function progressText(t: TFunction, message: string | undefined): string {
  if (!message) return '';
  const m = /^([A-Za-z ]+)…\s*(.*)$/.exec(message);
  if (!m) return message;
  const numbers = m[2]!.replace(/[^\d/]/g, '');
  const said = t(`progress.${m[1]}`, { defaultValue: m[1]! });
  return numbers ? `${said}… ${numbers}` : `${said}…`;
}
