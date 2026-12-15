#!/usr/bin/env node
/**
 * Moves greeting clips into the current layout (functions/src/audioCacheModel.ts):
 *
 *   audio_cache/{folder}/{ttsVoice}/{cacheKey}   +   audio/{folder}/{ttsVoice}/{cacheKey}.wav
 *
 * from any older layout still holding docs: flat `audio_cache/{cacheKey}` (+ `audio/{cacheKey}.wav`)
 * or `audio_cache/{folder}/voices/{voice}/greetings/{cacheKey}` (+ `audio/{folder}/{voice}/…`).
 *
 *   npm run migrate:audio-cache                      # dry run (default)
 *   npm run migrate:audio-cache -- --apply           # copy docs + clips (idempotent)
 *   npm run migrate:audio-cache -- --apply --delete-legacy
 *                                                    # also delete the old docs and clips
 *
 * Order: --apply, deploy the functions, --apply --delete-legacy (catches clips generated in between).
 * Uses Application Default Credentials.
 */
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const {
  AUDIO_CACHE_COLLECTION,
  folderFromCacheKey,
  greetingDocPath,
  greetingStoragePath,
  isAppVoice,
  isSafeFolder,
} = require('../lib/audioCacheModel');

const projectId = process.env.GCLOUD_PROJECT || 'kids-routine-coach-app';
const bucketName = process.env.STORAGE_BUCKET || `${projectId}.firebasestorage.app`;
const apply = process.argv.includes('--apply');
const deleteLegacy = process.argv.includes('--delete-legacy');

initializeApp({ projectId, storageBucket: bucketName });
const db = getFirestore();
const bucket = getStorage().bucket();
const counts = { copied: 0, alreadyMigrated: 0, skipped: 0, legacyDeleted: 0 };

async function migrate(doc, folder) {
  const data = doc.data();
  const cacheKey = doc.id;
  if (!folder || !isSafeFolder(folder) || !isAppVoice(data.voice) || data.status !== 'ready') {
    // Not a usable greeting (generating/error, legacy types): left to expire via TTL.
    console.log(`skip ${doc.ref.path} (${!folder ? 'unparsable key' : `status ${data.status}, voice ${data.voice}`})`);
    counts.skipped += 1;
    return;
  }
  const source =
    typeof data.storagePath === 'string' && data.storagePath.startsWith('audio/')
      ? data.storagePath
      : `audio/${cacheKey}.wav`;
  const target = greetingStoragePath(folder, data.voice, cacheKey);
  const targetRef = db.doc(greetingDocPath(folder, data.voice, cacheKey));
  if (targetRef.path === doc.ref.path) return;

  if ((await targetRef.get()).exists) {
    counts.alreadyMigrated += 1;
  } else {
    const [sourceExists] = await bucket.file(source).exists();
    if (!sourceExists) {
      console.log(`skip ${doc.ref.path} (clip missing at ${source})`);
      counts.skipped += 1;
      return;
    }
    if (apply) {
      if (source !== target) await bucket.file(source).copy(bucket.file(target));
      await targetRef.set({ ...data, storagePath: target });
    }
    counts.copied += 1;
  }

  if (!deleteLegacy) return;
  if (apply) {
    await doc.ref.delete();
    if (source !== target) await bucket.file(source).delete({ ignoreNotFound: true });
  }
  counts.legacyDeleted += 1;
}

(async () => {
  console.log(`Project ${projectId}, bucket ${bucketName}${apply ? '' : ' (dry run)'}`);

  // Every doc under audio_cache, at any depth; the name folder is the 2nd segment when nested.
  const docs = [];
  const walk = async (collectionRef) => {
    for (const ref of await collectionRef.listDocuments()) {
      const snap = await ref.get();
      if (snap.exists) docs.push(snap);
      for (const sub of await ref.listCollections()) await walk(sub);
    }
  };
  await walk(db.collection(AUDIO_CACHE_COLLECTION));

  for (const doc of docs) {
    const segments = doc.ref.path.split('/');
    const data = doc.data();
    const folder =
      segments.length > 2
        ? segments[1]
        : typeof data.activityKey === 'string' && typeof data.tone === 'string' && typeof data.voice === 'string'
          ? folderFromCacheKey(doc.id, data.activityKey, data.tone, data.voice)
          : null;
    await migrate(doc, folder);
  }

  const verb = apply ? '' : 'would be ';
  console.log(
    `${docs.length} docs: ${counts.copied} ${verb}copied, ${counts.alreadyMigrated} already migrated, ` +
      `${counts.skipped} skipped` + (deleteLegacy ? `, ${counts.legacyDeleted} old docs ${verb}deleted` : '')
  );
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
