import { initializeApp } from 'firebase-admin/app';
import { getAuth, type UserRecord } from 'firebase-admin/auth';
import { FieldValue, Timestamp, getFirestore, type DocumentReference } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { sign as cryptoSign } from 'crypto';
import { onCall, onRequest, HttpsError, CallableRequest } from 'firebase-functions/v2/https';
import { onDocumentDeleted } from 'firebase-functions/v2/firestore';
import { onObjectDeleted, onObjectFinalized, type StorageObjectData } from 'firebase-functions/v2/storage';
import { setGlobalOptions } from 'firebase-functions/v2';
import { defineSecret, defineString } from 'firebase-functions/params';
import { GoogleGenAI } from '@google/genai';
import {
  applyAssetDeletion,
  applyAssetUpload,
  applyImageDeletion,
  applyImageUpload,
  applyMetadata,
  clearMetadata,
  isCatalogLocale,
  parseCatalogObjectPath,
  validateCatalogMetadata,
  type CatalogActivities,
  type CatalogEntry,
} from './catalogModel';

import {
  CHILD_COLLECTIONS, PRIMARY_CHILD_FIELDS, PRIMARY_CHILD_ID, appleCallbackIntentUrl, childIdsOfUserDoc, parseChildId,
} from './familyModel';

initializeApp();

// Hard ceiling on parallel instances so a flood of calls cannot scale Gemini spend unbounded.
setGlobalOptions({ maxInstances: 10 });

export { createPaddleCheckout, createPaddlePortal, getWebBilling, syncPaddlePurchases } from './billing';
export { processAnalyticsDeletions } from './analyticsDeletion';
import { cancelPaddleBilling, deleteRevenueCatCustomer, paddleApiKeySecrets, revenueCatSecretKey } from './billing';
export {
  approveAffiliateCommissions, checkAffiliateCode, claimAffiliateReferral, createAffiliateAccount,
  getAffiliateSummary, paddleWebhook, trackAffiliateClick, updateAffiliateSettings,
} from './affiliates';
import { deleteAffiliateAttribution } from './affiliates';
import {
  AUDIO_CACHE_COLLECTION,
  type AppVoice,
  greetingDocPath,
  greetingFolder,
  greetingStoragePath,
  isAppVoice,
  normalizeNameToken,
  ttsVoiceName,
} from './audioCacheModel';
import { queueAnalyticsDeletion } from './analyticsDeletion';
import { PRAISE_CLIP_COUNT, buildPraiseAudioKey, hasPraisePhrases, praiseText } from './praiseModel';
import { suppressLead } from './earlyAccess';
export { accountLaunchEmails, submitEarlyAccessLead, updateEarlyAccessPreference } from './earlyAccess';

const db = getFirestore();
const projectId = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT;
const geminiModel = 'gemini-3.8-flash-tts';

if (!projectId) {
  throw new Error('Missing GCP project id (GCLOUD_PROJECT / GCP_PROJECT).');
}

// gemini-3.8-flash-tts is only served from the global Vertex AI endpoint (404 in us-central1).
const geminiClient = new GoogleGenAI({
  vertexai: true,
  project: projectId,
  location: 'global',
});

type Tone = 'cheerful' | 'encouraging' | 'calm';
type Voice = AppVoice;
type AudioStatus = 'ready' | 'generating';

const DAY_MS = 24 * 60 * 60 * 1000;
/** audio_cache docs expire after a year without any device requesting them (Firestore TTL on `expireAt`). */
const AUDIO_CACHE_TTL_MS = 365 * DAY_MS;
/** Only rewrite `expireAt` on cache hits when it is this stale, to avoid a write per request. */
const AUDIO_CACHE_TTL_REFRESH_MS = 30 * DAY_MS;
/** A `generating` claim older than this is assumed to belong to a crashed invocation. */
const STALE_GENERATION_CLAIM_MS = 3 * 60 * 1000;
/** New (non-cached) clips a single Firebase user may synthesize per UTC day. */
const DAILY_GENERATION_LIMIT_PER_USER = 60;
const MAX_ACTIVITY_KEYS_PER_BATCH = 20;
const MAX_CHILD_NAME_LENGTH = 30;
const CHILD_NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}' .-]*$/u;

// Sign in with Apple server credentials (developer.apple.com > Keys, "Sign in with Apple" enabled).
// The client ID is the iOS bundle ID because native authorization codes are issued to the app.
const appleSignInPrivateKey = defineSecret('APPLE_SIGN_IN_PRIVATE_KEY');
const appleTeamId = defineString('APPLE_TEAM_ID');
const appleKeyId = defineString('APPLE_KEY_ID');
const appleClientId = defineString('APPLE_CLIENT_ID', { default: 'com.kidocoach.app' });
// Services ID used by Sign in with Apple outside iOS (website, Android app); see ADR-027.
const appleServiceId = defineString('APPLE_SERVICE_ID', { default: 'com.kidocoach.web' });
const androidPackage = defineString('ANDROID_APP_PACKAGE', { default: 'com.kidocoach.app' });
const APP_URL_SCHEME = 'kidocoach';
/** Which Apple client a grant was issued to: the iOS app (bundle ID) or the Services ID. */
type AppleClient = 'app' | 'service';
const APPLE_AUTH_BASE_URL = 'https://appleid.apple.com/auth';
const MAX_APPLE_AUTHORIZATION_CODE_LENGTH = 2048;

interface Part1AudioResult {
  storagePath: string | null;
  cacheKey: string;
  status: AudioStatus;
}

interface GenerateRoutinePart1AudioRequest {
  childName: string;
  activityKeys: string[];
  tone?: Tone;
  voice?: Voice;
  /** Greeting language of every key (a catalog locale such as `es`); absent = English. */
  lang?: string;
}

interface GenerateRoutinePart1AudioResponse {
  results: Array<{
    activityKey: string;
    storagePath: string | null;
    cacheKey: string;
    status: AudioStatus;
  }>;
}

