const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.dirname(require.resolve('../package.json'));

// Exercise the actual TypeScript modules without loading native modules in Node.
function loader(mocks = {}) {
  const cache = new Map();
  function load(filename) {
    const absolute = path.resolve(root, filename);
    if (absolute in mocks) return mocks[absolute];
    if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} };
    cache.set(absolute, module);
    const source = ts.transpileModule(fs.readFileSync(absolute, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    const localRequire = (id) => {
      if (id in mocks) return mocks[id];
      if (id.startsWith('.')) {
        const base = path.resolve(path.dirname(absolute), id);
        if (base in mocks) return mocks[base];
        const resolved = [base + '.ts', base + '.tsx', path.join(base, 'index.ts')]
          .find((candidate) => fs.existsSync(candidate));
        if (!resolved) throw new Error(`Cannot resolve ${id} from ${filename}`);
        return load(resolved);
      }
      throw new Error(`Unexpected dependency: ${id}`);
    };
    new Function('require', 'module', 'exports', 'process', source)(
      localRequire, module, module.exports, { env: mocks.__env ?? {} }
    );
    return module.exports;
  }
  return load;
}

const kids = loader()('utils/children.ts');
const MAYA = 'cmaya0001';
const NOAH = 'cnoah0002';

function child(overrides = {}) {
  return {
    userId: 'family', childName: 'Liam', age: 7, avatarId: 'becky',
    voice: 'woman', tone: 'calm', scheduledTime: '07:00', bedtime: '20:00',
    activityStack: [['brush_teeth'], ['get_dressed']], stepTimes: ['07:00', '07:15'],
    answers: { motivationStyle: 'autonomy_choose', helpLevel: 'little_push' },
    totalStarsEarned: 0, updatedAt: 100, showCaptions: true, birthDate: '2019-01-01',
    ...overrides,
  };
}
const maya = (overrides = {}) => child({ childId: MAYA, childName: 'Maya', age: 4, createdAt: 200, ...overrides });
const noah = (overrides = {}) => child({ childId: NOAH, childName: 'Noah', age: 9, createdAt: 300, ...overrides });
const cloud = (profile) => ({
  ...profile, activityStack: profile.activityStack.map((activities) => ({ activities })),
});

/** In-memory AsyncStorage + a Firestore user doc that honours `mergeFields` like the real SDK. */
function harness({ uid = 'family', anonymous = false, remote = null } = {}) {
  const items = new Map();
  const auth = { currentUser: { uid, isAnonymous: anonymous }, authStateReady: async () => {} };
  const state = { remote, remoteError: null, writes: [], calls: [], cancelled: [], scheduled: [], primed: 0 };
  const scheduledNotifications = [];
  const storage = {
    getItem: async (key) => items.get(key) ?? null,
    setItem: async (key, value) => { items.set(key, value); },
    removeItem: async (key) => { items.delete(key); },
    getAllKeys: async () => [...items.keys()],
    removeMany: async (keys) => { keys.forEach((key) => items.delete(key)); },
  };
  const snapshot = () => {
    if (state.remoteError) throw state.remoteError;
    return { exists: () => state.remote !== null, data: () => state.remote };
  };
  const mocks = {
    '@react-native-async-storage/async-storage': { __esModule: true, default: storage },
    [path.join(root, 'services/firebase.ts')]: { auth, db: {}, functions: {}, ensureAuth: async () => auth.currentUser },
    'firebase/firestore': {
      doc: (_db, ...segments) => segments.join('/'),
      collection: (_db, ...segments) => segments.join('/'),
      getDoc: async () => snapshot(),
      getDocFromServer: async () => snapshot(),
      getDocs: async () => ({ empty: true, forEach: () => {} }),
      setDoc: async (ref, data, options) => {
        if (state.writeError) throw state.writeError;
        state.writes.push({ ref, data, options });
        const next = { ...(state.remote ?? {}) };
        for (const field of options.mergeFields) {
          const [head, key] = field.split('.');
          if (key) next[head] = { ...(next[head] ?? {}), [key]: data[head][key] };
          else next[head] = data[head];
        }
        state.remote = next;
      },
    },
    'firebase/functions': {
      httpsCallable: (_functions, name) => async (data) => {
        state.calls.push({ name, data });
        if (state.callableError) throw state.callableError;
        return { data: state.callableResult?.(name, data) ?? {} };
      },
    },
    'expo-notifications': {
      getAllScheduledNotificationsAsync: async () => [...scheduledNotifications],
      cancelScheduledNotificationAsync: async (id) => { state.cancelled.push(id); },
    },
    [path.join(root, 'services/homeBootstrap.ts')]: {
      clearHomeBootstrap: () => {},
      primeHomeBootstrap: async (userId) => {
        state.primed += 1;
        return { routines: state.routines?.(userId) ?? [] };
      },
    },
    [path.join(root, 'services/notifications.ts')]: {
      scheduleRoutineNotification: async (routine) => { state.scheduled.push(routine.id); return 'local'; },
    },
    [path.join(root, 'services/parentalLock.ts')]: { clearLocalParentalLock: async () => {} },
    [path.join(root, 'services/language.ts')]: { adoptCloudLanguage: async () => false, restartForLanguage: async () => {} },
  };
  return { auth, items, state, scheduledNotifications, load: loader(mocks) };
}

