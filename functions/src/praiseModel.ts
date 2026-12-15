/**
 * Personalized praise clips ("Good job, Lia!") the player plays at 50% and 100% of an activity's
 * hourglass. Each child gets PRAISE_CLIP_COUNT clips per voice, tone and language; they are
 * stored next to the child's greetings (audioCacheModel) and share their retention.
 *
 * The phrases live only here, so clients can't have arbitrary text synthesized. Every phrase must
 * fit both moments (halfway and done) and be gender-neutral (Spanish and Hebrew). Changing a
 * phrase means bumping PRAISE_VERSION here and in utils/praiseKey.ts, so devices fetch the new
 * clips. Self-contained: tests compare it with the app's copy.
 */

export const PRAISE_VERSION = 1;
export const PRAISE_CLIP_COUNT = 4;

export const PRAISE_PHRASES: Record<string, readonly string[]> = {
  en: ['Good job, {name}!', 'Way to go, {name}!', "You're doing great, {name}!", 'Awesome work, {name}!'],
  es: ['¡Buen trabajo, {name}!', '¡Muy bien, {name}!', '¡Lo estás haciendo genial, {name}!', '¡Qué bien lo haces, {name}!'],
  he: ['כל הכבוד, {name}!', 'יופי, {name}!', 'מעולה, {name}!', 'איזה יופי, {name}!'],
};

/** `undefined` (English) or a language with phrases. */
export function hasPraisePhrases(lang: string | undefined): boolean {
  return Object.prototype.hasOwnProperty.call(PRAISE_PHRASES, lang ?? 'en');
}

export function praiseText(index: number, childName: string, lang?: string): string {
  const phrases = PRAISE_PHRASES[lang ?? 'en'];
  return phrases[index].replace(/\{name\}/g, childName);
}

/**
 * `praise{index}_{name}_{tone}_{voice}[_vN][_lang]`. `nameToken` is `normalizeNameToken(name)`.
 * MUST stay identical to `buildPraiseAudioKey` in utils/praiseKey.ts.
 */
export function buildPraiseAudioKey(
  index: number,
  nameToken: string,
  tone: string,
  voice: string,
  lang?: string
): string {
  const versionSuffix = PRAISE_VERSION > 1 ? `_v${PRAISE_VERSION}` : '';
  const languageSuffix = lang && lang !== 'en' ? `_${lang}` : '';
  return `praise${index}_${nameToken}_${tone}_${voice}${versionSuffix}${languageSuffix}`;
}
