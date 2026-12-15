const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.dirname(require.resolve('../package.json'));
const source = fs.readFileSync(path.join(root, 'functions/src/audioCacheModel.ts'), 'utf8');
const model = { exports: {} };
new Function('require', 'module', 'exports', ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(() => { throw new Error('no dependencies'); }, model, model.exports);
const audio = model.exports;

test('greetings are stored in a readable folder per child name and voice', () => {
  assert.equal(audio.greetingFolder(' Liam '), 'liam');
  assert.equal(audio.greetingFolder('Mary-Jane O\'Neil'), 'mary_jane_o_neil');
  assert.equal(audio.greetingFolder('נועה'), 'נועה');
  assert.equal(audio.greetingFolder('José'), 'josé');
  assert.equal(audio.greetingDocPath('liam', 'woman', 'p1_wake_up_liam_calm_woman'), 'audio_cache/liam/aoede/p1_wake_up_liam_calm_woman');
  assert.equal(audio.greetingStoragePath('liam', 'woman', 'p1_wake_up_liam_calm_woman'), 'audio/liam/aoede/p1_wake_up_liam_calm_woman.wav');
});

test('a flat cache key maps back to the same folder a new request uses', () => {
  for (const name of ['Liam', 'Mary-Jane', 'נועה', 'José', 'Ana María', 'Zoë']) {
    for (const [activity, suffix] of [['wake_up', ''], ['brush_teeth', '_v2_es'], ['eat_dinner', '_he']]) {
      const key = `p1_${activity}_${audio.normalizeNameToken(name)}_encouraging_woman${suffix}`;
      const folder = audio.folderFromCacheKey(key, activity, 'encouraging', 'woman');
      assert.equal(folder, audio.greetingFolder(name), `${name} / ${key}`);
      assert.ok(audio.isSafeFolder(folder));
    }
  }
  assert.equal(audio.folderFromCacheKey('p1_wake_up_liam_calm_woman', 'brush_teeth', 'calm', 'woman'), null);
  assert.equal(audio.folderFromCacheKey('p1_wake_up_0zz_calm_woman', 'wake_up', 'calm', 'woman'), null);
});

test('every TTS voice folder has a Firestore TTL policy', () => {
  const indexes = JSON.parse(fs.readFileSync(path.join(root, 'firestore.indexes.json'), 'utf8'));
  const ttl = new Set(indexes.fieldOverrides.filter((o) => o.fieldPath === 'expireAt' && o.ttl).map((o) => o.collectionGroup));
  for (const folder of audio.allVoiceFolders()) assert.ok(ttl.has(folder), `missing expireAt TTL for collection group ${folder}`);
  assert.equal(audio.ttsVoiceName('woman'), 'Aoede');
  assert.equal(audio.isAppVoice('aoede'), false, 'requests carry app voice ids, never TTS names');
});
