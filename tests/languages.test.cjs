const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.dirname(require.resolve('../package.json'));

function transpile(source) {
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
}

/** Loads TS modules with one shared module cache, so a test and the module under test share i18n state. */
function createLoader(mocks = {}) {
  const cache = new Map();
  function load(absolute) {
    if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} };
    cache.set(absolute, module);
    const localRequire = (id) => {
      if (id in mocks) return mocks[id];
      if (id.startsWith('.')) {
        const base = path.resolve(path.dirname(absolute), id);
        if (base === path.join(root, 'theme')) return { colors: { primary: '#000' } };
        const resolved = [base + '.ts', base + '.tsx', path.join(base, 'index.ts')].find((f) => fs.existsSync(f));
        if (!resolved) throw new Error(`Cannot resolve ${id}`);
        return load(resolved);
      }
      throw new Error(`Unexpected dependency: ${id}`);
    };
    new Function('require', 'module', 'exports', transpile(fs.readFileSync(absolute, 'utf8')))(
      localRequire, module, module.exports
    );
    return module.exports;
  }
  return (file) => load(path.resolve(root, file));
}

const LANGUAGES = ['en', 'es', 'he'];
const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

test('every string exists in English, Spanish and Hebrew with the same placeholders', () => {
  const load = createLoader();
  const tables = Object.fromEntries(LANGUAGES.map((lang) => [lang, load(`i18n/locales/${lang}/index.ts`)[lang]]));
  let count = 0;
  for (const [namespace, english] of Object.entries(tables.en)) {
    for (const [name, text] of Object.entries(english)) {
      count += 1;
      const key = `${namespace}.${name}`;
      if (name.endsWith('_one')) assert.ok(`${name.slice(0, -4)}_other` in english, `${key} needs an _other form`);
      for (const lang of ['es', 'he']) {
        const translated = tables[lang][namespace]?.[name];
        assert.ok(typeof translated === 'string' && translated.trim(), `${lang} ${key} is missing`);
        const expected = placeholders(text);
        const actual = placeholders(translated);
        if (name.endsWith('_one')) {
          // A singular form may spell the number out ("1 star" → "כוכב אחד").
          assert.ok(actual.every((param) => expected.includes(param)), `${lang} ${key} placeholders`);
        } else {
          assert.deepEqual(actual, expected, `${lang} ${key} placeholders`);
        }
      }
    }
    for (const lang of ['es', 'he']) {
      assert.deepEqual(Object.keys(tables[lang][namespace]).sort(), Object.keys(english).sort(), `${lang} ${namespace} keys`);
    }
  }
  assert.ok(count > 300, 'the tables are loaded');
});

test('the phone language picks the default: Hebrew, any Spanish, otherwise English', () => {
  const { languageFromLocaleTag } = createLoader()('i18n/languages.ts');
  for (const tag of ['he', 'he-IL', 'iw-IL', 'iw_IL']) assert.equal(languageFromLocaleTag(tag), 'he', tag);
  for (const tag of ['es', 'es-ES', 'es-MX', 'es-419', 'ES_us']) assert.equal(languageFromLocaleTag(tag), 'es', tag);
  for (const tag of ['en-US', 'fr-FR', 'ar-IL', 'pt-BR', '', null, undefined]) {
    assert.equal(languageFromLocaleTag(tag), 'en', String(tag));
  }
});

