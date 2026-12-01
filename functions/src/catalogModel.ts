/**
 * Pure model for the Firestore `catalog/activities` document — no Firebase imports, so the Storage
 * triggers, the seed script (via lib/catalogModel.js) and unit tests all share one implementation.
 * The client-side reader is utils/activityCatalogModel.ts; keep the shapes in sync.
 *
 * Storage layout that feeds the catalog:
 *   avatars/{avatarId}/{key}_p1.mp4         Part 1 greeting clip            → assets[avatar].p1
 *   avatars/{avatarId}/{key}.mp4            Part 2 activity clip            → assets[avatar].p2
 *   avatars/{avatarId}/{key}_p2.mp4         Part 2 alias (used only if {key}.mp4 is absent)
 *   avatars/{avatarId}/{key}_captions.json  authored caption cues           → assets[avatar].captions
 *   catalog/activities/{key}.json           label, stars, timing, Part 1 text, …
 *   catalog/activities/{key}.png|jpg|webp   picker/home artwork             → image
 *
 * Languages (ADR-028). English is the layout above and the fallback. Every other language is a
 * two-letter sub-folder with the same file names, registered under `locales.{lang}`:
 *   avatars/{avatarId}/{lang}/{key}_p1.mp4 | {key}.mp4 | {key}_p2.mp4 | {key}_captions.json
 *                                                                → locales[lang].assets[avatar]
 * and its texts come from the same details file: `locales.{lang} = { label, subtitle, part1: { text } }`.
 */

export type Tone = 'cheerful' | 'encouraging' | 'calm';
export type AssetKind = 'p1' | 'p2' | 'captions';

export interface AssetRef {
  path: string;
  generation: string;
  md5?: string;
  size?: number;
}

export interface CatalogPart1 {
  text: string;
  tone: Tone;
  version: number;
}

/** One translation of an activity. Everything not listed here is shared with English. */
export interface CatalogLocale {
  label?: string;
  subtitle?: string;
  promptText?: string;
  /** `text` is absent once the translation was removed; `version` is kept as history. */
  part1?: { text?: string; version: number };
  assets?: Record<string, Partial<Record<AssetKind, AssetRef>>>;
}

export interface CatalogEntry {
  key: string;
  label?: string;
  emoji?: string;
  subtitle?: string;
  timeOfDay?: 'morning' | 'evening' | 'general';
  timerSeconds?: number;
  /** Own slot (minutes) on the app's generated schedule; unset = shares the 30-min window. */
  scheduleMinutes?: number;
  durationMode?: 'fixed' | 'variable';
  stars?: 0 | 1 | 2;
  order?: number;
  enabled?: boolean;
  minAppVersion?: string;
  promptText?: string;
  /** Category keys used by the app's routine composer (utils/routineComposer.ts). */
  tags?: string[];
  /** Auto-composition per segment: `levels` maps fromAge → 0 never · 1 survival · 2 recommended · 3 independence. */
  routine?: Partial<Record<'morning' | 'evening', { position: number; levels: Record<string, 0 | 1 | 2 | 3> }>>;
  part1?: CatalogPart1;
  image?: AssetRef;
  assets?: Record<string, Partial<Record<AssetKind, AssetRef>>>;
  locales?: Record<string, CatalogLocale>;
}

export type CatalogActivities = Record<string, CatalogEntry>;

export type CatalogLocaleMetadata = Omit<CatalogLocale, 'assets' | 'part1'> & {
  part1?: { text: string; version?: number };
};

export type CatalogMetadata = Omit<CatalogEntry, 'key' | 'image' | 'assets' | 'part1' | 'locales'> & {
  part1?: { text: string; tone?: Tone; version?: number };
  locales?: Record<string, CatalogLocaleMetadata>;
};

export type CatalogObject =
  /** `lang` is set for a translation's media (`avatars/{avatarId}/{lang}/…`), absent for English. */
  | { type: 'media'; activityKey: string; avatarId: string; kind: AssetKind; isAlias: boolean; lang?: string }
  | { type: 'metadata'; activityKey: string }
  | { type: 'image'; activityKey: string };