interface AwardRoutineStepStarRequest {
  userId: string;
  /** Owner of the stars; omitted for the primary child and by builds before multi-child. */
  childId?: string;
  routineId: string;
  date: string;
  segment: 'morning' | 'evening';
  stepIndex: number;
  stepId: string;
  stars?: number;
}

interface AwardRoutineStepStarResponse {
  totalStars: number;
  awarded: boolean;
}

function pcm16ToWav(pcmData: Buffer, sampleRate = 24000, channels = 1, bitsPerSample = 16): Buffer {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const wavHeader = Buffer.alloc(44);

  wavHeader.write('RIFF', 0);
  wavHeader.writeUInt32LE(36 + pcmData.length, 4);
  wavHeader.write('WAVE', 8);
  wavHeader.write('fmt ', 12);
  wavHeader.writeUInt32LE(16, 16); // PCM fmt chunk size
  wavHeader.writeUInt16LE(1, 20); // Audio format: PCM
  wavHeader.writeUInt16LE(channels, 22);
  wavHeader.writeUInt32LE(sampleRate, 24);
  wavHeader.writeUInt32LE(byteRate, 28);
  wavHeader.writeUInt16LE(blockAlign, 32);
  wavHeader.writeUInt16LE(bitsPerSample, 34);
  wavHeader.write('data', 36);
  wavHeader.writeUInt32LE(pcmData.length, 40);

  return Buffer.concat([wavHeader, pcmData]);
}

/**
 * Normalizes TTS output to a canonical 44-byte-header PCM WAV (the layout the client's
 * `getWavAudioDuration` parses). Gemini 3.8 TTS returns a full WAV whose `data` chunk is followed
 * by trailing bytes; wrapping that whole buffer as PCM would bake its header and trailer into the
 * clip as audible noise. Older models returned raw PCM16, which is wrapped as before.
 */
function ttsAudioToWav(audio: Buffer): Buffer {
  if (audio.length < 12 || audio.toString('ascii', 0, 4) !== 'RIFF' || audio.toString('ascii', 8, 12) !== 'WAVE') {
    return pcm16ToWav(audio);
  }

  let format: { audioFormat: number; channels: number; sampleRate: number; bitsPerSample: number } | null = null;
  let offset = 12;
  while (offset + 8 <= audio.length) {
    const chunkId = audio.toString('ascii', offset, offset + 4);
    const chunkSize = audio.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (chunkId === 'fmt ' && body + 16 <= audio.length) {
      format = {
        audioFormat: audio.readUInt16LE(body),
        channels: audio.readUInt16LE(body + 2),
        sampleRate: audio.readUInt32LE(body + 4),
        bitsPerSample: audio.readUInt16LE(body + 14),
      };
    } else if (chunkId === 'data') {
      if (!format || format.audioFormat !== 1) {
        throw new Error('TTS returned a non-PCM WAV.');
      }
      const pcm = audio.subarray(body, Math.min(audio.length, body + chunkSize));
      return pcm16ToWav(pcm, format.sampleRate, format.channels, format.bitsPerSample);
    }
    offset = body + chunkSize + (chunkSize % 2);
  }
  throw new Error('TTS returned a WAV without a data chunk.');
}

function extractAudioBuffer(response: unknown): Buffer {
  const candidates = (response as { candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string | Uint8Array | Buffer } }> } }> }).candidates;
  if (!candidates?.length) {
    throw new Error('Gemini returned no candidates.');
  }

  const parts = candidates[0].content?.parts;
  if (!parts?.length) {
    throw new Error('Gemini returned no audio parts.');
  }

  const audioPart = parts.find((part) => part.inlineData?.data);
  const data = audioPart?.inlineData?.data;
  if (!data) {
    throw new Error('Gemini returned no inline audio data.');
  }

  if (Buffer.isBuffer(data)) {
    return data;
  }

  if (typeof data === 'string') {
    return Buffer.from(data, 'base64');
  }

  return Buffer.from(data);
}

/**
 * Delivery direction for `speechMetadata.style`. Gemini 3.8 TTS speaks the text part verbatim,
 * so direction must never be concatenated into the transcript or it gets read aloud.
 */
function buildToneStyle(tone: Tone | undefined): string {
  if (tone === 'encouraging') return 'encouraging and supportive, speaking warmly to a young child';
  if (tone === 'calm') return 'calm and gentle, speaking softly to a young child';
  return 'cheerful and enthusiastic, speaking warmly to a young child';
}

function mapVoiceToGemini(voice: Voice | undefined): string {
  return ttsVoiceName(voice ?? 'woman');
}

/**
 * Cache-key-safe, collision-free name token. MUST stay identical to `utils/nameToken.ts` in the
 * app. ASCII letters/digits pass through and separators become `_` (unchanged for Latin names);
 * every other character becomes `0` + 6 hex digits, so distinct non-Latin names (e.g. Hebrew)
 * never share one audio clip. Validated names contain no digits, so the encoding is unambiguous.
 */
function requireUid(request: CallableRequest<unknown>): string {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Authentication is required.');
  }
  return uid;
}

function base64Url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

/** Short-lived ES256 client secret for Apple's token/revoke endpoints. */
function createAppleClientSecret(clientId: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'ES256', kid: appleKeyId.value() }));
  const payload = base64Url(JSON.stringify({
    iss: appleTeamId.value(),
    iat: now,
    exp: now + 300,
    aud: 'https://appleid.apple.com',
    sub: clientId,
  }));
  const signingInput = `${header}.${payload}`;
  // Secrets pasted as a single line keep literal "\n" escapes.
  const privateKey = appleSignInPrivateKey.value().replace(/\\n/g, '\n');
  const signature = cryptoSign('sha256', Buffer.from(signingInput), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${signingInput}.${base64Url(signature)}`;
}

async function postAppleAuth(
  endpoint: 'token' | 'revoke',
  client: AppleClient,
  params: Record<string, string>
): Promise<Response> {
  // Apple only accepts a code or token from the client it was issued to.
  const clientId = client === 'service' ? appleServiceId.value() : appleClientId.value();
  return fetch(`${APPLE_AUTH_BASE_URL}/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: createAppleClientSecret(clientId),
      ...params,
    }),
  });
}