test('translate fills placeholders, picks plural forms and follows the current language', () => {
  const i18n = createLoader()('i18n/index.ts');
  assert.equal(i18n.getLanguage(), 'en', 'English is the default');
  assert.equal(i18n.t('common.cancel'), 'Cancel');
  assert.equal(i18n.t('settings.removeConfirmTitle', { name: 'Liam' }), 'Remove Liam?');
  assert.equal(i18n.t('routine.steps', { count: 1 }), '1 step');
  assert.equal(i18n.t('routine.steps', { count: 3 }), '3 steps');
  assert.equal(i18n.translate('es', 'routine.steps', { count: 3 }), '3 pasos');
  assert.equal(i18n.t('common.notARealKey'), 'common.notARealKey', 'unknown keys never throw');

  let notified = 0;
  i18n.subscribeLanguage(() => { notified += 1; });
  i18n.setLanguage('he');
  i18n.setLanguage('he');
  assert.equal(notified, 1, 'listeners fire once per change');
  assert.equal(i18n.t('common.cancel'), 'ביטול');
  assert.equal(i18n.getDateLocale(), 'he-IL');
  assert.equal(i18n.isRtlLanguage('he'), true);
  assert.equal(i18n.isRtlLanguage('es'), false);
  assert.equal(i18n.isLanguage('fr'), false);
});

const ref = (name, generation = '1') => ({ path: name, generation });
function catalog(locales) {
  return {
    activities: {
      brush_teeth: {
        label: 'Brush Teeth',
        subtitle: 'Sparkly clean!',
        part1: { text: 'Toothbrush time, {name}!', tone: 'cheerful', version: 2 },
        assets: { becky: { p1: ref('avatars/becky/brush_teeth_p1.mp4'), p2: ref('avatars/becky/brush_teeth.mp4'), captions: ref('avatars/becky/brush_teeth_captions.json') } },
        locales,
      },
    },
  };
}
const spanish = {
  label: 'Cepillarse los dientes',
  subtitle: '¡Bien limpios!',
  part1: { text: '¡A cepillarse los dientes, {name}!', version: 3 },
  assets: { becky: { p1: ref('avatars/becky/es/brush_teeth_p1.mp4'), p2: ref('avatars/becky/es/brush_teeth.mp4') } },
};

test('an activity recorded in the family language uses that language for names, media and greeting', () => {
  const { parseActivityCatalog } = createLoader()('utils/activityCatalogModel.ts');
  const options = { appVersion: '1.0.0' };

  const english = parseActivityCatalog(catalog({ es: spanish }), options);
  assert.equal(english.definitions[0].label, 'Brush Teeth');
  assert.equal(english.definitions[0].language, undefined);
  assert.equal(english.assets.brush_teeth.becky.p2.path, 'avatars/becky/brush_teeth.mp4');

  const es = parseActivityCatalog(catalog({ es: spanish }), { ...options, language: 'es' });
  const [def] = es.definitions;
  assert.deepEqual(
    [def.label, def.subtitle, def.part1Text, def.part1Version, def.part1Tone, def.language, def.selectable],
    ['Cepillarse los dientes', '¡Bien limpios!', '¡A cepillarse los dientes, {name}!', 3, 'cheerful', 'es', true]
  );
  assert.equal(es.assets.brush_teeth.becky.p1.path, 'avatars/becky/es/brush_teeth_p1.mp4');
  assert.equal(es.assets.brush_teeth.becky.captions, undefined, 'English captions never play over a Spanish video');

  // No Hebrew at all → everything English.
  const he = parseActivityCatalog(catalog({ es: spanish }), { ...options, language: 'he' });
  assert.deepEqual([he.definitions[0].label, he.definitions[0].language], ['Brush Teeth', undefined]);
});

test('a half-translated activity shows its translated name but plays fully in English', () => {
  const { parseActivityCatalog } = createLoader()('utils/activityCatalogModel.ts');
  for (const partial of [
    { ...spanish, assets: { becky: { p1: spanish.assets.becky.p1 } } },
    { ...spanish, part1: { version: 3 } },
    { label: spanish.label },
  ]) {
    const parsed = parseActivityCatalog(catalog({ es: partial }), { appVersion: '1.0.0', language: 'es' });
    const [def] = parsed.definitions;
    assert.equal(def.label, 'Cepillarse los dientes');
    assert.deepEqual([def.part1Text, def.part1Version, def.language, def.selectable], ['Toothbrush time, {name}!', 2, undefined, true]);
    assert.equal(parsed.assets.brush_teeth.becky.p1.path, 'avatars/becky/brush_teeth_p1.mp4');
    assert.equal(parsed.assets.brush_teeth.becky.captions.path, 'avatars/becky/brush_teeth_captions.json');
  }
});