export const ACTIVITY_KEY_PATTERN = /^[a-z0-9_]{1,48}$/;
const AVATAR_ID_PATTERN = /^[a-z0-9_-]{1,32}$/;
/** Avatar folders that hold non-activity media. */
const RESERVED_AVATAR_FOLDERS = new Set(['default', 'public_site']);
/** Files in avatar folders that look like activities but are not. */
const RESERVED_KEYS = new Set(['welcome']);
const TONES: Tone[] = ['cheerful', 'encouraging', 'calm'];
/** English is the top-level layout, so it is never a locale. */
const DEFAULT_LANGUAGE = 'en';

export function isCatalogLocale(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z]{2}$/.test(value) && value !== DEFAULT_LANGUAGE;
}

/** Classifies a Storage object path; `null` for anything that is not catalog input. */
export function parseCatalogObjectPath(name: string): CatalogObject | null {
  const media = /^avatars\/([^/]+)\/(?:([^/]+)\/)?([a-z0-9_]+?)(_p1|_p2|_captions)?\.(mp4|json)$/.exec(name);
  if (media) {
    const [, avatarId, folder, activityKey, suffix, ext] = media;
    if (!AVATAR_ID_PATTERN.test(avatarId) || RESERVED_AVATAR_FOLDERS.has(avatarId)) return null;
    if (!ACTIVITY_KEY_PATTERN.test(activityKey) || RESERVED_KEYS.has(activityKey)) return null;
    if (folder !== undefined && !isCatalogLocale(folder)) return null;
    const lang = folder === undefined ? {} : { lang: folder };
    if (ext === 'json') {
      return suffix === '_captions'
        ? { type: 'media', activityKey, avatarId, kind: 'captions', isAlias: false, ...lang }
        : null;
    }
    if (suffix === '_p1') return { type: 'media', activityKey, avatarId, kind: 'p1', isAlias: false, ...lang };
    if (suffix === '_p2') return { type: 'media', activityKey, avatarId, kind: 'p2', isAlias: true, ...lang };
    if (!suffix) return { type: 'media', activityKey, avatarId, kind: 'p2', isAlias: false, ...lang };
    return null;
  }

  const catalog = /^catalog\/activities\/([a-z0-9_]+)\.(json|png|jpe?g|webp)$/.exec(name);
  if (catalog) {
    const [, activityKey, ext] = catalog;
    if (!ACTIVITY_KEY_PATTERN.test(activityKey)) return null;
    return ext === 'json' ? { type: 'metadata', activityKey } : { type: 'image', activityKey };
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function optionalString(raw: Record<string, unknown>, field: string, max: number, errors: string[]): string | undefined {
  const value = raw[field];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    errors.push(`${field} must be a non-empty string of at most ${max} characters`);
    return undefined;
  }
  return value.trim();
}

/** Mirrors `parseRoutineRules` in utils/routineComposer.ts; `undefined` when invalid. */
function validateRoutineRules(raw: unknown): CatalogEntry['routine'] | undefined {
  if (!isRecord(raw)) return undefined;
  const segments = ['morning', 'evening'] as const;
  if (Object.keys(raw).some((key) => !(segments as readonly string[]).includes(key))) return undefined;
  const rules: NonNullable<CatalogEntry['routine']> = {};
  for (const segment of segments) {
    const placement = raw[segment];
    if (placement === undefined) continue;
    if (!isRecord(placement) || !isRecord(placement.levels)) return undefined;
    if (typeof placement.position !== 'number' || !Number.isFinite(placement.position)) return undefined;
    const entries = Object.entries(placement.levels);
    if (!entries.length) return undefined;
    const levels: Record<string, 0 | 1 | 2 | 3> = {};
    for (const [age, level] of entries) {
      if (!/^\d{1,2}$/.test(age) || Number(age) > 17) return undefined;
      if (level !== 0 && level !== 1 && level !== 2 && level !== 3) return undefined;
      levels[String(Number(age))] = level;
    }
    rules[segment] = { position: placement.position, levels };
  }
  return rules;
}

/** Validates a `catalog/activities/{key}.json` payload. */
export function validateCatalogMetadata(raw: unknown): { ok: true; value: CatalogMetadata } | { ok: false; errors: string[] } {
  if (!isRecord(raw)) return { ok: false, errors: ['metadata must be a JSON object'] };
  const errors: string[] = [];
  const value: CatalogMetadata = {};

  value.label = optionalString(raw, 'label', 60, errors);
  if (!value.label) errors.push('label is required');
  value.emoji = optionalString(raw, 'emoji', 16, errors);
  value.subtitle = optionalString(raw, 'subtitle', 200, errors);
  value.promptText = optionalString(raw, 'promptText', 300, errors);
  value.minAppVersion = optionalString(raw, 'minAppVersion', 20, errors);
  if (value.minAppVersion && !/^\d+(\.\d+){0,3}$/.test(value.minAppVersion)) {
    errors.push('minAppVersion must look like 1.2.3');
  }

  if (raw.timeOfDay !== undefined) {
    if (raw.timeOfDay === 'morning' || raw.timeOfDay === 'evening' || raw.timeOfDay === 'general') {
      value.timeOfDay = raw.timeOfDay;
    } else errors.push('timeOfDay must be morning, evening or general');
  }
  if (raw.durationMode !== undefined) {
    if (raw.durationMode === 'fixed' || raw.durationMode === 'variable') value.durationMode = raw.durationMode;
    else errors.push('durationMode must be fixed or variable');
  }
  if (raw.timerSeconds !== undefined) {
    const t = raw.timerSeconds;
    if (typeof t === 'number' && Number.isInteger(t) && t >= 10 && t <= 3 * 60 * 60) value.timerSeconds = t;
    else errors.push('timerSeconds must be an integer between 10 and 10800');
  }
  if (raw.scheduleMinutes !== undefined) {
    const m = raw.scheduleMinutes;
    if (typeof m === 'number' && Number.isInteger(m) && m >= 1 && m <= 240) value.scheduleMinutes = m;
    else errors.push('scheduleMinutes must be an integer between 1 and 240');
  }
  if (raw.stars !== undefined) {
    if (raw.stars === 0 || raw.stars === 1 || raw.stars === 2) value.stars = raw.stars;
    else errors.push('stars must be 0, 1 or 2');
  }
  if (raw.order !== undefined) {
    if (typeof raw.order === 'number' && Number.isFinite(raw.order)) value.order = raw.order;
    else errors.push('order must be a number');
  }
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled === 'boolean') value.enabled = raw.enabled;
    else errors.push('enabled must be a boolean');
  }
  if (raw.tags !== undefined) {
    const tags = raw.tags;
    if (Array.isArray(tags) && tags.length <= 12 && tags.every((tag) => typeof tag === 'string' && /^[a-z0-9_]{1,32}$/.test(tag))) {
      value.tags = [...new Set(tags as string[])];
    } else errors.push('tags must be an array of at most 12 [a-z0-9_] keys');
  }
  if (raw.routine !== undefined) {
    const routine = validateRoutineRules(raw.routine);
    if (routine) value.routine = routine;
    else errors.push('routine must be { morning?, evening? } of { position: number, levels: { "<age 0-17>": 0|1|2|3 } }');
  }

  if (raw.part1 !== undefined) {
    if (!isRecord(raw.part1)) {
      errors.push('part1 must be an object');
    } else {
      const text = raw.part1.text;
      const tone = raw.part1.tone;
      const version = raw.part1.version;
      if (typeof text !== 'string' || !text.includes('{name}') || text.length > 200) {
        errors.push('part1.text must contain {name} and be at most 200 characters');
      } else if (tone !== undefined && !TONES.includes(tone as Tone)) {
        errors.push('part1.tone must be cheerful, encouraging or calm');
      } else if (version !== undefined && !(typeof version === 'number' && Number.isInteger(version) && version >= 1)) {
        errors.push('part1.version must be a positive integer');
      } else {
        value.part1 = { text: text.trim(), tone: tone as Tone | undefined, version: version as number | undefined };
      }
    }
  }

  if (raw.locales !== undefined) {
    if (!isRecord(raw.locales)) {
      errors.push('locales must be an object of { "<lang>": { label?, subtitle?, promptText?, part1?: { text } } }');
    } else {
      const locales: Record<string, CatalogLocaleMetadata> = {};
      for (const [lang, rawLocale] of Object.entries(raw.locales)) {
        if (!isCatalogLocale(lang) || !isRecord(rawLocale)) {
          errors.push(`locales.${lang} must be an object keyed by a two-letter language other than en`);
          continue;
        }
        const localeErrors: string[] = [];
        const locale: CatalogLocaleMetadata = {};
        locale.label = optionalString(rawLocale, 'label', 60, localeErrors);
        locale.subtitle = optionalString(rawLocale, 'subtitle', 200, localeErrors);
        locale.promptText = optionalString(rawLocale, 'promptText', 300, localeErrors);
        if (rawLocale.part1 !== undefined) {
          const text = isRecord(rawLocale.part1) ? rawLocale.part1.text : undefined;
          const version = isRecord(rawLocale.part1) ? rawLocale.part1.version : undefined;
          if (typeof text !== 'string' || !text.includes('{name}') || text.length > 200) {
            localeErrors.push('part1.text must contain {name} and be at most 200 characters');
          } else if (version !== undefined && !(typeof version === 'number' && Number.isInteger(version) && version >= 1)) {
            localeErrors.push('part1.version must be a positive integer');
          } else {
            locale.part1 = { text: text.trim(), ...(version === undefined ? {} : { version: version as number }) };
          }
        }
        errors.push(...localeErrors.map((error) => `locales.${lang}.${error}`));
        for (const field of Object.keys(locale) as (keyof CatalogLocaleMetadata)[]) {
          if (locale[field] === undefined) delete locale[field];
        }
        locales[lang] = locale;
      }
      if (Object.keys(locales).length > 0) value.locales = locales;
    }
  }

  for (const key of Object.keys(value) as (keyof CatalogMetadata)[]) {
    if (value[key] === undefined) delete value[key];
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}