/**
 * Apple's revoke endpoint answers 200 even for unknown tokens/clients, so success here only rules
 * out transport/server errors. Config validity is proven earlier: a refresh token is only stored
 * after Apple's token endpoint (which does validate the client secret) accepted the exchange.
 */
async function revokeAppleRefreshToken(refreshToken: string, client: AppleClient): Promise<boolean> {
  try {
    const response = await postAppleAuth('revoke', client, { token: refreshToken, token_type_hint: 'refresh_token' });
    if (response.ok) return true;
    console.warn(`[Apple] Token revocation failed with HTTP ${response.status}: ${await response.text()}`);
  } catch (err) {
    console.warn('[Apple] Token revocation request failed:', err);
  }
  return false;
}

function hasAppleProvider(user: UserRecord | null): boolean {
  return user?.providerData.some((provider) => provider.providerId === 'apple.com') ?? false;
}

async function getAuthUserOrNull(uid: string): Promise<UserRecord | null> {
  try {
    return await getAuth().getUser(uid);
  } catch (err: unknown) {
    if ((err as { code?: string }).code === 'auth/user-not-found') return null;
    throw err;
  }
}

function validateChildName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.normalize('NFC').trim() : '';
  if (!name) {
    throw new HttpsError('invalid-argument', 'Missing required field: childName');
  }
  if (name.length > MAX_CHILD_NAME_LENGTH || !CHILD_NAME_PATTERN.test(name)) {
    throw new HttpsError(
      'invalid-argument',
      `childName must be 1-${MAX_CHILD_NAME_LENGTH} letters (spaces, apostrophes, dots and hyphens allowed).`
    );
  }
  return name;
}

function parseTone(raw: unknown): Tone | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (raw === 'cheerful' || raw === 'encouraging' || raw === 'calm') return raw;
  throw new HttpsError('invalid-argument', 'tone must be cheerful, encouraging or calm.');
}

/** `undefined` for English (the default); otherwise a catalog locale such as `es` or `he`. */
function parseGreetingLanguage(raw: unknown): string | undefined {
  if (raw === undefined || raw === null || raw === 'en') return undefined;
  if (isCatalogLocale(raw)) return raw;
  throw new HttpsError('invalid-argument', 'lang must be a two-letter language code.');
}

function parseVoice(raw: unknown): Voice | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (isAppVoice(raw)) return raw;
  throw new HttpsError('invalid-argument', 'voice must be woman or man.');
}

function expireAtFromNow(): Timestamp {
  return Timestamp.fromMillis(Date.now() + AUDIO_CACHE_TTL_MS);
}

type GenerationClaim =
  | { action: 'ready'; storagePath?: string }
  | { action: 'in-progress' }
  | { action: 'generate'; previousStoragePath?: string };

/**
 * Bumped when the synthesis request changes in a way that invalidates clips already cached. v2
 * moved tone into `speechMetadata.style`: before that, gemini-3.8-flash-tts spoke the
 * "Say in a … way:" direction aloud, so only those clips are regenerated (once). Clips from older
 * models never carried that bug and stay cached.
 */
const TTS_PROMPT_VERSION = 2;

function isReusableReadyClip(data: Record<string, unknown>): boolean {
  return data.ttsModel !== 'gemini-3.8-flash-tts' || data.ttsPromptVersion === TTS_PROMPT_VERSION;
}

function storedPath(data: Record<string, unknown> | undefined): string | undefined {
  const path = data?.storagePath;
  return typeof path === 'string' && path.startsWith('audio/') ? path : undefined;
}

/**
 * Atomically resolves a cache entry: returns `ready` (refreshing its TTL), `in-progress` when a
 * live invocation already owns it, or claims it with `status: 'generating'` after charging the
 * caller's daily generation quota. Cache hits never consume quota.
 */
async function claimAudioGeneration(
  uid: string,
  cacheRef: DocumentReference,
  claimFields: Record<string, unknown>
): Promise<GenerationClaim> {
  const today = new Date().toISOString().slice(0, 10);
  const quotaRef = db.collection('rate_limits').doc(`tts_${uid}_${today}`);

  return db.runTransaction(async (tx) => {
    const [snap, quotaSnap] = await Promise.all([tx.get(cacheRef), tx.get(quotaRef)]);
    const data = snap.data();

    if (snap.exists && data?.status === 'ready' && isReusableReadyClip(data)) {
      const expireAtMs = (data.expireAt as Timestamp | undefined)?.toMillis() ?? 0;
      if (expireAtMs - Date.now() < AUDIO_CACHE_TTL_MS - AUDIO_CACHE_TTL_REFRESH_MS) {
        tx.update(cacheRef, { expireAt: expireAtFromNow() });
      }
      return { action: 'ready', storagePath: storedPath(data) };
    }

    const claimedAtMs =
      (data?.claimedAt as Timestamp | undefined)?.toMillis() ??
      (data?.createdAt as Timestamp | undefined)?.toMillis() ??
      0;
    if (snap.exists && data?.status === 'generating' && Date.now() - claimedAtMs < STALE_GENERATION_CLAIM_MS) {
      return { action: 'in-progress' };
    }

    const used = Number(quotaSnap.data()?.count ?? 0);
    if (used >= DAILY_GENERATION_LIMIT_PER_USER) {
      throw new HttpsError('resource-exhausted', 'Daily voice generation limit reached. Try again tomorrow.');
    }

    tx.set(
      quotaRef,
      {
        uid,
        count: FieldValue.increment(1),
        expireAt: Timestamp.fromMillis(Date.now() + 2 * DAY_MS),
      },
      { merge: true }
    );
    tx.set(
      cacheRef,
      {
        ...claimFields,
        status: 'generating',
        claimedAt: FieldValue.serverTimestamp(),
        createdAt: data?.createdAt ?? FieldValue.serverTimestamp(),
        expireAt: expireAtFromNow(),
      },
      { merge: true }
    );
    return { action: 'generate', previousStoragePath: storedPath(data) };
  });
}

