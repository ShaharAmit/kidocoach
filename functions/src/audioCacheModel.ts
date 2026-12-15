/**
 * Where greeting clips live. Each child name has a folder, and inside it one per TTS voice (the
 * clip depends on the voice, not on the avatar, so avatars sharing a voice share clips). The
 * console is browsable and lookups stay a direct get by path:
 *
 *   Firestore  audio_cache/{folder}/{ttsVoice}/{cacheKey}     (the voice is the collection)
 *   Storage    audio/{folder}/{ttsVoice}/{cacheKey}.wav
 *
 * Firestore TTL is per collection group, so every TTS voice needs an `expireAt` TTL entry in
 * firestore.indexes.json (tests/audioCache.test.cjs checks it).
 * Clips are shared by every family with the same name (not tied to an account). `folder` is the
 * lowercased name with spaces, apostrophes, dots and hyphens as `_`, which is exactly what the
 * name part of the cache key encodes, so the folder can also be recovered from a key alone
 * (migration of the old flat `audio_cache/{cacheKey}` + `audio/{cacheKey}.wav` layout).
 */

export const AUDIO_CACHE_COLLECTION = 'audio_cache';

/**
 * App voice id → Gemini TTS voice. The app id is what profiles, requests and cache keys carry
 * (the app and older builds accept only these ids, so they are never renamed); the TTS voice is
 * an implementation detail that names the folders. A new voice gets a new app id (e.g.
 * `woman_2`), an entry here and a TTL entry, and must be added to the app's VoiceOption first.
 */
export const VOICE_CATALOG = {
  woman: { ttsVoice: 'Aoede' },
  man: { ttsVoice: 'Kore' },
} as const;

export type AppVoice = keyof typeof VOICE_CATALOG;

export function isAppVoice(value: unknown): value is AppVoice {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(VOICE_CATALOG, value);
}

export function ttsVoiceName(voice: AppVoice): string {
  return VOICE_CATALOG[voice].ttsVoice;
}

/** Folder / collection id of a voice: the TTS voice name, lowercased (`aoede`). */
export function voiceFolder(voice: AppVoice): string {
  return ttsVoiceName(voice).toLowerCase();
}

export function allVoiceFolders(): string[] {
  return Object.values(VOICE_CATALOG).map((entry) => entry.ttsVoice.toLowerCase());
}

const SEPARATOR = /[\s'.\-_]/;

/** Same character mapping as the cache key's name token (`normalizeNameToken`), but readable. */
export function greetingFolder(childName: string): string {
  return Array.from(childName.normalize('NFC').trim().toLowerCase())
    .map((char) => (SEPARATOR.test(char) ? '_' : char))
    .join('');
}

/**
 * Encodes a name for the cache key: a–z/0–9 kept, separators `_`, anything else `0` + 6 hex.
 * Self-contained: tests compare it with the client copy in services/part1Audio.ts.
 */
export function normalizeNameToken(childName: string): string {
  return Array.from(childName.normalize('NFC').trim().toLowerCase())
    .map((char) => {
      if (/[a-z0-9]/.test(char)) return char;
      if (/[\s'.\-_]/.test(char)) return '_';
      return `0${(char.codePointAt(0) ?? 0).toString(16).padStart(6, '0')}`;
    })
    .join('');
}

/** Inverse of {@link normalizeNameToken} up to separators. Names contain no digits, so `0` always starts a code. */
export function folderFromNameToken(token: string): string | null {
  let out = '';
  for (let i = 0; i < token.length; i += 1) {
    if (token[i] !== '0') {
      out += token[i];
      continue;
    }
    const hex = token.slice(i + 1, i + 7);
    if (!/^[0-9a-f]{6}$/.test(hex)) return null;
    out += String.fromCodePoint(parseInt(hex, 16));
    i += 6;
  }
  return out || null;
}

/**
 * The name folder of an existing `p1_{activity}_{name}_{tone}_{voice}[_vN][_lang]` key, using the
 * activity, tone and voice stored on its cache doc. `null` when the key doesn't fit.
 */
export function folderFromCacheKey(cacheKey: string, activityKey: string, tone: string, voice: string): string | null {
  const activity = activityKey.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
  const prefix = `p1_${activity}_`;
  const tail = `_${tone}_${voice}`;
  if (!cacheKey.startsWith(prefix)) return null;
  const end = cacheKey.lastIndexOf(tail);
  if (end <= prefix.length) return null;
  return folderFromNameToken(cacheKey.slice(prefix.length, end));
}

/** A Firestore doc id and Storage path segment: no `/`, not `.`/`..`, not `__…__`. */
export function isSafeFolder(folder: string): boolean {
  return folder.length > 0 && folder.length <= 200 && !folder.includes('/') && !/^\.+$/.test(folder) && !/^__.*__$/.test(folder);
}

export function greetingDocPath(folder: string, voice: AppVoice, cacheKey: string): string {
  return `${AUDIO_CACHE_COLLECTION}/${folder}/${voiceFolder(voice)}/${cacheKey}`;
}

export function greetingStoragePath(folder: string, voice: AppVoice, cacheKey: string): string {
  return `audio/${folder}/${voiceFolder(voice)}/${cacheKey}.wav`;
}
