import { httpsCallable } from 'firebase/functions';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getDoc, getDocs } from 'firebase/firestore';
import { ensureAuth, functions } from './firebase';
import { childCollection, childDoc } from './childPaths';
import { backUpUnsyncedChildren, cacheChildStars } from './profile';
import { PRIMARY_CHILD_ID, parseRoutineId } from '../utils/children';

interface AwardRoutineStepStarRequest {
  userId: string;
  /** Owner of the stars; omitted for the primary child. */
  childId?: string;
  routineId: string;
  date: string; // YYYY-MM-DD
  segment: 'morning' | 'evening';
  stepIndex: number;
  stepId: string;
  stars?: number;
}

interface AwardRoutineStepStarResponse {
  totalStars: number;
  awarded: boolean;
}

const pendingAwardsKey = (userId: string) => `pending_step_awards_${userId}`;
let pendingFlush: Promise<void> | null = null;
let pendingWrite: Promise<void> = Promise.resolve();

async function getPendingAwards(userId: string): Promise<AwardRoutineStepStarRequest[]> {
  const stored = await AsyncStorage.getItem(pendingAwardsKey(userId));
  try {
    const parsed: unknown = JSON.parse(stored ?? '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function updatePendingAwards(
  userId: string,
  update: (pending: AwardRoutineStepStarRequest[]) => AwardRoutineStepStarRequest[]
): Promise<void> {
  const next = pendingWrite.then(async () => {
    const key = pendingAwardsKey(userId);
    const pending = await getPendingAwards(userId);
    await AsyncStorage.setItem(key, JSON.stringify(update(pending)));
  });
  pendingWrite = next.catch(() => undefined);
  return next;
}

export async function queueRoutineStepStars(payload: AwardRoutineStepStarRequest): Promise<void> {
  await updatePendingAwards(payload.userId, (pending) => {
    if (pending.some((item) => item.date === payload.date && item.routineId === payload.routineId
      && item.segment === payload.segment && item.stepId === payload.stepId)) return pending;
    return [...pending, payload];
  });
}

/** The server refuses stars for a child that isn't in the family's cloud document. */
function isChildMissingError(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === 'functions/not-found';
}

export function flushPendingStepStars(userId: string): Promise<void> {
  if (pendingFlush) return pendingFlush;
  pendingFlush = (async () => {
    const repaired = new Set<string>();
    const sameAward = (a: AwardRoutineStepStarRequest, b: AwardRoutineStepStarRequest) =>
      a.date === b.date && a.routineId === b.routineId && a.segment === b.segment && a.stepId === b.stepId;
    while (true) {
      await pendingWrite;
      const pending = await getPendingAwards(userId);
      if (pending.length === 0) break;
      const current = pending[0];
      const childId = awardChildId(current);
      try {
        const award = await awardRoutineStepStar(current);
        await cacheChildStars(userId, childId, award.totalStars);
      } catch (err) {
        if (!isChildMissingError(err)) {
          console.warn('[Stars] Pending task award will retry:', err);
          break;
        }
        if (!repaired.has(childId)) {
          // The child's backup may never have completed (e.g. the app closed mid-save): finish it, then retry.
          repaired.add(childId);
          const stillUnsynced = await backUpUnsyncedChildren(userId).catch(() => [childId]);
          if (stillUnsynced.includes(childId)) break;
          continue;
        }
        // Backed up and still unknown to the server: the child was removed. Its stars have no
        // owner, and keeping them would block every other child's stars behind them.
        console.warn('[Stars] Dropping a star for a removed child.');
      }
      await updatePendingAwards(userId, (items) => items.filter((item) => !sameAward(item, current)));
    }
  })().finally(() => { pendingFlush = null; });
  return pendingFlush;
}

/** Awards queued before multi-child carry no child; their routine id still identifies it. */
function awardChildId(award: AwardRoutineStepStarRequest): string {
  return award.childId ?? parseRoutineId(award.routineId).childId;
}

/** One child's stars earned offline that the server hasn't counted yet. */
export async function getPendingStarCount(userId: string, childId: string = PRIMARY_CHILD_ID): Promise<number> {
  const pending = await getPendingAwards(userId);
  return pending
    .filter((item) => awardChildId(item) === childId)
    .reduce((sum, item) => sum + (item.stars ?? 1), 0);
}

/** A queued star no longer has an owner once its child is removed. */
export async function dropPendingStarsForChild(userId: string, childId: string): Promise<void> {
  await updatePendingAwards(userId, (pending) => pending.filter((item) => awardChildId(item) !== childId));
}

/** Drops every queued star (the family was reset). */
export async function clearPendingStars(userId: string): Promise<void> {
  await updatePendingAwards(userId, () => []);
}

/** Last known server total (live when reachable, else the cached profile) plus offline-earned stars. */
export async function getDisplayedTotalStars(
  userId: string,
  cachedTotal: number,
  childId: string = PRIMARY_CHILD_ID
): Promise<number> {
  const [remote, pending] = await Promise.all([
    getUserTotalStars(userId, childId).catch(() => null),
    getPendingStarCount(userId, childId),
  ]);
  return Math.max(cachedTotal, remote ?? 0) + pending;
}

export async function getUserTotalStars(userId: string, childId: string = PRIMARY_CHILD_ID): Promise<number | null> {
  if (!userId) return null;
  const statsRef = childDoc(userId, childId, 'stats', 'main');
  const snap = await getDoc(statsRef);
  if (snap.exists()) {
    const total = snap.data()?.totalStars;
    if (typeof total === 'number') return total;
  }

  const awardsRef = childCollection(userId, childId, 'awards');
  const awardsSnap = await getDocs(awardsRef);
  if (awardsSnap.empty) return null;

  let fallbackTotal = 0;
  awardsSnap.forEach((docSnap) => {
    const stars = docSnap.data()?.stars;
    fallbackTotal += typeof stars === 'number' ? stars : 1;
  });
  return fallbackTotal;
}

export async function awardRoutineStepStar(
  payload: AwardRoutineStepStarRequest
): Promise<AwardRoutineStepStarResponse> {
  await ensureAuth();
  const callable = httpsCallable<AwardRoutineStepStarRequest, AwardRoutineStepStarResponse>(
    functions,
    'awardRoutineStepStar'
  );
  const { childId: _queuedChildId, ...rest } = payload;
  const childId = awardChildId(payload);
  // Omit the key for the first child: the callable SDK would send `undefined` as `null`.
  const result = await callable({
    ...rest,
    ...(childId === PRIMARY_CHILD_ID ? {} : { childId }),
    stars: payload.stars ?? 1,
  });
  return result.data;
}