const CATALOG_DOC_PATH = 'catalog/activities';
// Short on purpose: each callable runs on its own instances, which a catalog write cannot
// invalidate; clients additionally reject clips whose key does not match their own.
const CATALOG_CACHE_TTL_MS = 5 * 1000;
let catalogCache: { activities: CatalogActivities; fetchedAt: number } | null = null;

async function loadCatalogActivities(): Promise<CatalogActivities> {
  if (catalogCache && Date.now() - catalogCache.fetchedAt < CATALOG_CACHE_TTL_MS) {
    return catalogCache.activities;
  }
  try {
    const snap = await db.doc(CATALOG_DOC_PATH).get();
    const activities = (snap.exists ? snap.get('activities') : undefined) as CatalogActivities | undefined;
    catalogCache = { activities: activities ?? {}, fetchedAt: Date.now() };
  } catch (err) {
    console.warn('[catalog] Failed to read catalog, using last known copy:', err);
    if (!catalogCache) throw new HttpsError('unavailable', 'Activity catalog is unavailable. Try again.');
  }
  return catalogCache.activities;
}

type Part1Template = { text: string; tone: Tone; version: number };

/**
 * Greetings come only from the Firestore catalog; no activity is hardcoded on the server. A
 * translation (`lang`) is never replaced by English here: the app asks for the language of the
 * videos it holds, and a different greeting would not match them. Tone is shared with English.
 */
async function resolvePart1Template(activityKey: string, lang?: string): Promise<Part1Template | null> {
  const entry = (await loadCatalogActivities())[activityKey];
  if (!entry?.part1?.text) return null;
  if (!lang) return { text: entry.part1.text, tone: entry.part1.tone, version: entry.part1.version ?? 1 };
  const greeting = entry.locales?.[lang]?.part1;
  if (!greeting?.text) return null;
  return { text: greeting.text, tone: entry.part1.tone, version: greeting.version ?? 1 };
}

function buildPart1AudioKey(
  activityKey: string,
  childName: string,
  tone: Tone,
  voice: Voice,
  version: number,
  lang?: string
): string {
  const normalizedName = normalizeNameToken(childName);
  const normalizedActivity = activityKey.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
  // Version 1 keeps the original key so clips cached before greeting versioning stay valid.
  const versionSuffix = version > 1 ? `_v${version}` : '';
  // English has no suffix, so clips cached before languages existed stay valid.
  const languageSuffix = lang ? `_${lang}` : '';
  // MUST stay identical to `buildPart1AudioKey` in services/part1Audio.ts.
  return `p1_${normalizedActivity}_${normalizedName}_${tone}_${voice}${versionSuffix}${languageSuffix}`;
}

/**
 * Validate a generated WAV buffer server-side: a minimal RIFF/WAVE header plus enough
 * audio payload to be a real clip (guards against empty / malformed synthesis output).
 */
function isValidWavBuffer(buffer: Buffer): boolean {
  const MIN_WAV_BYTES = 1024; // header (44B) + a small amount of PCM
  if (buffer.length < MIN_WAV_BYTES) return false;
  if (buffer.toString('ascii', 0, 4) !== 'RIFF') return false;
  if (buffer.toString('ascii', 8, 12) !== 'WAVE') return false;
  return true;
}

async function synthesizeWithGeminiTts(
  text: string,
  tone: Tone | undefined,
  voice: Voice | undefined
): Promise<Buffer> {
  let lastError: Error | null = null;
  const selectedVoice = mapVoiceToGemini(voice);
  const style = buildToneStyle(tone);

  // Gemini Flash TTS can occasionally return no audio; retry a few times.
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await geminiClient.models.generateContent({
        model: geminiModel,
        contents: [{ role: 'user', parts: [{ text, speechMetadata: { style } }] }],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: selectedVoice,
              },
            },
          },
        },
      });

      return extractAudioBuffer(response);
    } catch (err: unknown) {
      lastError = err instanceof Error ? err : new Error('Unknown Gemini TTS error');
    }
  }

  throw lastError || new Error('Gemini TTS failed after retries.');
}

/**
 * Internal helper to generate or fetch Part 1 TTS audio for a specific activity & child name.
 * Generated clips are private Storage objects; clients fetch them with an authenticated
 * `getDownloadURL(storagePath)`, never through a public URL.
 */
async function generatePart1AudioInternal(
  uid: string,
  childName: string,
  activityKey: string,
  tone?: Tone,
  voice?: Voice,
  lang?: string
): Promise<Part1AudioResult> {
  const template = await resolvePart1Template(activityKey, lang);
  if (!template) {
    throw new HttpsError('invalid-argument', `Unknown activityKey${lang ? ` for ${lang}` : ''}: ${activityKey}`);
  }

  const selectedTone = tone ?? template.tone;
  const selectedVoice = voice ?? 'woman';
  return resolveOrGenerateClip(uid, {
    label: 'part1Audio',
    childName,
    cacheKey: buildPart1AudioKey(activityKey, childName, selectedTone, selectedVoice, template.version, lang),
    text: template.text.replace(/\{name\}/g, childName),
    tone: selectedTone,
    voice: selectedVoice,
    fields: { type: 'part1', activityKey, ...(lang ? { lang } : {}) },
  });
}

interface ClipRequest {
  /** Log prefix. */
  label: string;
  childName: string;
  cacheKey: string;
  /** Spoken verbatim. */
  text: string;
  tone: Tone;
  voice: Voice;
  /** Stored on the cache doc and as Storage metadata; never the child's name. */
  fields: Record<string, string>;
}

/**
 * Returns a cached clip or synthesizes it once (`status: 'generating'` claim first, so parallel
 * requests never generate it twice). Clips live in the child's name folder, per voice.
 */
