import AsyncStorage from '@react-native-async-storage/async-storage';
import { ChildProfile } from '../types';
import { doc, getDoc, getDocFromServer, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import { normalizeChildProfile } from '../utils/childProfile';
import {
  MAX_CHILDREN, PRIMARY_CHILD_ID, childIdOf, isExtraChildId, planChildSync, sortChildren,
} from '../utils/children';

/** Single-child profile written by builds before multi-child; migrated on first read. */
const LEGACY_PROFILE_KEY = 'child_profile_v1';
const FAMILY_KEY = 'child_profiles_v2';

type FamilyStore = {
  userId: string;
  activeChildId: string;
  children: ChildProfile[];
  /** Children saved on this device that the cloud copy doesn't have yet. */
  unsynced: string[];
};

type UserProfileDoc = {
  childName: string;
  age: number;
  voice: ChildProfile['voice'];
  tone: ChildProfile['tone'];
  avatarId: string;
  updatedAt: number;
};

function isValidVoice(value: unknown): value is ChildProfile['voice'] {
  return value === 'woman' || value === 'man';
}

function isValidTone(value: unknown): value is ChildProfile['tone'] {
  return value === 'cheerful' || value === 'encouraging' || value === 'calm';
}

const familyListeners = new Set<() => void>();
let familyWrite: Promise<unknown> = Promise.resolve();

/** Fires after the children on this device, or the child being viewed, change. */
export function subscribeFamily(listener: () => void): () => void {
  familyListeners.add(listener);
  return () => { familyListeners.delete(listener); };
}

function notifyFamilyChanged(): void {
  familyListeners.forEach((listener) => listener());
}

async function discardStoredFamily(key: string, reason: string): Promise<null> {
  console.warn('[Profile] clearing invalid stored profile:', reason);
  await AsyncStorage.removeItem(key);
  return null;
}

function parseFamilyStore(value: unknown): FamilyStore | null {
  if (value === null || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.userId !== 'string' || !raw.userId || !Array.isArray(raw.children)) return null;
  const children: ChildProfile[] = [];
  for (const entry of raw.children) {
    const child = normalizeChildProfile(entry, raw.userId);
    if (!child || children.some((other) => childIdOf(other) === childIdOf(child))) continue;
    if (children.length < MAX_CHILDREN) children.push(child);
  }
  if (!children.length) return null;
  const ids = children.map(childIdOf);
  return {
    userId: raw.userId,
    children: sortChildren(children),
    activeChildId: typeof raw.activeChildId === 'string' && ids.includes(raw.activeChildId)
      ? raw.activeChildId : childIdOf(sortChildren(children)[0]),
    unsynced: Array.isArray(raw.unsynced)
      ? raw.unsynced.filter((id): id is string => typeof id === 'string' && ids.includes(id)) : [],
  };
}

async function writeFamily(store: FamilyStore): Promise<void> {
  await AsyncStorage.setItem(FAMILY_KEY, JSON.stringify(store));
}

/** The family stored on this device, whoever it belongs to. */
async function readStoredFamily(): Promise<FamilyStore | null> {
  const raw = await AsyncStorage.getItem(FAMILY_KEY);
  if (raw) {
    try {
      return parseFamilyStore(JSON.parse(raw)) ?? await discardStoredFamily(FAMILY_KEY, 'invalid-family');
    } catch {
      return discardStoredFamily(FAMILY_KEY, 'json-parse-failure');
    }
  }
  const legacy = await AsyncStorage.getItem(LEGACY_PROFILE_KEY);
  if (!legacy) return null;
  try {
    const profile = normalizeChildProfile(JSON.parse(legacy));
    if (!profile) return discardStoredFamily(LEGACY_PROFILE_KEY, 'invalid-profile');
    const store: FamilyStore = {
      userId: profile.userId, activeChildId: childIdOf(profile), children: [profile], unsynced: [],
    };
    await writeFamily(store);
    await AsyncStorage.removeItem(LEGACY_PROFILE_KEY);
    return store;
  } catch {
    return discardStoredFamily(LEGACY_PROFILE_KEY, 'json-parse-failure');
  }
}

/** Never show one family's cached setup under another Firebase identity. */
async function readFamily(): Promise<FamilyStore | null> {
  await auth.authStateReady();
  const uid = auth.currentUser?.uid;
  if (!uid) return null;
  const store = await readStoredFamily();
  return store?.userId === uid ? store : null;
}

/** Serialises read-modify-write updates of the family store. */
function updateFamily<T>(
  userId: string,
  update: (store: FamilyStore | null) => { store: FamilyStore | null; result: T }
): Promise<T> {
  const next = familyWrite.then(async () => {
    const stored = await readStoredFamily();
    const { store, result } = update(stored?.userId === userId ? stored : null);
    if (store) await writeFamily(store);
    else if (stored?.userId === userId) await AsyncStorage.removeItem(FAMILY_KEY);
    return result;
  });
  familyWrite = next.catch(() => undefined);
  return next.then((result) => {
    notifyFamilyChanged();
    return result;
  });
}

function validProfile(profile: ChildProfile, purpose: string): ChildProfile {
  const normalized = normalizeChildProfile(profile, profile.userId);
  if (!normalized) throw new Error(`Cannot ${purpose} an invalid child profile.`);
  return normalized;
}

/**
 * Adds or updates one child on this device. `activate` also makes it the child being viewed.
 * The copy is marked unsynced until {@link saveUserProfileDoc} backs it up.
 */
export async function saveChildProfile(profile: ChildProfile, options: { activate?: boolean } = {}): Promise<void> {
  if (auth.currentUser?.uid !== profile.userId) {
    throw new Error('The family account changed. Please reload before saving its setup.');
  }
  const normalized = validProfile(profile, 'save');
  const id = childIdOf(normalized);
  await updateFamily(profile.userId, (store) => {
    const children = store?.children ?? [];
    const existing = children.find((child) => childIdOf(child) === id);
    if (!existing && children.length >= MAX_CHILDREN) {
      throw new Error(`You can add up to ${MAX_CHILDREN} children.`);
    }
    const createdAt = existing ? existing.createdAt : normalized.createdAt ?? Date.now();
    const saved: ChildProfile = { ...normalized, ...(createdAt ? { createdAt } : {}) };
    return {
      result: undefined,
      store: {
        userId: profile.userId,
        children: sortChildren([...children.filter((child) => childIdOf(child) !== id), saved]),
        activeChildId: options.activate || !store ? id : store.activeChildId,
        unsynced: Array.from(new Set([...(store?.unsynced ?? []), id])),
      },
    };
  });
}

/** Caches a child's server star total on this device; never needs a cloud backup. */
export async function cacheChildStars(userId: string, childId: string, totalStars: number): Promise<void> {
  if (auth.currentUser?.uid !== userId) return;
  await updateFamily(userId, (store) => ({
    result: undefined,
    store: store && {
      ...store,
      children: store.children.map((child) =>
        childIdOf(child) === childId ? { ...child, totalStarsEarned: totalStars } : child),
    },
  }));
}

/** Removes one child from this device only; the server side is the `removeChild` callable. */
export async function removeChildProfile(userId: string, childId: string): Promise<void> {
  await updateFamily(userId, (store) => {
    if (!store) return { store: null, result: undefined };
    const children = store.children.filter((child) => childIdOf(child) !== childId);
    if (!children.length) return { store: null, result: undefined };
    return {
      result: undefined,
      store: {
        ...store,
        children,
        activeChildId: store.activeChildId === childId ? childIdOf(children[0]) : store.activeChildId,
        unsynced: store.unsynced.filter((id) => id !== childId),
      },
    };
  });
}

/** Firestore cannot store arrays of arrays, and rejects the `undefined` of optional fields. */
function toCloudProfile(profile: ChildProfile): Record<string, unknown> {
  return JSON.parse(JSON.stringify({
    ...profile,
    activityStack: profile.activityStack.map((activities) => ({ activities })),
  }));
}

/**
 * Backs one child up to `users/{uid}`. The primary child keeps the single-child fields
 * (`childProfile` + the top-level name/voice fields older builds and the website read);
 * every other child is one entry of the `children` map.
 */
export async function saveUserProfileDoc(profile: ChildProfile): Promise<void> {
  const normalized = validProfile(profile, 'back up');
  if (auth.currentUser?.uid !== profile.userId) {
    throw new Error('Sign in to the family account before saving its profile.');
  }
  const id = childIdOf(normalized);
  const userRef = doc(db, 'users', profile.userId);
  if (id === PRIMARY_CHILD_ID) {
    const payload: UserProfileDoc = {
      childName: normalized.childName,
      age: normalized.age,
      voice: normalized.voice,
      tone: normalized.tone,
      avatarId: normalized.avatarId,
      updatedAt: Date.now(),
    };
    await setDoc(userRef, { ...payload, childProfile: toCloudProfile(normalized) }, {
      mergeFields: [...Object.keys(payload), 'childProfile'],
    });
  } else {
    // mergeFields replaces this child's entry whole, so dropped optional fields don't linger.
    await setDoc(userRef, { children: { [id]: toCloudProfile(normalized) } }, {
      mergeFields: [`children.${id}`],
    });
  }
  await updateFamily(profile.userId, (store) => ({
    result: undefined,
    store: store && { ...store, unsynced: store.unsynced.filter((childId) => childId !== id) },
  }));
}

/** Every child saved in the cloud for this account (server read; throws when unreachable). */
export async function fetchRecoverableChildren(userId: string): Promise<ChildProfile[]> {
  if (auth.currentUser?.uid !== userId) throw new Error('The family account has changed. Please sign in again.');
  const snap = await getDocFromServer(doc(db, 'users', userId));
  if (auth.currentUser?.uid !== userId) throw new Error('The family account changed during recovery.');
  if (!snap.exists()) return [];
  const data = snap.data() as Record<string, unknown>;
  const children: ChildProfile[] = [];
  if (data.childProfile !== undefined) {
    const primary = normalizeChildProfile(data.childProfile, userId);
    if (primary && childIdOf(primary) === PRIMARY_CHILD_ID) children.push(primary);
    else console.warn('[Profile] Cloud questionnaire profile is invalid; setup is required.');
  }
  const extras = data.children !== null && typeof data.children === 'object' && !Array.isArray(data.children)
    ? data.children as Record<string, unknown> : {};
  for (const [id, value] of Object.entries(extras)) {
    const child = isExtraChildId(id) ? normalizeChildProfile(value, userId) : null;
    if (child && child.childId === id) children.push(child);
    else console.warn('[Profile] Skipping an unreadable cloud child profile.');
  }
  return sortChildren(children).slice(0, MAX_CHILDREN);
}

/** Replaces this device's family with the cloud copy (after signing in on a new device). */
export async function recoverFamily(userId: string): Promise<ChildProfile[]> {
  const children = await fetchRecoverableChildren(userId);
  if (auth.currentUser?.uid !== userId) throw new Error('The family account changed during recovery.');
  if (!children.length) return [];
  await updateFamily(userId, (store) => ({
    result: undefined,
    store: {
      userId,
      children,
      activeChildId: store && children.some((child) => childIdOf(child) === store.activeChildId)
        ? store.activeChildId : childIdOf(children[0]),
      unsynced: [],
    },
  }));
  return children;
}

/**
 * Keeps a linked account's devices in step: children added or removed on another device appear
 * here, and device copies that were never backed up are uploaded. See `planChildSync`.
 */
export async function syncChildrenWithCloud(userId: string): Promise<{ added: string[]; removed: string[] }> {
  const cloud = await fetchRecoverableChildren(userId);
  const plan = await updateFamily(userId, (store) => {
    if (!store) return { store: null, result: null };
    const next = planChildSync(store.children, cloud, store.unsynced);
    const children = sortChildren(next.children);
    return {
      result: next,
      store: {
        userId,
        children,
        activeChildId: children.some((child) => childIdOf(child) === store.activeChildId)
          ? store.activeChildId : childIdOf(children[0]),
        unsynced: next.upload,
      },
    };
  });
  if (!plan) return { added: [], removed: [] };
  for (const child of plan.children) {
    if (!plan.upload.includes(childIdOf(child))) continue;
    await saveUserProfileDoc(child).catch((err) => {
      console.warn('[Profile] Child backup will retry on the next sync:', err);
    });
  }
  return { added: plan.added, removed: plan.removed };
}

/**
 * Uploads children saved on this device whose backup never completed (any account, guests
 * included). Returns the ids that are still not backed up.
 */
export async function backUpUnsyncedChildren(userId: string): Promise<string[]> {
  const store = await readFamily();
  if (!store || store.userId !== userId) return [];
  const failed: string[] = [];
  for (const child of store.children) {
    const id = childIdOf(child);
    if (!store.unsynced.includes(id)) continue;
    await saveUserProfileDoc(child).catch((err) => {
      console.warn('[Profile] Child backup failed:', err);
      failed.push(id);
    });
  }
  return failed;
}

export async function getUserProfileDoc(userId: string): Promise<UserProfileDoc | null> {
  if (!userId) return null;
  const snap = await getDoc(doc(db, 'users', userId));
  if (!snap.exists()) return null;
  const data = snap.data() as Partial<UserProfileDoc>;
  if (
    typeof data.childName !== 'string' ||
    typeof data.age !== 'number' ||
    !isValidVoice(data.voice) ||
    !isValidTone(data.tone) ||
    typeof data.avatarId !== 'string'
  ) {
    return null;
  }

  return {
    childName: data.childName.trim(),
    age: data.age,
    voice: data.voice,
    tone: data.tone,
    avatarId: data.avatarId,
    updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
  };
}

/** Every child of the signed-in family on this device, oldest first. */
export async function getChildren(): Promise<ChildProfile[]> {
  return (await readFamily())?.children ?? [];
}

/** One child by id, or the child currently being viewed. */
export async function getChildProfile(childId?: string): Promise<ChildProfile | null> {
  const store = await readFamily();
  if (!store) return null;
  return store.children.find((child) => childIdOf(child) === (childId ?? store.activeChildId)) ?? null;
}

export async function getActiveChildId(): Promise<string | null> {
  return (await readFamily())?.activeChildId ?? null;
}

/** Switches the child being viewed. Returns false when that child isn't on this device. */
export async function setActiveChildId(childId: string): Promise<boolean> {
  await auth.authStateReady();
  const uid = auth.currentUser?.uid;
  if (!uid) return false;
  return updateFamily(uid, (store) => {
    if (!store?.children.some((child) => childIdOf(child) === childId)) return { store, result: false };
    return { store: { ...store, activeChildId: childId }, result: true };
  });
}

export async function clearChildProfile(): Promise<void> {
  await familyWrite;
  await AsyncStorage.removeMany([FAMILY_KEY, LEGACY_PROFILE_KEY]);
  notifyFamilyChanged();
}

export async function hasCompletedOnboarding(): Promise<boolean> {
  return (await getChildren()).length > 0;
}