function generationNumber(ref: AssetRef | undefined): number {
  return ref ? Number(ref.generation) || 0 : 0;
}

function clone(entry: CatalogEntry | undefined, key: string): CatalogEntry {
  return entry ? JSON.parse(JSON.stringify(entry)) : { key };
}

type AvatarAssets = Record<string, Partial<Record<AssetKind, AssetRef>>>;

/** The media refs of English (`lang` absent) or of one translation. */
function assetsOf(entry: CatalogEntry | undefined, lang: string | undefined): AvatarAssets | undefined {
  return lang ? entry?.locales?.[lang]?.assets : entry?.assets;
}

function ensureAssets(entry: CatalogEntry, lang: string | undefined): AvatarAssets {
  if (!lang) return (entry.assets = entry.assets ?? {});
  entry.locales = entry.locales ?? {};
  const locale = (entry.locales[lang] = entry.locales[lang] ?? {});
  return (locale.assets = locale.assets ?? {});
}

/**
 * Records an uploaded media file. Returns `null` when nothing changes: an older generation
 * delivered out of order, or a `_p2` alias while the canonical `{key}.mp4` is registered.
 */
export function applyAssetUpload(
  entry: CatalogEntry | undefined,
  key: string,
  avatarId: string,
  kind: AssetKind,
  ref: AssetRef,
  isAlias: boolean,
  lang?: string
): CatalogEntry | null {
  const current = assetsOf(entry, lang)?.[avatarId]?.[kind];
  if (current) {
    const currentIsAlias = kind === 'p2' && current.path.endsWith('_p2.mp4');
    if (isAlias && !currentIsAlias) return null;
    if (current.path === ref.path && generationNumber(current) >= generationNumber(ref)) return null;
  }
  const next = clone(entry, key);
  const assets = ensureAssets(next, lang);
  assets[avatarId] = { ...(assets[avatarId] ?? {}), [kind]: ref };
  return next;
}