const serverSource = [fs.readFileSync(path.join(root, 'functions/src/index.ts'), 'utf8'), fs.readFileSync(path.join(root, 'functions/src/audioCacheModel.ts'), 'utf8')].join('\n');
function serverBuildPart1AudioKey() {
  const grab = (regex) => {
    const match = regex.exec(serverSource);
    assert.ok(match, `${regex} not found in functions/src`);
    return match[0];
  };
  const fns = [
    grab(/function normalizeNameToken\(childName: string\): string \{[\s\S]*?\n\}\n/),
    grab(/function buildPart1AudioKey\([\s\S]*?\n\}\n/),
  ].join('\n');
  return new Function(`${transpile(fns)}; return buildPart1AudioKey;`)();
}

test('greeting keys and cached file names carry the language, and English keeps its old names', () => {
  const load = createLoader({
    'expo-file-system/legacy': { documentDirectory: 'file:///docs/' },
    '@react-native-async-storage/async-storage': {},
    'firebase/firestore': {},
    'firebase/functions': { httpsCallable: () => async () => ({ data: {} }) },
    'firebase/storage': {},
    './firebase': { db: {}, functions: {}, storage: {}, ensureAuth: async () => ({ uid: 'u' }) },
    './activityCatalog': { getCatalogAssetRef: () => undefined, getCatalogImageRef: () => undefined },
    'react-native-video-trim': {},
  });
  const { parseActivityCatalog } = load('utils/activityCatalogModel.ts');
  const activities = load('constants/activities.ts');
  const { buildPart1AudioKey } = load('services/part1Audio.ts');
  const assetSync = load('services/assetSync.ts');
  const { localMergedCaptionsPath } = load('services/twoPartVideoService.ts');
  const server = serverBuildPart1AudioKey();
  const apply = (language) => activities.applyActivityDefinitions(
    parseActivityCatalog(catalog({ es: spanish }), { appVersion: '1.0.0', language }).definitions
  );

  apply('en');
  assert.equal(buildPart1AudioKey('brush_teeth', 'Liam'), 'p1_brush_teeth_liam_cheerful_woman_v2');
  assert.equal(buildPart1AudioKey('brush_teeth', 'Liam'), server('brush_teeth', 'Liam', 'cheerful', 'woman', 2));
  assert.equal(assetSync.localVideoPath('brush_teeth', 'becky'), 'file:///docs/videos/becky_brush_teeth.mp4');
  assert.equal(assetSync.localPart1VideoPath('brush_teeth', 'becky'), 'file:///docs/videos/becky_brush_teeth_p1.mp4');
  assert.equal(assetSync.localCaptionsPath('brush_teeth', 'becky'), 'file:///docs/captions/becky_brush_teeth.json');

  apply('es');
  assert.equal(buildPart1AudioKey('brush_teeth', 'Liam'), 'p1_brush_teeth_liam_cheerful_woman_v3_es');
  assert.equal(buildPart1AudioKey('brush_teeth', 'Liam'), server('brush_teeth', 'Liam', 'cheerful', 'woman', 3, 'es'));
  assert.equal(assetSync.localVideoPath('brush_teeth', 'becky'), 'file:///docs/videos/becky_brush_teeth.es.mp4');
  assert.equal(assetSync.localPart1VideoPath('brush_teeth', 'becky'), 'file:///docs/videos/becky_brush_teeth_p1.es.mp4');
  assert.equal(assetSync.localCaptionsPath('brush_teeth', 'becky'), 'file:///docs/captions/becky_brush_teeth.es.json');

  // Hebrew names of the same length used to collapse into one cache name ("____").
  const tracks = ['נועה', 'יובל'].map((name) => localMergedCaptionsPath('brush_teeth', 'becky', name));
  assert.notEqual(tracks[0], tracks[1]);
  assert.ok(tracks[0].endsWith('.es.json'));
});

