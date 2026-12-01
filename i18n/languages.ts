/** Languages the app is translated into. English is the default and the fallback. */
export type Language = 'en' | 'es' | 'he';

export const DEFAULT_LANGUAGE: Language = 'en';

/** `nativeName` is shown as-is in every language, so a parent can always find their own. */
export const LANGUAGES: { code: Language; nativeName: string; rtl: boolean }[] = [
  { code: 'en', nativeName: 'English', rtl: false },
  { code: 'es', nativeName: 'Español', rtl: false },
  { code: 'he', nativeName: 'עברית', rtl: true },
];

export function isLanguage(value: unknown): value is Language {
  return LANGUAGES.some((language) => language.code === value);
}

export function isRtlLanguage(language: Language): boolean {
  return LANGUAGES.some((entry) => entry.code === language && entry.rtl);
}