const storedFamily = (items) => JSON.parse(items.get('child_profiles_v2'));

test('the first child keeps the single-child layout; other children get their own ids and paths', () => {
  assert.equal(kids.MAX_CHILDREN, 4);
  assert.equal(kids.routineIdFor('primary', 'morning'), 'morning');
  assert.equal(kids.routineIdFor(MAYA, 'evening'), `${MAYA}_evening`);
  assert.deepEqual(kids.parseRoutineId('evening'), { childId: 'primary', docId: 'evening' });
  assert.deepEqual(kids.parseRoutineId(`${MAYA}_morning`), { childId: MAYA, docId: 'morning' });
  // Legacy routine ids from old builds stay with the first child instead of being misread.
  assert.deepEqual(kids.parseRoutineId('routine_abc_morning'), { childId: 'primary', docId: 'routine_abc_morning' });
  assert.deepEqual(kids.childRootPath('u1', 'primary'), ['users', 'u1']);
  assert.deepEqual(kids.childRootPath('u1', MAYA), ['users', 'u1', 'children', MAYA]);
  for (const bad of ['', 'primary ', 'c123', 'C12345678', 'c1234567/', '../x', 42, null]) {
    assert.equal(kids.isChildId(bad), false, String(bad));
  }
});

test('a new child takes the free first slot, otherwise a fresh id that never collides', () => {
  assert.equal(kids.nextChildId([]), 'primary');
  assert.equal(kids.nextChildId([MAYA]), 'primary', 'the first slot is reused after its child was removed');
  const sequence = [0, 0, 0, 0, 0, 0, 0, 0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5];
  const id = kids.nextChildId(['primary', 'c00000000'], () => sequence.shift());
  assert.equal(id, 'ciiiiiiii');
  assert.ok(kids.isExtraChildId(kids.nextChildId(['primary'])));
  assert.equal(kids.hasChildNamed([child(), maya()], ' maya '), true);
  assert.equal(kids.hasChildNamed([child(), maya()], 'Maya', MAYA), false, 'renaming a child to its own name is fine');
});

test('single-child installs migrate once and keep working as the first child', async () => {
  const { load, items } = harness();
  items.set('child_profile_v1', JSON.stringify(child()));
  const profiles = load('services/profile.ts');
  assert.deepEqual(await profiles.getChildProfile(), child());
  assert.deepEqual(await profiles.getChildren(), [child()]);
  assert.equal(items.has('child_profile_v1'), false);
  assert.equal(storedFamily(items).activeChildId, 'primary');
  assert.deepEqual(storedFamily(items).unsynced, [], 'an already backed-up profile is not re-uploaded');
});

test('a family holds up to four children, each saved, switched and removed independently', async () => {
  const { load, items, auth } = harness();
  const profiles = load('services/profile.ts');
  let changes = 0;
  profiles.subscribeFamily(() => { changes += 1; });

  await profiles.saveChildProfile(child({ createdAt: 100 }));
  await profiles.saveChildProfile(maya(), { activate: true });
  await profiles.saveChildProfile(noah());
  await profiles.saveChildProfile(child({ childId: 'czoe00003', childName: 'Zoe', createdAt: 400 }));
  assert.deepEqual((await profiles.getChildren()).map((c) => c.childName), ['Liam', 'Maya', 'Noah', 'Zoe']);
  assert.equal((await profiles.getChildProfile()).childName, 'Maya', 'activate switches the child on screen');
  assert.equal((await profiles.getChildProfile(NOAH)).childName, 'Noah');
  await assert.rejects(
    profiles.saveChildProfile(child({ childId: 'cfifth004', childName: 'Eve' })), /up to 4 children/);
  await profiles.saveChildProfile(maya({ age: 5 }));
  assert.equal((await profiles.getChildProfile(MAYA)).age, 5, 'editing an existing child is not a fifth child');
  assert.equal(changes >= 5, true);

  assert.equal(await profiles.setActiveChildId('cmissing0'), false);
  assert.equal(await profiles.setActiveChildId(NOAH), true);
  await profiles.removeChildProfile('family', NOAH);
  assert.equal((await profiles.getChildProfile()).childName, 'Liam', 'removing the viewed child falls back to the oldest');
  assert.equal((await profiles.getChildren()).length, 3);

  auth.currentUser = { uid: 'other', isAnonymous: false };
  assert.deepEqual(await profiles.getChildren(), [], 'another account never sees this family');
  assert.equal(await profiles.setActiveChildId(MAYA), false);
  assert.equal(storedFamily(items).userId, 'family');
});

test('star totals are cached per child without marking the profile for backup', async () => {
  const { load, items } = harness();
  const profiles = load('services/profile.ts');
  await profiles.saveChildProfile(child());
  await profiles.saveChildProfile(maya());
  await profiles.saveUserProfileDoc(child());
  await profiles.saveUserProfileDoc(maya());
  await profiles.cacheChildStars('family', MAYA, 9);
  assert.equal((await profiles.getChildProfile(MAYA)).totalStarsEarned, 9);
  assert.equal((await profiles.getChildProfile('primary')).totalStarsEarned, 0);
  assert.deepEqual(storedFamily(items).unsynced, []);
});

