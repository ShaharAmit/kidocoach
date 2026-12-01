import { DEFAULT_LANGUAGE, type Language } from './languages';
import { en } from './locales/en';
import { es } from './locales/es';
import { he } from './locales/he';

/**
 * App translations. Pure (no React Native imports), so services, shared utils and unit tests can
 * use it. English is the source: `es` and `he` are typed against it, so a missing key is a
 * compile error. Components re-render on a language change through `hooks/useT.ts`.
 *
 * Placeholders are `{name}`. A key ending in `_one` / `_other` is a plural pair: call it without
 * the suffix and pass `count`.
 */

export type Messages = typeof en;
type Namespace = keyof Messages;
type LeafKey = { [N in Namespace]: `${N}.${keyof Messages[N] & string}` }[Namespace];
type PluralBase<K> = K extends `${infer Base}_one` ? Base : never;
export type TranslationKey = LeafKey | PluralBase<LeafKey>;
export type TranslationParams = Record<string, string | number>;
export type Translate = (key: TranslationKey, params?: TranslationParams) => string;

export * from './languages';

const MESSAGES: Record<Language, Messages> = { en, es, he };

let current: Language = DEFAULT_LANGUAGE;
const listeners = new Set<() => void>();

export function getLanguage(): Language {
  return current;
}

/** In-memory switch only. Use `changeLanguage` in services/language.ts to persist it. */
export function setLanguage(language: Language): void {
  if (language === current) return;
  current = language;
  listeners.forEach((listener) => listener());
}

export function subscribeLanguage(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** BCP 47 tag for date formatting. English keeps the device's own regional format. */
export function getDateLocale(): string | undefined {
  return current === 'he' ? 'he-IL' : current === 'es' ? 'es' : undefined;
}

function lookup(language: Language, namespace: string, name: string): string | undefined {
  const table = (MESSAGES[language] as Record<string, Record<string, string>>)[namespace];
  return table && Object.prototype.hasOwnProperty.call(table, name) ? table[name] : undefined;
}

export function translate(language: Language, key: TranslationKey, params?: TranslationParams): string {
  const dot = key.indexOf('.');
  const namespace = key.slice(0, dot);
  const name = key.slice(dot + 1);
  const count = params?.count;
  const plural = typeof count === 'number' ? `${name}_${count === 1 ? 'one' : 'other'}` : null;

  let template: string | undefined;
  for (const candidate of [language, DEFAULT_LANGUAGE]) {
    template = (plural ? lookup(candidate, namespace, plural) : undefined) ?? lookup(candidate, namespace, name);
    if (template !== undefined) break;
  }
  if (template === undefined) return key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, param: string) =>
    Object.prototype.hasOwnProperty.call(params, param) ? String(params[param]) : match
  );
}

export const t: Translate = (key, params) => translate(current, key, params);