const model = (() => {
  const module = { exports: {} };
  new Function('require', 'module', 'exports', transpile(fs.readFileSync(path.join(root, 'functions/src/catalogModel.ts'), 'utf8')))(
    () => { throw new Error('catalogModel has no dependencies'); }, module, module.exports
  );
  return module.exports;
})();

test('Storage sub-folders register a translation; English paths are unchanged', () => {
  const media = (kind, extra = {}) => ({ type: 'media', activityKey: 'wake_up', avatarId: 'becky', kind, isAlias: false, ...extra });
  assert.deepEqual(model.parseCatalogObjectPath('avatars/becky/wake_up_p1.mp4'), media('p1'));
  assert.deepEqual(model.parseCatalogObjectPath('avatars/becky/es/wake_up_p1.mp4'), media('p1', { lang: 'es' }));
  assert.deepEqual(model.parseCatalogObjectPath('avatars/becky/he/wake_up.mp4'), media('p2', { lang: 'he' }));
  assert.deepEqual(model.parseCatalogObjectPath('avatars/becky/he/wake_up_p2.mp4'), media('p2', { lang: 'he', isAlias: true }));
  assert.deepEqual(model.parseCatalogObjectPath('avatars/becky/he/wake_up_captions.json'), media('captions', { lang: 'he' }));
  for (const ignored of [
    'avatars/becky/en/wake_up.mp4', 'avatars/becky/takes/wake_up.mp4', 'avatars/becky/ES/wake_up.mp4',
    'avatars/becky/es/he/wake_up.mp4', 'avatars/becky/es/welcome.mp4', 'avatars/default/es/wake_up.mp4',
  ]) {
    assert.equal(model.parseCatalogObjectPath(ignored), null, ignored);
  }
});

test('translation media and texts are kept apart from English and versioned on their own', () => {
  const p1 = ref('avatars/becky/es/wake_up_p1.mp4', '10');
  let entry = model.applyAssetUpload(undefined, 'wake_up', 'becky', 'p1', ref('avatars/becky/wake_up_p1.mp4', '5'), false);
  entry = model.applyAssetUpload(entry, 'wake_up', 'becky', 'p1', p1, false, 'es');
  assert.equal(entry.assets.becky.p1.generation, '5');
  assert.deepEqual(entry.locales.es.assets.becky.p1, p1);
  assert.equal(model.applyAssetUpload(entry, 'wake_up', 'becky', 'p1', ref(p1.path, '9'), false, 'es'), null, 'older generation');

  const meta = (es) => {
    const result = model.validateCatalogMetadata({
      label: 'Wake Up',
      part1: { text: 'Good morning, {name}!' },
      ...(es ? { locales: { es } } : {}),
    });
    assert.ok(result.ok, JSON.stringify(result.errors));
    return result.value;
  };
  entry = model.applyMetadata(entry, 'wake_up', meta({ label: 'Despertar', part1: { text: '¡Buenos días, {name}!' } }));
  assert.deepEqual(entry.locales.es.part1, { text: '¡Buenos días, {name}!', version: 1 });
  assert.deepEqual(entry.locales.es.assets.becky.p1, p1, 'a metadata upload keeps the media refs');

  // Only the Spanish greeting changes → only its version moves.
  entry = model.applyMetadata(entry, 'wake_up', meta({ label: 'Despertar', part1: { text: '¡Arriba, {name}!' } }));
  assert.deepEqual([entry.part1.version, entry.locales.es.part1.version], [1, 2]);

  // Translation removed and added back: the label goes, the version history and media stay.
  entry = model.applyMetadata(entry, 'wake_up', meta(null));
  assert.deepEqual(entry.locales.es, { assets: { becky: { p1 } }, part1: { version: 2 } });
  entry = model.applyMetadata(entry, 'wake_up', meta({ part1: { text: '¡Buenos días, {name}!' } }));
  assert.equal(entry.locales.es.part1.version, 3, 'an old clip key is never reused once the text was gone');

  assert.equal(model.applyAssetDeletion(entry, 'becky', 'p1', p1.path, p1.generation), null, 'English delete leaves Spanish alone');
  entry = model.applyAssetDeletion(entry, 'becky', 'p1', p1.path, p1.generation, 'es');
  assert.deepEqual(entry.locales.es.assets, {});
  assert.equal(entry.assets.becky.p1.generation, '5');

  for (const locales of [
    { en: { label: 'x' } }, { spa: { label: 'x' } }, { es: 'x' }, { es: { part1: { text: 'no name' } } }, { es: { label: '' } },
  ]) {
    assert.equal(model.validateCatalogMetadata({ label: 'Wake Up', locales }).ok, false, JSON.stringify(locales));
  }
});