test('backup keeps the first child readable by older builds and stores the others in a map', async () => {
  const { load, state } = harness();
  const profiles = load('services/profile.ts');
  await profiles.saveChildProfile(child());
  await profiles.saveChildProfile(maya());
  await profiles.saveUserProfileDoc(child());
  await profiles.saveUserProfileDoc(maya());

  const [first, second] = state.writes;
  assert.equal(first.ref, 'users/family');
  assert.ok(first.options.mergeFields.includes('childProfile'));
  assert.equal(first.data.childName, 'Liam');
  assert.equal(first.data.childProfile.childId, undefined, 'the first child stays in the legacy shape');
  assert.deepEqual(second.options.mergeFields, [`children.${MAYA}`], 'only this child is replaced');
  assert.equal(second.data.childName, undefined, 'another child never overwrites the first child fields');
  assert.deepEqual(second.data.children[MAYA].activityStack[0], { activities: ['brush_teeth'] });

  assert.deepEqual(await profiles.fetchRecoverableChildren('family'), [child(), maya()]);
});

test('cloud recovery ignores unreadable children instead of failing the whole family', async () => {
  const { load, state, items } = harness();
  state.remote = {
    childProfile: cloud(child()),
    children: {
      [MAYA]: cloud(maya()),
      [NOAH]: { ...cloud(noah()), userId: 'someone-else' },
      'not-a-child-id': cloud(noah()),
      cwrongkey1: cloud(maya()),
    },
  };
  const profiles = load('services/profile.ts');
  assert.deepEqual((await profiles.recoverFamily('family')).map((c) => c.childName), ['Liam', 'Maya']);
  assert.equal(storedFamily(items).children.length, 2);
  assert.equal((await profiles.getChildProfile()).childName, 'Liam');
});

test('sync plan: the cloud decides who is in the family, unsaved device edits win', () => {
  const plan = (local, remote, unsynced = []) => kids.planChildSync(local, remote, unsynced);

  // Added on the other device.
  let result = plan([child()], [child(), maya()]);
  assert.deepEqual(result.added, [MAYA]);
  assert.deepEqual(result.removed, []);
  assert.equal(result.children.length, 2);

  // Removed on the other device.
  result = plan([child(), maya()], [child()]);
  assert.deepEqual(result.removed, [MAYA]);
  assert.deepEqual(result.children.map(kids.childIdOf), ['primary']);

  // Saved here but never backed up: kept and uploaded, not treated as "removed elsewhere".
  result = plan([child(), maya()], [child()], [MAYA]);
  assert.deepEqual(result.removed, []);
  assert.deepEqual(result.upload, [MAYA]);

  // Edited on both: an unsynced newer device copy wins, an older one loses.
  result = plan([child({ age: 8, updatedAt: 500 })], [child({ age: 9, updatedAt: 400 })], ['primary']);
  assert.equal(result.children[0].age, 8);
  assert.deepEqual(result.upload, ['primary']);
  result = plan([child({ age: 8, updatedAt: 300 })], [child({ age: 9, updatedAt: 400 })], ['primary']);
  assert.equal(result.children[0].age, 9);
  assert.deepEqual(result.upload, []);

  // The cached star total never goes backwards when adopting the cloud copy.
  result = plan([child({ totalStarsEarned: 12 })], [child({ totalStarsEarned: 3, updatedAt: 900 })]);
  assert.equal(result.children[0].totalStarsEarned, 12);

  // A cloud with no children (never backed up) must not wipe the device.
  result = plan([child(), maya()], []);
  assert.equal(result.children.length, 2);
  assert.deepEqual(result.upload, ['primary', MAYA]);
  assert.deepEqual(result.removed, []);

  // Never more than four, even when both devices added children offline.
  const four = [child(), maya(), noah(), child({ childId: 'czoe00003', childName: 'Zoe' })];
  result = plan([child(), child({ childId: 'clocal005', childName: 'Eve' })], four, ['clocal005']);
  assert.equal(result.children.length, 4);
  assert.deepEqual(result.removed, ['clocal005']);
});

test('a second device picks up added and removed children, with their reminders', async () => {
  const { load, state, items, scheduledNotifications } = harness();
  const profiles = load('services/profile.ts');
  const session = load('services/accountSession.ts');
  await profiles.saveChildProfile(child());
  await profiles.saveChildProfile(noah());
  await profiles.saveUserProfileDoc(child());
  await profiles.saveUserProfileDoc(noah());
  await profiles.setActiveChildId(NOAH);

  // Another device added Maya and removed Noah.
  state.remote = { childProfile: cloud(child()), children: { [MAYA]: cloud(maya()) } };
  state.routines = (userId) => [
    { id: 'morning', userId }, { id: `${MAYA}_morning`, userId, childId: MAYA }, { id: `${MAYA}_evening`, userId, childId: MAYA },
  ];
  scheduledNotifications.push(
    { identifier: 'liam-1', content: { data: { routineId: 'morning' } } },
    { identifier: 'noah-1', content: { data: { routineId: `${NOAH}_morning` } } },
    { identifier: 'noah-2', content: { data: { routineId: `${NOAH}_evening` } } },
  );
  items.set(`daily_completion_${NOAH}_morning`, 'old');
  items.set('daily_completion_morning', 'liam');

  assert.equal(await session.syncSignedInFamily(), true);
  assert.deepEqual((await profiles.getChildren()).map((c) => c.childName), ['Liam', 'Maya']);
  assert.equal((await profiles.getChildProfile()).childName, 'Liam', 'the removed child is no longer on screen');
  assert.deepEqual(state.cancelled, ['noah-1', 'noah-2'], "only the removed child's reminders are cancelled");
  assert.deepEqual(state.scheduled, [`${MAYA}_morning`, `${MAYA}_evening`], "only the new child's reminders are added");
  assert.equal(items.has(`daily_completion_${NOAH}_morning`), false);
  assert.equal(items.get('daily_completion_morning'), 'liam');

  state.primed = 0;
  assert.equal(await session.syncSignedInFamily(), false, 'nothing to do when devices agree');
  assert.equal(state.primed, 0);
});

