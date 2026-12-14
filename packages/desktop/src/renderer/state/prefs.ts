/** Language and theme of the app, kept between sessions. Storage may be blocked: defaults then. */
export type Lang = 'ar' | 'en';

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // not kept
  }
};

export const loadLang = (): Lang => (read('forge.lang') === 'en' ? 'en' : 'ar');
export const saveLang = (lang: Lang): void => write('forge.lang', lang);

export function loadDark(): boolean {
  const saved = read('forge.theme');
  if (saved) return saved === 'dark';
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}
export const saveDark = (dark: boolean): void => write('forge.theme', dark ? 'dark' : 'light');