test('seeding translated texts keeps cloud-edited fields, media and other languages', () => {
  const p1 = ref('avatars/becky/es/wake_up_p1.mp4', '10');
  let entry = model.applyAssetUpload(undefined, 'wake_up', 'becky', 'p1', p1, false, 'es');
  entry = { ...entry, label: 'Wake Up', tags: ['cloud_edit'], part1: { text: 'Hi, {name}!', tone: 'calm', version: 4 } };
  entry.locales.he = { label: 'להתעורר' };
  entry.locales.es.part1 = { text: '¡Hola, {name}!', version: 2 };

  const next = model.applyLocaleTexts(entry, { es: { label: 'Despertar', part1: { text: '¡Buenos días, {name}!' } } });
  assert.deepEqual(next.tags, ['cloud_edit']);
  assert.deepEqual(next.part1, entry.part1);
  assert.equal(next.locales.es.label, 'Despertar');
  assert.deepEqual(next.locales.es.assets.becky.p1, p1);
  assert.deepEqual(next.locales.es.part1, { text: '¡Buenos días, {name}!', version: 3 }, 'a changed greeting gets a new version');
  assert.deepEqual(next.locales.he, { label: 'להתעורר' });
  assert.equal(entry.locales.es.label, undefined, 'the input entry is not mutated');
  assert.deepEqual(model.applyLocaleTexts(next, { es: { label: 'Despertar', part1: { text: '¡Buenos días, {name}!' } } }), next, 'idempotent');
});

test('praise clip keys match on the app and the server, and every language has its phrases', () => {
  const load = createLoader();
  const server = load('functions/src/praiseModel.ts');
  const app = load('utils/praiseKey.ts');
  assert.equal(app.PRAISE_VERSION, server.PRAISE_VERSION);
  assert.equal(app.PRAISE_CLIP_COUNT, server.PRAISE_CLIP_COUNT);
  for (const lang of [undefined, ...LANGUAGES]) {
    for (let i = 0; i < server.PRAISE_CLIP_COUNT; i += 1) {
      assert.equal(app.buildPraiseAudioKey(i, 'lia', 'cheerful', 'woman', lang), server.buildPraiseAudioKey(i, 'lia', 'cheerful', 'woman', lang));
    }
  }
  assert.equal(server.buildPraiseAudioKey(0, 'lia', 'cheerful', 'woman', 'en'), 'praise0_lia_cheerful_woman');
  assert.equal(server.buildPraiseAudioKey(2, 'lia', 'calm', 'man', 'he'), 'praise2_lia_calm_man_he');
  for (const lang of LANGUAGES) {
    const phrases = server.PRAISE_PHRASES[lang];
    assert.equal(phrases.length, server.PRAISE_CLIP_COUNT, lang);
    for (const phrase of phrases) assert.match(phrase, /\{name\}/, `${lang}: ${phrase}`);
  }
  assert.equal(server.praiseText(0, 'Lia'), 'Good job, Lia!');
  assert.equal(server.hasPraisePhrases('fr'), false);
});