/**
 * Forgets a deleted media file, but only if the catalog still points at that exact object
 * generation — overwriting a file also emits a delete for the previous generation, which must
 * not remove the new upload's ref.
 */
export function applyAssetDeletion(
  entry: CatalogEntry | undefined,
  avatarId: string,
  kind: AssetKind,
  path: string,
  generation: string,
  lang?: string
): CatalogEntry | null {
  const current = assetsOf(entry, lang)?.[avatarId]?.[kind];
  if (!entry || !current || current.path !== path || current.generation !== generation) return null;
  const next = clone(entry, entry.key);
  const assets = ensureAssets(next, lang);
  delete assets[avatarId][kind];
  if (Object.keys(assets[avatarId]).length === 0) delete assets[avatarId];
  return next;
}

export function applyImageUpload(entry: CatalogEntry | undefined, key: string, ref: AssetRef): CatalogEntry | null {
  if (entry?.image && entry.image.path === ref.path && generationNumber(entry.image) >= generationNumber(ref)) return null;
  const next = clone(entry, key);
  next.image = ref;
  return next;
}

export function applyImageDeletion(entry: CatalogEntry | undefined, path: string, generation: string): CatalogEntry | null {
  if (!entry?.image || entry.image.path !== path || entry.image.generation !== generation) return null;
  const next = clone(entry, entry.key);
  delete next.image;
  return next;
}