test('guests and offline launches keep the family that is on the device', async () => {
  const guest = harness({ anonymous: true });
  await guest.load('services/profile.ts').saveChildProfile(child());
  guest.state.remote = { childProfile: cloud(child()), children: { [MAYA]: cloud(maya()) } };
  assert.equal(await guest.load('services/accountSession.ts').syncSignedInFamily(), false);
  assert.equal((await guest.load('services/profile.ts').getChildren()).length, 1);

  const offline = harness();
  const profiles = offline.load('services/profile.ts');
  await profiles.saveChildProfile(child());
  await profiles.saveChildProfile(maya());
  offline.state.remoteError = new Error('offline');
  await assert.rejects(offline.load('services/accountSession.ts').syncSignedInFamily(), /offline/);
  assert.equal((await profiles.getChildren()).length, 2);
});

test('removing a child deletes it on the server first, then only its data on this device', async () => {
  const { load, state, items, scheduledNotifications } = harness();
  const profiles = load('services/profile.ts');
  const session = load('services/accountSession.ts');
  await profiles.saveChildProfile(child());
  await profiles.saveChildProfile(maya(), { activate: true });
  scheduledNotifications.push(
    { identifier: 'liam-1', content: { data: { routineId: 'evening' } } },
    { identifier: 'maya-1', content: { data: { routineId: `${MAYA}_evening` } } },
  );
  items.set(`daily_completion_${MAYA}_evening`, 'x');
  items.set('pending_step_awards_family', JSON.stringify([
    { userId: 'family', routineId: 'morning', date: '2026-11-30', segment: 'morning', stepId: 's1', stars: 1 },
    { userId: 'family', childId: MAYA, routineId: `${MAYA}_morning`, date: '2026-11-30', segment: 'morning', stepId: 's1', stars: 2 },
  ]));

  state.callableError = Object.assign(new Error('offline'), { code: 'functions/unavailable' });
  await assert.rejects(session.removeChild(MAYA), /offline/);
  assert.equal((await profiles.getChildren()).length, 2, 'a failed server removal leaves the child in place');
  assert.deepEqual(state.cancelled, []);

  state.callableError = null;
  await session.removeChild(MAYA);
  assert.deepEqual(state.calls.at(-1), { name: 'removeChild', data: { childId: MAYA } });
  assert.deepEqual((await profiles.getChildren()).map((c) => c.childName), ['Liam']);
  assert.equal((await profiles.getChildProfile()).childName, 'Liam');
  assert.deepEqual(state.cancelled, ['maya-1']);
  assert.equal(items.has(`daily_completion_${MAYA}_evening`), false);
  assert.equal(JSON.parse(items.get('pending_step_awards_family')).length, 1, "the other child's queued stars stay");
});

test('stars are counted per child, including stars queued before multi-child', async () => {
  const { load, state, items } = harness();
  const profiles = load('services/profile.ts');
  const stars = load('services/stars.ts');
  await profiles.saveChildProfile(child());
  await profiles.saveChildProfile(maya());
  const award = { userId: 'family', date: '2026-11-30', segment: 'morning', stepIndex: 0, stars: 2 };
  await stars.queueRoutineStepStars({ ...award, routineId: 'morning', stepId: 'a' });
  await stars.queueRoutineStepStars({ ...award, childId: MAYA, routineId: `${MAYA}_morning`, stepId: 'a' });
  await stars.queueRoutineStepStars({ ...award, routineId: `${MAYA}_morning`, stepId: 'b', stars: 1 });
  assert.equal(await stars.getPendingStarCount('family'), 2);
  assert.equal(await stars.getPendingStarCount('family', MAYA), 3, 'the routine id identifies the child when childId is absent');

  const totals = { primary: 10, [MAYA]: 20 };
  state.callableResult = (_name, data) => {
    const id = data.childId ?? 'primary';
    totals[id] += data.stars;
    return { totalStars: totals[id], awarded: true };
  };
  await stars.flushPendingStepStars('family');
  assert.deepEqual(state.calls.map((call) => call.data.childId), [undefined, MAYA, MAYA],
    'the first child is sent without a childId, as older backends expect');
  assert.equal((await profiles.getChildProfile('primary')).totalStarsEarned, 12);
  assert.equal((await profiles.getChildProfile(MAYA)).totalStarsEarned, 23);
  assert.equal(JSON.parse(items.get('pending_step_awards_family')).length, 0);
});