async function resolveOrGenerateClip(uid: string, clip: ClipRequest): Promise<Part1AudioResult> {
  const { label, cacheKey, tone: selectedTone, voice: selectedVoice, fields } = clip;
  const folder = greetingFolder(clip.childName);
  const storagePath = greetingStoragePath(folder, selectedVoice, cacheKey);
  const cacheRef = db.doc(greetingDocPath(folder, selectedVoice, cacheKey));

  // Data minimization: the doc never stores the child's name in plain text.
  const claim = await claimAudioGeneration(uid, cacheRef, {
    id: cacheKey,
    ...fields,
    tone: selectedTone,
    voice: selectedVoice,
    storagePath,
  });

  if (claim.action === 'ready') {
    return { storagePath: claim.storagePath ?? storagePath, cacheKey, status: 'ready' };
  }
  if (claim.action === 'in-progress') {
    return { storagePath: null, cacheKey, status: 'generating' };
  }

  try {
    const rawAudio = await synthesizeWithGeminiTts(clip.text, selectedTone, selectedVoice);
    const audioBuffer = ttsAudioToWav(rawAudio);

    if (!isValidWavBuffer(audioBuffer)) {
      throw new Error('Generated audio failed WAV validation.');
    }

    await getStorage().bucket().file(storagePath).save(audioBuffer, {
      resumable: false,
      contentType: 'audio/wav',
      metadata: {
        metadata: {
          ...fields,
          ttsProvider: 'gemini',
          ttsModel: geminiModel,
          ttsVoice: mapVoiceToGemini(selectedVoice),
          ttsTone: selectedTone,
          generatedAt: new Date().toISOString(),
        },
      },
    });

    await cacheRef.set(
      {
        status: 'ready',
        ttsModel: geminiModel,
        ttsPromptVersion: TTS_PROMPT_VERSION,
        updatedAt: FieldValue.serverTimestamp(),
        expireAt: expireAtFromNow(),
      },
      { merge: true }
    );

    // A clip regenerated at a new path (e.g. an older layout) leaves its old file behind.
    const previous = claim.previousStoragePath;
    if (previous && previous !== storagePath) {
      await getStorage().bucket().file(previous).delete({ ignoreNotFound: true }).catch((err) =>
        console.warn(`[${label}] Could not delete replaced clip ${previous}:`, err)
      );
    }

    console.info(`[${label}] Generated: ${cacheKey}`);
    return { storagePath, cacheKey, status: 'ready' };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error(`[${label}] Error for ${cacheKey}:`, message);

    // Release the claim so a later attempt can retry.
    await cacheRef.set(
      { status: 'error', updatedAt: FieldValue.serverTimestamp() },
      { merge: true }
    );

    throw new HttpsError('internal', 'Audio generation failed.');
  }
}

/**
 * Firebase Cloud Function: generateRoutinePart1Audio
 *
 * The only Part 1 greeting callable: synthesizes (or returns cached) greetings for 1–20 activities.
 */
export const generateRoutinePart1Audio = onCall(
  { timeoutSeconds: 120, memory: '512MiB', maxInstances: 5 },
  async (
    request: CallableRequest<GenerateRoutinePart1AudioRequest>
  ): Promise<GenerateRoutinePart1AudioResponse> => {
    const uid = requireUid(request);
    const childName = validateChildName(request.data?.childName);
    const tone = parseTone(request.data?.tone);
    const voice = parseVoice(request.data?.voice);
    const lang = parseGreetingLanguage(request.data?.lang);
    const rawKeys = request.data?.activityKeys;

    if (!Array.isArray(rawKeys) || rawKeys.length === 0) {
      throw new HttpsError('invalid-argument', 'Missing or empty activityKeys array');
    }
    const activityKeys = Array.from(
      new Set(rawKeys.filter((key): key is string => typeof key === 'string').map((key) => key.trim()))
    );
    if (activityKeys.length === 0 || activityKeys.length > MAX_ACTIVITY_KEYS_PER_BATCH) {
      throw new HttpsError(
        'invalid-argument',
        `activityKeys must contain 1-${MAX_ACTIVITY_KEYS_PER_BATCH} distinct keys.`
      );
    }

    const results = await Promise.all(
      activityKeys.map(async (activityKey) => {
        try {
          const res = await generatePart1AudioInternal(uid, childName, activityKey, tone, voice, lang);
          return { activityKey, ...res };
        } catch (err) {
          console.error(`[generateRoutinePart1Audio] Failed for ${activityKey}:`, err);
          const template = await resolvePart1Template(activityKey, lang).catch(() => null);
          return {
            activityKey,
            storagePath: null,
            cacheKey: buildPart1AudioKey(
              activityKey,
              childName,
              tone ?? template?.tone ?? 'encouraging',
              voice ?? 'woman',
              template?.version ?? 1,
              lang
            ),
            status: 'generating' as const,
          };
        }
      })
    );

    return { results };
  }
);

interface GeneratePraiseAudioRequest {
  childName: string;
  tone?: Tone;
  voice?: Voice;
  /** Family language; absent = English. */
  lang?: string;
}

interface GeneratePraiseAudioResponse {
  results: Array<{ index: number; storagePath: string | null; cacheKey: string; status: AudioStatus }>;
}

/**
 * Firebase Cloud Function: generatePraiseAudio
 *
 * Returns (generating once) the child's personalized praise clips for one voice, tone and
 * language. The phrases are server-owned (praiseModel.ts).
 */
export const generatePraiseAudio = onCall(
  { timeoutSeconds: 120, memory: '512MiB', maxInstances: 5 },
  async (request: CallableRequest<GeneratePraiseAudioRequest>): Promise<GeneratePraiseAudioResponse> => {
    const uid = requireUid(request);
    const childName = validateChildName(request.data?.childName);
    const tone = parseTone(request.data?.tone) ?? 'cheerful';
    const voice = parseVoice(request.data?.voice) ?? 'woman';
    const lang = parseGreetingLanguage(request.data?.lang);
    if (!hasPraisePhrases(lang)) {
      throw new HttpsError('invalid-argument', `No praise phrases for ${lang}.`);
    }

    const nameToken = normalizeNameToken(childName);
    const results = await Promise.all(
      Array.from({ length: PRAISE_CLIP_COUNT }, async (_, index) => {
        const cacheKey = buildPraiseAudioKey(index, nameToken, tone, voice, lang);
        try {
          const res = await resolveOrGenerateClip(uid, {
            label: 'praiseAudio',
            childName,
            cacheKey,
            text: praiseText(index, childName, lang),
            tone,
            voice,
            fields: { type: 'praise', praiseIndex: String(index), ...(lang ? { lang } : {}) },
          });
          return { index, ...res };
        } catch (err) {
          console.error(`[generatePraiseAudio] Failed for ${cacheKey}:`, err);
          return { index, storagePath: null, cacheKey, status: 'generating' as const };
        }
      })
    );
    return { results };
  }
);

