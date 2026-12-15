import * as FileSystem from 'expo-file-system/legacy';
import { httpsCallable } from 'firebase/functions';
import { functions, ensureAuth } from './firebase';
import { localAudioPath } from './assetSync';
import { audioFileExists, downloadAudioClip } from './part1Audio';
import { ToneOption, VoiceOption } from '../types';
import { DEFAULT_LANGUAGE, getLanguage, type Language } from '../i18n';
import { normalizeNameToken } from '../utils/nameToken';
import { PRAISE_CLIP_COUNT, buildPraiseAudioKey } from '../utils/praiseKey';

/**
 * Personalized praise clips ("Good job, Lia!") the player plays at 50% and 100% of the hourglass.
 * Like greetings, they are generated once on the server and kept on the device, so playback is
 * offline. Missing clips just mean a silent hourglass.
 */

export interface PraiseVoice {
  childName: string;
  tone?: ToneOption;
  voice?: VoiceOption;
}

interface GeneratePraiseAudioResponse {
  results: { index: number; storagePath: string | null; cacheKey: string; status: 'ready' | 'generating' }[];
}

const AUDIO_DIR = `${FileSystem.documentDirectory}audio/`;
// The server defaults match, so a routine without tone/voice still maps to the same clips.
const DEFAULT_TONE: ToneOption = 'cheerful';
const DEFAULT_VOICE: VoiceOption = 'woman';

function praiseKeys(child: PraiseVoice, language: Language): string[] {
  const name = child.childName.trim();
  const token = normalizeNameToken(name);
  return Array.from({ length: PRAISE_CLIP_COUNT }, (_, index) =>
    buildPraiseAudioKey(index, token, child.tone ?? DEFAULT_TONE, child.voice ?? DEFAULT_VOICE, language)
  );
}

/** Local paths of every praise clip `child` should have in the family language. */
export function localPraiseAudioPaths(child: PraiseVoice, language: Language = getLanguage()): string[] {
  if (!child.childName.trim()) return [];
  return praiseKeys(child, language).map(localAudioPath);
}

/** Praise clips already on the device (possibly none). */
export async function getReadyPraiseAudioPaths(child: PraiseVoice): Promise<string[]> {
  const paths = localPraiseAudioPaths(child);
  const ready = await Promise.all(paths.map((path) => audioFileExists(path)));
  return paths.filter((_, index) => ready[index]);
}

/** Downloads the child's missing praise clips (one callable round-trip; generates them once). */
export async function ensurePraiseAudioReady(child: PraiseVoice): Promise<void> {
  const name = child.childName.trim();
  if (!name) return;
  const language = getLanguage();
  const keys = praiseKeys(child, language);
  const present = await Promise.all(keys.map((key) => audioFileExists(localAudioPath(key))));
  if (present.every(Boolean)) return;

  try {
    await ensureAuth();
    const generatePraiseAudio = httpsCallable<Record<string, unknown>, GeneratePraiseAudioResponse>(
      functions,
      'generatePraiseAudio'
    );
    const { data } = await generatePraiseAudio({
      childName: name,
      tone: child.tone ?? DEFAULT_TONE,
      voice: child.voice ?? DEFAULT_VOICE,
      ...(language === DEFAULT_LANGUAGE ? {} : { lang: language }),
    });
    const wanted = new Set(keys);
    await Promise.allSettled(
      data.results.map(async (item) => {
        // Only keep clips whose key matches ours (a server on another phrase version is skipped).
        if (item.status !== 'ready' || !item.storagePath || !wanted.has(item.cacheKey)) return;
        await downloadAudioClip(localAudioPath(item.cacheKey), item.storagePath);
      })
    );
  } catch (err) {
    console.warn(`[PraiseAudio] Failed to ensure praise clips for "${name}":`, err);
  }
}

/** Deletes praise clips for an old name, tone, voice, language or phrase version. */
export async function prunePraiseAudio(keepPaths: string[]): Promise<number> {
  const keep = new Set(keepPaths.map((path) => path.slice(path.lastIndexOf('/') + 1)));
  let names: string[];
  try {
    names = await FileSystem.readDirectoryAsync(AUDIO_DIR);
  } catch {
    return 0;
  }
  const stale = names.filter((name) => name.startsWith('praise') && !keep.has(name));
  await Promise.allSettled(stale.map((name) => FileSystem.deleteAsync(`${AUDIO_DIR}${name}`, { idempotent: true })));
  return stale.length;
}