test('a child the server does not know yet never blocks the other children’s stars', async () => {
  const { load, state, items } = harness({ anonymous: true });
  const profiles = load('services/profile.ts');
  const stars = load('services/stars.ts');
  await profiles.saveChildProfile(child());
  await profiles.saveUserProfileDoc(child());
  await profiles.saveChildProfile(maya()); // backup never completed (app closed mid-save)
  const award = { userId: 'family', date: '2026-11-30', segment: 'morning', stepIndex: 0, stepId: 'a', stars: 1 };
  await stars.queueRoutineStepStars({ ...award, childId: MAYA, routineId: `${MAYA}_morning` });
  await stars.queueRoutineStepStars({ ...award, childId: NOAH, routineId: `${NOAH}_morning` }); // removed elsewhere
  await stars.queueRoutineStepStars({ ...award, routineId: 'morning' });

  const awarded = [];
  state.callableResult = (_name, data) => {
    const id = data.childId ?? 'primary';
    // Like the server: only children present in the cloud document can earn stars.
    if (id !== 'primary' && !state.remote?.children?.[id]) {
      throw Object.assign(new Error('gone'), { code: 'functions/not-found' });
    }
    awarded.push(id);
    return { totalStars: 1, awarded: true };
  };
  await stars.flushPendingStepStars('family');
  assert.deepEqual(awarded, [MAYA, 'primary'], 'the unsynced child is backed up and credited; the rest follow');
  assert.ok(state.remote.children[MAYA], 'the missing backup was completed');
  assert.equal(JSON.parse(items.get('pending_step_awards_family')).length, 0, 'the removed child’s star is dropped');

  // Offline is still "retry later", never "drop".
  await stars.queueRoutineStepStars({ ...award, routineId: 'evening' });
  state.callableResult = () => { throw Object.assign(new Error('offline'), { code: 'functions/unavailable' }); };
  await stars.flushPendingStepStars('family');
  assert.equal(JSON.parse(items.get('pending_step_awards_family')).length, 1);
});

test('routines are composed per child from the user document', () => {
  const docs = loader({
    [path.join(root, 'constants/activities.ts')]: {
      defaultDurationMinutes: () => 2, resolveDurationMode: () => 'fixed', starsForStep: () => 1,
    },
  })('utils/routineDocs.ts');
  const children = docs.routineChildrenFromUserDoc({
    childName: 'Liam', age: 7, tone: 'calm', voice: 'woman', avatarId: 'becky',
    children: { [MAYA]: { childName: 'Maya', age: 4, tone: 'cheerful', voice: 'man' }, bogus: { childName: 'X' } },
  });
  assert.deepEqual([...children.keys()], ['primary', MAYA]);
  const activities = docs.normalizeActivityDocs([{ id: 's1', data: { activityKey: 'brush_teeth', time: '07:00', order: 0 } }]);
  const meta = docs.normalizeRoutineMeta('morning', { scheduledTime: '07:00' });

  const liam = docs.composeRoutine('u1', 'primary', meta, activities, children.get('primary'));
  assert.equal(liam.id, 'morning');
  assert.equal(liam.childId, undefined);
  assert.equal(liam.childName, 'Liam');

  const mayaRoutine = docs.composeRoutine('u1', MAYA, meta, activities, children.get(MAYA));
  assert.equal(mayaRoutine.id, `${MAYA}_morning`);
  assert.equal(mayaRoutine.childId, MAYA);
  assert.equal(mayaRoutine.childName, 'Maya');
  assert.equal(mayaRoutine.tone, 'cheerful');

  // A family whose first child was removed still lists the others.
  assert.deepEqual([...docs.routineChildrenFromUserDoc({ children: { [MAYA]: { childName: 'Maya' } } }).keys()], [MAYA]);
  assert.equal(docs.isRoutineDocFor(MAYA, 'legacy_routine'), false);
  assert.equal(docs.isRoutineDocFor('primary', 'legacy_routine'), true);
});

// ---- Server -------------------------------------------------------------------------------

const familyModel = loader()('functions/src/familyModel.ts');

test('server and app agree on child ids; older clients mean the first child', () => {
  assert.equal(familyModel.PRIMARY_CHILD_ID, kids.PRIMARY_CHILD_ID);
  assert.equal(familyModel.parseChildId(undefined), 'primary');
  assert.equal(familyModel.parseChildId(null), 'primary', 'the callable SDK sends an undefined field as null');
  assert.equal(familyModel.parseChildId('primary'), 'primary');
  assert.equal(familyModel.parseChildId(MAYA), MAYA);
  for (const bad of ['', 'main', 'c123', `${MAYA}/x`, '../users', 7, {}]) {
    assert.equal(familyModel.parseChildId(bad), null, JSON.stringify(bad));
  }
  assert.deepEqual(familyModel.childIdsOfUserDoc(undefined), []);
  assert.deepEqual(familyModel.childIdsOfUserDoc({ parentalLock: {} }), []);
  assert.deepEqual(familyModel.childIdsOfUserDoc({ childName: 'Liam' }), ['primary'], 'families saved before childProfile existed');
  assert.deepEqual(
    familyModel.childIdsOfUserDoc({ childProfile: {}, children: { [MAYA]: {}, junk: {}, [NOAH]: 'nope' } }),
    ['primary', MAYA]);
});