/**
 * Metadata file deleted: hide the activity but keep media refs and the Part 1 version history,
 * so re-uploading the same greeting text can never resurrect an older cached clip key.
 */
export function clearMetadata(entry: CatalogEntry | undefined): CatalogEntry | null {
  if (!entry) return null;
  const next: CatalogEntry = { key: entry.key, enabled: false };
  if (entry.assets) next.assets = JSON.parse(JSON.stringify(entry.assets));
  if (entry.image) next.image = { ...entry.image };
  if (entry.part1) next.part1 = { ...entry.part1 };
  const locales = retainedLocales(entry.locales);
  if (locales) next.locales = locales;
  return next;
}

/**
 * What survives of translations when their texts are removed: media refs (the files are still in
 * Storage) and the greeting version, so a greeting added back later never reuses an old clip key.
 */
function retainedLocales(locales: CatalogEntry['locales']): CatalogEntry['locales'] | undefined {
  const kept: NonNullable<CatalogEntry['locales']> = {};
  for (const [lang, locale] of Object.entries(locales ?? {})) {
    const next: CatalogLocale = {};
    if (locale.assets && Object.keys(locale.assets).length > 0) next.assets = JSON.parse(JSON.stringify(locale.assets));
    if (locale.part1) next.part1 = { version: locale.part1.version };
    if (Object.keys(next).length > 0) kept[lang] = next;
  }
  return Object.keys(kept).length > 0 ? kept : undefined;
}

/**
 * Replaces the entry's metadata with the uploaded file (the JSON is the source of truth; media
 * refs are kept). The Part 1 version auto-increments whenever the greeting text or tone changes,
 * which changes the audio cache key, so every device fetches the new greeting. Each translation
 * keeps its own greeting version (it changes only when that translation's text changes).
 */
export function applyMetadata(entry: CatalogEntry | undefined, key: string, meta: CatalogMetadata): CatalogEntry {
  const { part1, locales, ...fields } = meta;
  const next: CatalogEntry = { key, ...JSON.parse(JSON.stringify(fields)) };
  if (entry?.assets) next.assets = JSON.parse(JSON.stringify(entry.assets));
  if (entry?.image) next.image = { ...entry.image };
  if (part1) {
    const previous = entry?.part1;
    const tone = part1.tone ?? previous?.tone ?? 'encouraging';
    const changed = !previous || previous.text !== part1.text || previous.tone !== tone;
    const baseVersion = previous?.version ?? 1;
    const version = Math.max(part1.version ?? 1, changed && previous ? baseVersion + 1 : baseVersion);
    next.part1 = { text: part1.text, tone, version };
  }

  const nextLocales = mergeLocaleTexts(retainedLocales(entry?.locales) ?? {}, entry, locales);
  if (Object.keys(nextLocales).length > 0) next.locales = nextLocales;
  return next;
}

/**
 * Adds or replaces only the translated texts of an existing entry (seed script): every other
 * field, media ref and language not listed is kept as is.
 */
export function applyLocaleTexts(
  entry: CatalogEntry,
  locales: Record<string, CatalogLocaleMetadata>
): CatalogEntry {
  const base: NonNullable<CatalogEntry['locales']> = JSON.parse(JSON.stringify(entry.locales ?? {}));
  const nextLocales = mergeLocaleTexts(base, entry, locales);
  const next: CatalogEntry = JSON.parse(JSON.stringify(entry));
  if (Object.keys(nextLocales).length > 0) next.locales = nextLocales;
  return next;
}

function mergeLocaleTexts(
  base: NonNullable<CatalogEntry['locales']>,
  entry: CatalogEntry | undefined,
  locales: Record<string, CatalogLocaleMetadata> | undefined
): NonNullable<CatalogEntry['locales']> {
  for (const [lang, locale] of Object.entries(locales ?? {})) {
    const { part1: greeting, ...texts } = locale;
    const previous = entry?.locales?.[lang]?.part1;
    const merged: CatalogLocale = { ...base[lang], ...JSON.parse(JSON.stringify(texts)) };
    if (greeting) {
      const baseVersion = previous?.version ?? 1;
      const changed = previous !== undefined && previous.text !== greeting.text;
      merged.part1 = {
        text: greeting.text,
        version: Math.max(greeting.version ?? 1, changed ? baseVersion + 1 : baseVersion),
      };
    }
    base[lang] = merged;
  }
  return base;
}