/**
 * Firebase Cloud Function: deleteAccount
 *
 * Permanently deletes the caller's family data (`users/{uid}` and every subcollection) and the
 * Firebase Auth user. Shared, name-keyed audio clips are not linked to a UID and expire via TTL.
 * Store subscriptions are owned by Apple/Google and must be cancelled by the parent.
 */
/**
 * Exchanges a fresh Sign in with Apple authorization code (valid ~5 min, single use) for a
 * refresh token kept server-side, so account deletion can revoke the Apple grant without
 * prompting the parent to sign in with Apple again.
 */
export const registerAppleAuthorization = onCall(
  { timeoutSeconds: 30, memory: '256MiB', secrets: [appleSignInPrivateKey] },
  async (request: CallableRequest<{ authorizationCode?: unknown; client?: unknown }>): Promise<{ stored: true }> => {
    const uid = requireUid(request);
    const code = request.data?.authorizationCode;
    // Android signs in through the Services ID (web flow); iOS through the app's bundle ID.
    const client: AppleClient = request.data?.client === 'service' ? 'service' : 'app';
    if (typeof code !== 'string' || !code || code.length > MAX_APPLE_AUTHORIZATION_CODE_LENGTH) {
      throw new HttpsError('invalid-argument', 'A valid Apple authorization code is required.');
    }
    if (!hasAppleProvider(await getAuthUserOrNull(uid))) {
      throw new HttpsError('failed-precondition', 'This account is not connected to Sign in with Apple.');
    }

    let response: Response;
    try {
      response = await postAppleAuth('token', client, { code, grant_type: 'authorization_code' });
    } catch (err) {
      console.warn('[registerAppleAuthorization] Apple token request failed:', err);
      throw new HttpsError('unavailable', 'Could not reach Apple. Try again later.');
    }
    const body = (await response.json().catch(() => ({}))) as { refresh_token?: unknown; error?: unknown };
    if (!response.ok || typeof body.refresh_token !== 'string') {
      console.warn(`[registerAppleAuthorization] Apple token exchange failed with HTTP ${response.status}:`, body.error);
      throw new HttpsError('failed-precondition', 'Apple rejected the authorization code.');
    }

    await db.collection('apple_tokens').doc(uid).set({
      refreshToken: body.refresh_token,
      client,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { stored: true };
  }
);

/**
 * Deletes the family's server data and Auth user. Apple-linked accounts must have their Sign in
 * with Apple grant revoked first (App Store guideline 5.1.1(v)): the stored refresh token is
 * revoked here; without a usable one the call fails with `apple-reauth-required` and the client
 * revokes via a fresh Apple authorization, then retries with `appleTokenRevoked: true`.
 */
export const deleteAccount = onCall(
  { timeoutSeconds: 120, memory: '256MiB', secrets: [appleSignInPrivateKey, ...paddleApiKeySecrets, revenueCatSecretKey] },
  async (request: CallableRequest<{ appleTokenRevoked?: unknown }>): Promise<{ deleted: true }> => {
    const uid = requireUid(request);
    const appleTokenRef = db.collection('apple_tokens').doc(uid);

    if (request.data?.appleTokenRevoked !== true && hasAppleProvider(await getAuthUserOrNull(uid))) {
      const appleToken = await appleTokenRef.get();
      const refreshToken = appleToken.get('refreshToken');
      const revoked = typeof refreshToken === 'string' &&
        await revokeAppleRefreshToken(refreshToken, appleToken.get('client') === 'service' ? 'service' : 'app');
      if (!revoked) {
        throw new HttpsError('failed-precondition', 'Confirm with Apple to finish deleting this account.', {
          reason: 'apple-reauth-required',
        });
      }
    }

    // Before deleting data: a failed cancellation must not leave a deleted family still being charged.
    await cancelPaddleBilling(uid);
    await deleteRevenueCatCustomer(uid);
    await deleteAffiliateAttribution(uid);
    await queueAnalyticsDeletion(uid);
    await suppressLead(request.auth?.token.email);
    await db.recursiveDelete(db.collection('users').doc(uid));
    await appleTokenRef.delete();

    try {
      await getAuth().deleteUser(uid);
    } catch (err: unknown) {
      const code = (err as { code?: string }).code;
      if (code !== 'auth/user-not-found') throw err;
    }

    console.info(`[deleteAccount] Deleted account ${uid}`);
    return { deleted: true };
  }
);

/** Document that owns a child's routines, stars and trophies (ADR-026). */
function childRootRef(uid: string, childId: string): DocumentReference {
  const userRef = db.collection('users').doc(uid);
  return childId === PRIMARY_CHILD_ID ? userRef : userRef.collection('children').doc(childId);
}

/**
 * Permanently removes one child of the caller's family: its routines, stars and trophies, then
 * its profile. The last child can't be removed (the family resets or deletes the account instead).
 * Data goes first, so a failed call leaves the child visible and safe to retry, and a later child
 * that reuses the primary slot never inherits leftovers.
 */
export const removeChild = onCall(
  { timeoutSeconds: 120, memory: '256MiB' },
  async (request: CallableRequest<{ childId?: unknown }>): Promise<{ removed: true }> => {
    const uid = requireUid(request);
    const childId = request.data?.childId == null ? null : parseChildId(request.data.childId);
    if (!childId) {
      throw new HttpsError('invalid-argument', 'childId is not a valid child.');
    }
    const userRef = db.collection('users').doc(uid);
    const childIds = childIdsOfUserDoc((await userRef.get()).data());
    if (childIds.includes(childId) && childIds.length === 1) {
      throw new HttpsError('failed-precondition', 'A family needs at least one child.');
    }

    if (childId === PRIMARY_CHILD_ID) {
      for (const name of CHILD_COLLECTIONS) await db.recursiveDelete(userRef.collection(name));
    } else {
      await db.recursiveDelete(childRootRef(uid, childId));
    }
    if (childIds.includes(childId)) {
      await userRef.update(childId === PRIMARY_CHILD_ID
        ? Object.fromEntries(PRIMARY_CHILD_FIELDS.map((field) => [field, FieldValue.delete()]))
        : { [`children.${childId}`]: FieldValue.delete() });
    }
    console.info(`[removeChild] Removed a child of ${uid}`);
    return { removed: true };
  }
);

/**
 * "Reset questionnaire": deletes every child of the caller's family (`users/{uid}` and all its
 * subcollections), so the parent can set up again. The Auth user, sign-in and subscription stay.
 */
export const resetFamily = onCall(
  { timeoutSeconds: 120, memory: '256MiB' },
  async (request: CallableRequest<unknown>): Promise<{ reset: true }> => {
    const uid = requireUid(request);
    await db.recursiveDelete(db.collection('users').doc(uid));
    console.info(`[resetFamily] Reset family ${uid}`);
    return { reset: true };
  }
);

/**
 * Sign in with Apple on Android (ADR-027). Apple posts its response (`response_mode=form_post`,
 * required when the email scope is requested) to this HTTPS return URL; it is relayed to the app
 * as a deep link. Nothing is stored or logged here: the ID token is only usable with the nonce
 * the app kept, and the authorization code only with our server-side client secret.
 */
export const appleSignInCallback = onRequest({ memory: '256MiB', maxInstances: 5 }, (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.status(405).send('Method not allowed');
    return;
  }
  const url = appleCallbackIntentUrl(req.body, APP_URL_SCHEME, androidPackage.value());
  if (!url) {
    res.status(400).send('Invalid sign-in response. Return to KidoCoach and try again.');
    return;
  }
  res.redirect(303, url);
});

export const awardRoutineStepStar = onCall(
  { timeoutSeconds: 30, memory: '256MiB' },
  async (
    request: CallableRequest<AwardRoutineStepStarRequest>
  ): Promise<AwardRoutineStepStarResponse> => {
    const authUid = request.auth?.uid;
    if (!authUid) {
      throw new HttpsError('unauthenticated', 'Authentication is required.');
    }

    const { userId, routineId, date, segment, stepIndex, stepId, stars = 1 } = request.data ?? {};
    const childId = parseChildId(request.data?.childId);
    if (!childId) {
      throw new HttpsError('invalid-argument', 'childId is not a valid child.');
    }
    if (!userId || !routineId || !date || (segment !== 'morning' && segment !== 'evening')) {
      throw new HttpsError(
        'invalid-argument',
        'Missing required fields: userId, routineId, date, segment.'
      );
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new HttpsError('invalid-argument', 'date must be in YYYY-MM-DD format.');
    }
    if (!Number.isInteger(stepIndex) || stepIndex < 0) {
      throw new HttpsError(
        'invalid-argument',
        'stepIndex must be a non-negative integer.'
      );
    }
    if (typeof stepId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(stepId)) {
      throw new HttpsError('invalid-argument', 'stepId must be a valid task ID.');
    }
    if (!Number.isInteger(stars) || stars < 1 || stars > 2) {
      throw new HttpsError('invalid-argument', 'stars must be an integer between 1 and 2.');
    }
    if (authUid !== userId) {
      throw new HttpsError('permission-denied', 'Cannot award stars for a different user.');
    }

    const userRef = db.collection('users').doc(userId);
    const childRef = childRootRef(userId, childId);
    const statsRef = childRef.collection('stats').doc('main');
    const eventId = `${date}_${routineId}_${segment}_${stepId}`;
    const awardRef = childRef.collection('awards').doc(eventId);

    return db.runTransaction(async (tx) => {
      const [statsSnap, awardSnap, userSnap] = await Promise.all([
        tx.get(statsRef),
        tx.get(awardRef),
        childId === PRIMARY_CHILD_ID ? null : tx.get(userRef),
      ]);
      // A removed child must not get its stars document recreated by a late or replayed award.
      if (userSnap && !childIdsOfUserDoc(userSnap.data()).includes(childId)) {
        throw new HttpsError('not-found', 'This child is no longer part of the family.');
      }
      const currentTotal = Number(statsSnap.data()?.totalStars ?? 0);

      if (awardSnap.exists) {
        return {
          totalStars: currentTotal,
          awarded: false,
        };
      }

      const nextTotal = currentTotal + stars;

      tx.set(
        statsRef,
        {
          userId,
          totalStars: nextTotal,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      tx.set(awardRef, {
        userId,
        routineId,
        date,
        segment,
        stepIndex,
        stepId,
        stars,
        createdAt: FieldValue.serverTimestamp(),
      });

      return {
        totalStars: nextTotal,
        awarded: true,
      };
    });
  }
);

async function deleteClipFiles(label: string, storagePaths: string[]): Promise<void> {
  for (const storagePath of new Set(storagePaths)) {
    try {
      await getStorage().bucket().file(storagePath).delete({ ignoreNotFound: true });
    } catch (err) {
      console.warn(`[${label}] Could not delete ${storagePath}:`, err);
    }
  }
}

/** Greeting expired (TTL) or removed: delete its clip. */
export const onGreetingCacheDocDeleted = onDocumentDeleted(
  `${AUDIO_CACHE_COLLECTION}/{folder}/{ttsVoice}/{cacheKey}`,
  async (event) => {
    const { folder, ttsVoice, cacheKey } = event.params;
    const recorded = storedPath(event.data?.data());
    await deleteClipFiles('onGreetingCacheDocDeleted', [
      ...(recorded ? [recorded] : []),
      `audio/${folder}/${ttsVoice}/${cacheKey}.wav`,
    ]);
  }
);

/** Old flat layout (`audio_cache/{cacheKey}`, `audio/{cacheKey}.wav`), kept until every doc is migrated or expired. */
export const onAudioCacheDocDeleted = onDocumentDeleted(
  `${AUDIO_CACHE_COLLECTION}/{cacheKey}`,
  async (event) => {
    const cacheKey = event.params.cacheKey;
    // Only the flat paths: a migrated doc's clip has moved into its name folder.
    await deleteClipFiles('onAudioCacheDocDeleted', [`audio/${cacheKey}.wav`, `audio/${cacheKey}.mp3`]);
  }
);

// ---------------------------------------------------------------------------------------------
// Activity catalog — kept in sync with Storage uploads so new activities ship without a release.
// See functions/src/catalogModel.ts for the file layout.
// ---------------------------------------------------------------------------------------------

/** Applies `mutate` to one catalog entry inside a transaction; returns whether it was written. */
async function updateCatalogEntry(
  activityKey: string,
  mutate: (entry: CatalogEntry | undefined) => CatalogEntry | null
): Promise<boolean> {
  const ref = db.doc(CATALOG_DOC_PATH);
  const written = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const activities = (snap.exists ? snap.get('activities') : undefined) as CatalogActivities | undefined;
    const next = mutate(activities?.[activityKey]);
    if (!next) return false;
    tx.set(
      ref,
      { schemaVersion: 1, updatedAt: FieldValue.serverTimestamp(), activities: { [activityKey]: next } },
      { mergeFields: ['schemaVersion', 'updatedAt', `activities.${activityKey}`] }
    );
    return true;
  });
  if (written) catalogCache = null;
  return written;
}

function assetRefFromObject(object: StorageObjectData) {
  return {
    path: object.name,
    generation: String(object.generation),
    ...(object.md5Hash ? { md5: object.md5Hash } : {}),
    ...(Number.isFinite(Number(object.size)) ? { size: Number(object.size) } : {}),
  };
}

/** True when `object` is no longer the live generation (a newer upload's event will apply it). */
async function isSupersededObject(object: StorageObjectData): Promise<boolean> {
  try {
    const [metadata] = await getStorage().bucket(object.bucket).file(object.name).getMetadata();
    return String(metadata.generation) !== String(object.generation);
  } catch {
    return true; // Already deleted again.
  }
}

async function objectStillExists(object: StorageObjectData): Promise<boolean> {
  const [exists] = await getStorage().bucket(object.bucket).file(object.name).exists();
  return exists;
}

export const onCatalogAssetFinalized = onObjectFinalized({ memory: '256MiB', maxInstances: 5 }, async (event) => {
  const object = event.data;
  const parsed = parseCatalogObjectPath(object.name ?? '');
  if (!parsed) return;

  if (parsed.type === 'metadata') {
    if (await isSupersededObject(object)) return;
    const [contents] = await getStorage().bucket(object.bucket).file(object.name).download();
    let raw: unknown;
    try {
      raw = JSON.parse(contents.toString('utf8'));
    } catch {
      console.error(`[catalog] ${object.name} is not valid JSON; ignored.`);
      return;
    }
    const result = validateCatalogMetadata(raw);
    if (!result.ok) {
      console.error(`[catalog] ${object.name} rejected: ${result.errors.join('; ')}`);
      return;
    }
    await updateCatalogEntry(parsed.activityKey, (entry) => applyMetadata(entry, parsed.activityKey, result.value));
    console.info(`[catalog] Metadata updated for ${parsed.activityKey}`);
    return;
  }

  const ref = assetRefFromObject(object);
  const written =
    parsed.type === 'image'
      ? await updateCatalogEntry(parsed.activityKey, (entry) => applyImageUpload(entry, parsed.activityKey, ref))
      : await updateCatalogEntry(parsed.activityKey, (entry) =>
          applyAssetUpload(entry, parsed.activityKey, parsed.avatarId, parsed.kind, ref, parsed.isAlias, parsed.lang)
        );
  if (written) console.info(`[catalog] Registered ${object.name} (generation ${ref.generation})`);
});

export const onCatalogAssetDeleted = onObjectDeleted({ memory: '256MiB', maxInstances: 5 }, async (event) => {
  const object = event.data;
  const parsed = parseCatalogObjectPath(object.name ?? '');
  if (!parsed) return;
  // Overwrites also emit a delete for the previous generation; only real deletions count.
  if (await objectStillExists(object)) return;

  const generation = String(object.generation);
  if (parsed.type === 'media' && parsed.kind === 'p2' && !parsed.isAlias) {
    // The canonical clip is gone; fall back to a `{key}_p2.mp4` alias if one is still uploaded.
    const folder = parsed.lang ? `${parsed.lang}/` : '';
    const alias = getStorage().bucket(object.bucket).file(`avatars/${parsed.avatarId}/${folder}${parsed.activityKey}_p2.mp4`);
    const [aliasExists] = await alias.exists();
    if (aliasExists) {
      const [aliasMeta] = await alias.getMetadata();
      const aliasRef = assetRefFromObject(aliasMeta as unknown as StorageObjectData);
      const replaced = await updateCatalogEntry(parsed.activityKey, (entry) => {
        const removed = applyAssetDeletion(entry, parsed.avatarId, 'p2', object.name, generation, parsed.lang);
        return removed
          ? applyAssetUpload(removed, parsed.activityKey, parsed.avatarId, 'p2', aliasRef, true, parsed.lang)
          : null;
      });
      if (replaced) console.info(`[catalog] ${object.name} deleted; Part 2 now uses ${aliasRef.path}`);
      return;
    }
  }
  const written =
    parsed.type === 'metadata'
      ? await updateCatalogEntry(parsed.activityKey, (entry) => clearMetadata(entry))
      : parsed.type === 'image'
        ? await updateCatalogEntry(parsed.activityKey, (entry) => applyImageDeletion(entry, object.name, generation))
        : await updateCatalogEntry(parsed.activityKey, (entry) =>
            applyAssetDeletion(entry, parsed.avatarId, parsed.kind, object.name, generation, parsed.lang)
          );
  if (written) console.info(`[catalog] Removed ${object.name} from catalog`);
});