test('firestore rules give extra children the same access as the first child', () => {
  const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  const block = rules.slice(rules.indexOf('match /children/{childId}'), rules.indexOf('// Audio cache registry'));
  assert.match(block, /match \/routines\/\{routineId\} \{\s+allow read, write: if request\.auth != null && request\.auth\.uid == userId;/);
  assert.match(block, /match \/activities\/\{activityId\}/);
  assert.match(block, /match \/trophies\/\{trophyId\}/);
  for (const serverOnly of ['stats/{statsId}', 'awards/{awardId}']) {
    const section = block.slice(block.indexOf(`match /${serverOnly}`));
    assert.match(section.slice(0, section.indexOf('}', section.indexOf('allow write'))), /allow write: if false;/, serverOnly);
  }
});

// ---- One account on iPhone and Android ----------------------------------------------------

const appleWeb = loader()('utils/appleWebAuth.ts');

test('Apple web sign-in asks for an ID token bound to our nonce and returns through our HTTPS URL', () => {
  const url = new URL(appleWeb.buildAppleAuthorizeUrl({
    clientId: 'com.kidocoach.web', redirectUri: 'https://kidocoach.app/auth/apple/callback',
    state: 'state-123', hashedNonce: 'hashed',
  }));
  assert.equal(url.origin + url.pathname, 'https://appleid.apple.com/auth/authorize');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    client_id: 'com.kidocoach.web', redirect_uri: 'https://kidocoach.app/auth/apple/callback',
    response_type: 'code id_token', response_mode: 'form_post', scope: 'email', state: 'state-123', nonce: 'hashed',
  });
});

test('the Apple callback is accepted only for the sign-in this app started', () => {
  const ok = 'kidocoach://apple-auth?state=s1&id_token=aaa.bbb.ccc&code=c1.0.xyz';
  assert.deepEqual(appleWeb.parseAppleCallback(ok, 's1'), { idToken: 'aaa.bbb.ccc', authorizationCode: 'c1.0.xyz' });
  assert.deepEqual(appleWeb.parseAppleCallback(ok, 'other'), { error: 'state-mismatch' });
  assert.deepEqual(appleWeb.parseAppleCallback(ok, ''), { error: 'state-mismatch' });
  assert.deepEqual(appleWeb.parseAppleCallback('kidocoach://apple-auth?state=s1', 's1'), { error: 'missing-token' });
  assert.deepEqual(
    appleWeb.parseAppleCallback('kidocoach://apple-auth?state=s1&error=user_cancelled_authorize', 's1'),
    { error: 'cancelled' });
  for (const link of ['kidocoach://apple-auth?state=1', '/apple-auth?state=1', 'apple-auth', 'kidocoach:///apple-auth#x']) {
    assert.equal(appleWeb.isAppleAuthDeepLink(link), true, link);
  }
  for (const link of ['kidocoach://routine/morning', '/profile', '/apple-authority', 'https://x.test/?next=apple-auth']) {
    assert.equal(appleWeb.isAppleAuthDeepLink(link), false, link);
  }
});

