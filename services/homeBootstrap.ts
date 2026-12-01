import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, getDocFromServer, getDocsFromServer } from 'firebase/firestore';
import { db } from './firebase';
import { childCollection } from './childPaths';
import { cacheRoutines, readCachedRoutines } from './routineLocalCache';
import { LocalDailyCompletion, Routine } from '../types';
import { PRIMARY_CHILD_ID } from '../utils/children';
import {
  RoutineChild, composeRoutine, isRoutineDocFor, normalizeActivityDocs, normalizeRoutineMeta,
  routineChildrenFromUserDoc,
} from '../utils/routineDocs';
import { completionStorageKey } from '../utils/dailyCompletion';
import { getTodayISO } from '../utils/date';

type HomeBootstrapSnapshot = {
  userId: string;
  routines: Routine[];
  completions: Record<string, LocalDailyCompletion>;
  warmedRoutineIds: Record<string, true>;
  createdAt: number;
};

let snapshot: HomeBootstrapSnapshot | null = null;

async function readTodaysCompletion(routineId: string): Promise<LocalDailyCompletion | null> {
  try {
    const raw = await AsyncStorage.getItem(completionStorageKey(routineId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LocalDailyCompletion;
    if (parsed.date !== getTodayISO()) return null;
    if (!Array.isArray(parsed.morning) || !Array.isArray(parsed.evening)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function fetchChildRoutines(
  userId: string,
  childId: string,
  child: Promise<RoutineChild | undefined>
): Promise<Routine[]> {
  const routineDocs = await getDocsFromServer(childCollection(userId, childId, 'routines'));
  return Promise.all(
    routineDocs.docs.filter((routineDoc) => isRoutineDocFor(childId, routineDoc.id)).map(async (routineDoc) => {
      const meta = normalizeRoutineMeta(routineDoc.id, routineDoc.data() as Record<string, unknown>);
      const activityDocs = await getDocsFromServer(
        childCollection(userId, childId, 'routines', routineDoc.id, 'activities')
      );
      const activities = normalizeActivityDocs(
        activityDocs.docs.map((activityDoc) => ({
          id: activityDoc.id,
          data: activityDoc.data() as Record<string, unknown>,
        }))
      );
      return composeRoutine(userId, childId, meta, activities, await child);
    })
  );
}

/** Routines of every child. The primary child's reads overlap the user doc read; the others follow it. */
async function fetchRemoteRoutines(userId: string): Promise<Routine[]> {
  const children = getDocFromServer(doc(db, 'users', userId))
    .then((snap) => routineChildrenFromUserDoc(snap.exists() ? snap.data() : null));
  const [primaryRoutines, extraRoutines] = await Promise.all([
    fetchChildRoutines(userId, PRIMARY_CHILD_ID, children.then((byId) => byId.get(PRIMARY_CHILD_ID))),
    children.then((byId) => Promise.all(
      Array.from(byId.keys())
        .filter((childId) => childId !== PRIMARY_CHILD_ID)
        .map((childId) => fetchChildRoutines(userId, childId, Promise.resolve(byId.get(childId))))
    )),
  ]);
  return [...primaryRoutines, ...extraRoutines.flat()];
}

// Past this, boot proceeds from the on-device routine cache (when one exists) instead of waiting
// on a slow or flaky connection; the server result still refreshes the cache when it lands.
const REMOTE_ROUTINES_BOOT_BUDGET_MS = 6000;

export async function primeHomeBootstrap(userId: string): Promise<HomeBootstrapSnapshot> {
  const remote = fetchRemoteRoutines(userId).then(async (fetched) => {
    await cacheRoutines(userId, fetched).catch((err) => {
      console.warn('[HomeBootstrap] Failed to cache remote routines:', err);
    });
    return fetched;
  });

  let routines: Routine[];
  let budgetTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    routines = await Promise.race([
      remote,
      new Promise<never>((_, reject) => {
        budgetTimer = setTimeout(
          () => reject(new Error('Remote routines exceeded boot budget.')),
          REMOTE_ROUTINES_BOOT_BUDGET_MS
        );
      }),
    ]);
  } catch (err) {
    remote.catch(() => {});
    routines = await readCachedRoutines(userId);
    // Nothing usable on device yet (e.g. first launch after sign-in): the server is the only source.
    if (routines.length === 0) routines = await remote;
    else console.warn('[HomeBootstrap] Using cached routines:', err);
  } finally {
    clearTimeout(budgetTimer);
  }

  const completions: Record<string, LocalDailyCompletion> = {};
  await Promise.all(
    routines.map(async (routine) => {
      const completion = await readTodaysCompletion(routine.id);
      if (completion) {
        completions[routine.id] = completion;
      }
    })
  );

  snapshot = {
    userId,
    routines,
    completions,
    warmedRoutineIds: snapshot?.userId === userId ? snapshot.warmedRoutineIds : {},
    createdAt: Date.now(),
  };

  return snapshot;
}

export function getHomeBootstrapSnapshot(userId?: string): HomeBootstrapSnapshot | null {
  if (!snapshot) return null;
  if (userId && snapshot.userId !== userId) return null;
  return snapshot;
}

export function markRoutineWarmed(routineId: string, warmed: boolean): void {
  if (!snapshot) return;
  if (warmed) {
    snapshot.warmedRoutineIds[routineId] = true;
    return;
  }
  delete snapshot.warmedRoutineIds[routineId];
}

/** Forgets every "playable offline" confirmation (e.g. the family language changed). */
export function clearWarmedRoutines(): void {
  if (snapshot) snapshot.warmedRoutineIds = {};
}

export function isRoutineWarmed(routineId: string): boolean {
  if (!snapshot) return false;
  return Boolean(snapshot.warmedRoutineIds[routineId]);
}

export function clearHomeBootstrap(): void {
  snapshot = null;
}
