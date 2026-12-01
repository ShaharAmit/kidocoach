import { useMemo, useSyncExternalStore } from 'react';
import { getLanguage, subscribeLanguage, translate, type Language, type Translate } from '../i18n';

/** The app language; re-renders the caller when the parent changes it in Settings. */
export function useLanguage(): Language {
  return useSyncExternalStore(subscribeLanguage, getLanguage, getLanguage);
}

/** `t` bound to the current language. Its identity changes with the language (safe as a dep). */
export function useT(): Translate {
  const language = useLanguage();
  return useMemo<Translate>(() => (key, params) => translate(language, key, params), [language]);
}