test('the server relays Apple’s response only to our Android app and never forwards junk', () => {
  const relay = (body) => familyModel.appleCallbackIntentUrl(body, 'kidocoach', 'com.kidocoach.app');
  const url = relay({ state: 'a'.repeat(32), id_token: 'aaa.bbb-c_c.ddd', code: 'c1.0.xyz', user: '{"name":{}}' });
  assert.equal(url,
    `intent://apple-auth?state=${'a'.repeat(32)}&id_token=aaa.bbb-c_c.ddd&code=c1.0.xyz#Intent;scheme=kidocoach;package=com.kidocoach.app;end`);
  // What the server relays is exactly what the app parses.
  assert.deepEqual(
    appleWeb.parseAppleCallback(url.replace('intent://', 'kidocoach://').split('#')[0], 'a'.repeat(32)),
    { idToken: 'aaa.bbb-c_c.ddd', authorizationCode: 'c1.0.xyz' });
  assert.match(relay({ state: 'a'.repeat(32), error: 'user_cancelled_authorize' }), /error=user_cancelled_authorize#Intent/);
  assert.match(relay({ state: 'a'.repeat(32), error: 'x;S.browser_fallback_url=evil' }), /error=unknown#Intent/);
  for (const bad of [
    undefined, {}, { state: 'short', id_token: 'a.b.c' },
    { state: 'a'.repeat(32) },
    { state: 'a'.repeat(32), id_token: 'a.b.c;end;S.x=1' },
    { state: `${'a'.repeat(32)}#Intent;package=evil`, id_token: 'a.b.c' },
  ]) assert.equal(relay(bad), null, JSON.stringify(bad));
});

function accountHarness({ os, env = {}, browser, signInAsync }) {
  const state = { calls: [], credentials: [], opened: [] };
  const auth = { currentUser: { uid: 'guest', isAnonymous: true }, authStateReady: async () => {} };
  let randomCalls = 0;
  const load = loader({
    __env: env,
    'react-native': { Platform: { OS: os }, TurboModuleRegistry: { get: () => null } },
    expo: { requireOptionalNativeModule: (name) => (name === 'ExpoWebBrowser' && browser ? {} : null) },
    'expo-constants': { __esModule: true, default: {}, ExecutionEnvironment: { StoreClient: 'storeClient' } },
    'expo-apple-authentication': {
      isAvailableAsync: async () => os === 'ios',
      AppleAuthenticationScope: { EMAIL: 1 },
      signInAsync,
    },
    'expo-crypto': {
      CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
      getRandomBytesAsync: async (count) => new Uint8Array(count).fill(++randomCalls),
      digestStringAsync: async (_algorithm, value) => `sha256(${value})`,
    },
    'expo-web-browser': {
      openAuthSessionAsync: async (url, redirect) => {
        state.opened.push({ url, redirect });
        return browser(new URL(url));
      },
    },
    'firebase/auth': {
      OAuthProvider: class { credential(value) { return { provider: 'apple.com', ...value }; } },
      GoogleAuthProvider: { credential: (idToken) => ({ provider: 'google.com', idToken }) },
      EmailAuthProvider: {},
      linkWithCredential: async (user, credential) => {
        state.credentials.push({ linked: credential });
        user.isAnonymous = false;
        return { user };
      },
      signInWithCredential: async (_auth, credential) => {
        state.credentials.push({ signedIn: credential });
        auth.currentUser = { uid: 'family', isAnonymous: false };
        return { user: auth.currentUser };
      },
    },
    'firebase/functions': {
      httpsCallable: (_functions, name) => async (data) => { state.calls.push({ name, data }); return { data: {} }; },
    },
    [path.join(root, 'services/firebase.ts')]: { auth, functions: {}, ensureAuth: async () => auth.currentUser },
  });
  return { state, auth, accounts: load('services/accountAuth.ts') };
}

const ANDROID_APPLE = { EXPO_PUBLIC_APPLE_SERVICE_ID: 'com.kidocoach.web' };

test('Android offers Apple sign-in only when the Services ID and the browser module are present', async () => {
  const configured = accountHarness({ os: 'android', env: ANDROID_APPLE, browser: () => ({ type: 'cancel' }) });
  assert.deepEqual(await configured.accounts.getAvailableAccountProviders(), ['apple']);
  const noServiceId = accountHarness({ os: 'android', browser: () => ({ type: 'cancel' }) });
  assert.deepEqual(await noServiceId.accounts.getAvailableAccountProviders(), []);
  const oldBinary = accountHarness({ os: 'android', env: ANDROID_APPLE });
  assert.deepEqual(await oldBinary.accounts.getAvailableAccountProviders(), []);
  await assert.rejects(oldBinary.accounts.loginParentProvider('apple'), { code: 'account/provider-unavailable' });
});

test('Apple sign-in on Android reaches the same account as iOS and keeps deletion revocable', async () => {
  const { accounts, state, auth } = accountHarness({
    os: 'android',
    env: ANDROID_APPLE,
    browser: (url) => ({
      type: 'success',
      url: `kidocoach://apple-auth?state=${url.searchParams.get('state')}&id_token=apple.id.token&code=apple-code`,
    }),
  });
  const user = await accounts.loginParentProvider('apple');
  assert.equal(user.uid, 'family');
  assert.equal(auth.currentUser.uid, 'family');

  const authorize = new URL(state.opened[0].url);
  assert.equal(state.opened[0].redirect, 'kidocoach://apple-auth');
  assert.equal(authorize.searchParams.get('client_id'), 'com.kidocoach.web');
  assert.equal(authorize.searchParams.get('redirect_uri'), 'https://kidocoach.app/auth/apple/callback');
  const { signedIn } = state.credentials[0];
  assert.equal(signedIn.idToken, 'apple.id.token');
  assert.equal(authorize.searchParams.get('nonce'), `sha256(${signedIn.rawNonce})`,
    'Apple gets the hash, Firebase the raw nonce');
  assert.notEqual(authorize.searchParams.get('state'), signedIn.rawNonce);

  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(state.calls, [
    { name: 'registerAppleAuthorization', data: { authorizationCode: 'apple-code', client: 'service' } },
  ]);
});

test('a guest on Android links Apple without changing its UID', async () => {
  const { accounts, state, auth } = accountHarness({
    os: 'android',
    env: ANDROID_APPLE,
    browser: (url) => ({
      type: 'success',
      url: `kidocoach://apple-auth?state=${url.searchParams.get('state')}&id_token=apple.id.token`,
    }),
  });
  const user = await accounts.connectParentProvider('apple');
  assert.equal(user.uid, 'guest');
  assert.equal(auth.currentUser.isAnonymous, false);
  assert.equal(state.credentials[0].linked.idToken, 'apple.id.token');
  assert.deepEqual(state.calls, [], 'no authorization code, nothing to register');
});

test('Android Apple sign-in fails closed on cancel, a foreign response, or a missing token', async () => {
  const attempt = async (browser) => {
    const h = accountHarness({ os: 'android', env: ANDROID_APPLE, browser });
    await assert.rejects(h.accounts.loginParentProvider('apple'));
    assert.deepEqual(h.state.credentials, []);
    assert.equal(h.auth.currentUser.uid, 'guest');
    return h.accounts.loginParentProvider('apple').catch((error) => ({ code: error.code, cancelled: h.accounts.isAccountCancellation(error) }));
  };
  assert.deepEqual(await attempt(() => ({ type: 'cancel' })), { code: 'account/cancelled', cancelled: true });
  assert.deepEqual(await attempt(() => ({ type: 'dismiss' })), { code: 'account/cancelled', cancelled: true });
  assert.deepEqual(
    await attempt(() => ({ type: 'success', url: 'kidocoach://apple-auth?state=attacker&id_token=stolen.id.token' })),
    { code: 'account/apple-web-failed', cancelled: false });
  assert.deepEqual(
    await attempt((url) => ({ type: 'success', url: `kidocoach://apple-auth?state=${url.searchParams.get('state')}&error=user_cancelled_authorize` })),
    { code: 'account/cancelled', cancelled: true });
  assert.deepEqual(
    await attempt((url) => ({ type: 'success', url: `kidocoach://apple-auth?state=${url.searchParams.get('state')}` })),
    { code: 'account/missing-token', cancelled: false });
});

test('iOS keeps the native Apple sheet and the request older backends expect', async () => {
  const { accounts, state } = accountHarness({
    os: 'ios',
    env: ANDROID_APPLE,
    browser: () => { throw new Error('the browser flow must not be used on iOS'); },
    signInAsync: async () => ({ identityToken: 'native.id.token', authorizationCode: 'native-code' }),
  });
  assert.deepEqual(await accounts.getAvailableAccountProviders(), ['apple']);
  await accounts.loginParentProvider('apple');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(state.opened.length, 0);
  assert.equal(state.credentials[0].signedIn.idToken, 'native.id.token');
  assert.deepEqual(state.calls, [{ name: 'registerAppleAuthorization', data: { authorizationCode: 'native-code' } }]);
});

test('deleting an Apple-linked account from Android has the server revoke the fresh grant', async () => {
  const { accounts, state } = accountHarness({
    os: 'android',
    env: ANDROID_APPLE,
    browser: (url) => ({
      type: 'success',
      url: `kidocoach://apple-auth?state=${url.searchParams.get('state')}&id_token=apple.id.token&code=fresh-code`,
    }),
  });
  assert.equal(await accounts.revokeAppleSignInWithPrompt(), false, 'not revoked yet: the caller retries without the flag');
  assert.deepEqual(state.calls, [
    { name: 'registerAppleAuthorization', data: { authorizationCode: 'fresh-code', client: 'service' } },
  ]);
});

function purchasesHarness(os) {
  const state = { configuredWith: null, loggedIn: [], appUserId: '$RCAnonymousID:device' };
  const purchases = {
    LOG_LEVEL: { DEBUG: 'debug', WARN: 'warn' },
    PURCHASES_ERROR_CODE: {},
    setLogLevel: async () => {},
    configure: ({ apiKey }) => { state.configuredWith = apiKey; },
    getAppUserID: async () => state.appUserId,
    logIn: async (uid) => {
      state.loggedIn.push(uid);
      state.appUserId = uid;
      // RevenueCat keys entitlements by app user ID, whichever store sold the subscription.
      return { customerInfo: { entitlements: { active: state.entitlementsBy?.[uid] ?? {}, all: {} } } };
    },
    invalidateCustomerInfoCache: async () => {},
    getCustomerInfo: async () => ({ entitlements: { active: state.entitlementsBy?.[state.appUserId] ?? {}, all: {} } }),
  };
  const auth = { currentUser: { uid: 'family-uid', isAnonymous: false } };
  const load = loader({
    __env: { EXPO_PUBLIC_REVENUECAT_IOS_API_KEY: 'appl_key', EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY: 'goog_key' },
    'react-native': { Platform: { OS: os } },
    'react-native-purchases': { __esModule: true, default: purchases },
    [path.join(root, 'services/firebase.ts')]: { auth, ensureAuth: async () => auth.currentUser },
  });
  return { state, auth, service: load('services/purchases.ts') };
}

test('one subscription unlocks iPhone and Android: both bind RevenueCat to the same Firebase UID', async () => {
  // Bought on the App Store; the family then signs in on an Android phone.
  const appStoreSubscription = { 'family-uid': { kidocoach_pro: { productIdentifier: 'YearlyAccess', store: 'APP_STORE' } } };
  for (const [os, key] of [['ios', 'appl_key'], ['android', 'goog_key']]) {
    const { service, state } = purchasesHarness(os);
    state.entitlementsBy = appStoreSubscription;
    assert.equal(await service.refreshEntitlementFromRevenueCat(), true, os);
    assert.equal(state.configuredWith, key, `${os} uses its own store key`);
    assert.deepEqual(state.loggedIn, ['family-uid'], `${os} identifies the customer by Firebase UID`);
    assert.equal(await service.refreshEntitlementFromRevenueCat(), true, 'later checks reuse the identity');
    assert.deepEqual(state.loggedIn, ['family-uid']);
  }

  // A different account on the same phone does not inherit it.
  const other = purchasesHarness('android');
  other.state.entitlementsBy = appStoreSubscription;
  other.auth.currentUser = { uid: 'another-family', isAnonymous: false };
  assert.equal(await other.service.refreshEntitlementFromRevenueCat(), false);
  assert.deepEqual(other.state.loggedIn, ['another-family']);
});
