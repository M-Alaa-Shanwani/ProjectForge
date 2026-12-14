import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { loadLang } from './state/prefs';
import ar from './locales/ar.json';
import en from './locales/en.json';

void i18n.use(initReactI18next).init({
  resources: {
    ar: { translation: ar },
    en: { translation: en },
  },
  lng: loadLang(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

export default i18n;

export function applyDocumentDirection(lang: string): void {
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.documentElement.lang = lang;
  document.documentElement.dir = dir;
}

applyDocumentDirection(loadLang());
