import { useState, useEffect } from 'react';
import {
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../services/firebase';
import { childCollection, childDoc } from '../services/childPaths';
import { defaultDurationMinutes, resolveDurationMode, starsForStep } from '../constants/activities';
import { Routine } from '../types';
import { getHomeBootstrapSnapshot } from '../services/homeBootstrap';
import { cacheRoutine, cacheRoutines } from '../services/routineLocalCache';
import { isMorningTime } from '../utils/timeOfDay';
import { PRIMARY_CHILD_ID, RoutineSegment, parseRoutineId, routineIdFor } from '../utils/children';
import {
  ActivityDoc, RoutineChild, RoutineMeta, composeRoutine, isRoutineDocFor, normalizeActivityDocs,
  normalizeRoutineMeta, routineChildrenFromUserDoc,
} from '../utils/routineDocs';

function inferSegment(routine: Routine): RoutineSegment {
  const { docId } = parseRoutineId(routine.id);
  if (docId === 'morning' || docId === 'evening') return docId;
  const anchorTime = routine.stepTimes?.[0] ?? routine.scheduledTime;
  return isMorningTime(anchorTime) ? 'morning' : 'evening';
}

function routineChildId(routine: Routine): string {
  return routine.childId ?? parseRoutineId(routine.id).childId;
}

/**
 * Subscribe to a single routine by its app id (`morning`, `{childId}_evening`, ...).
 * Returns the routine and a loading flag.
 */
export function useRoutine(routineId: string, userId: string) {
  const [routine, setRoutine] = useState<Routine | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (!routineId || !userId) return;

    const { childId, docId } = parseRoutineId(routineId);
    let latestChild: RoutineChild | null = null;
    let latestMeta: RoutineMeta | null = null;
    let latestActivities: ActivityDoc[] = [];
    let userReady = false;
    let routineReady = false;
    let activitiesReady = false;

    const emit = () => {
      if (!userReady || !routineReady || !activitiesReady) return;
      if (!latestMeta) {
        setRoutine(null);
        setLoading(false);
        return;
      }
      setRoutine(composeRoutine(userId, childId, latestMeta, latestActivities, latestChild));
      setLoading(false);
    };
    const fail = (err: Error) => {
      setError(err);
      setLoading(false);
    };

    const unsubscribeUser = onSnapshot(
      doc(db, 'users', userId),
      { includeMetadataChanges: true },
      (snap) => {
        if (snap.metadata.fromCache) return;
        latestChild = routineChildrenFromUserDoc(snap.exists() ? snap.data() : null).get(childId) ?? null;
        userReady = true;
        emit();
      },
      fail
    );

    const unsubscribeRoutine = onSnapshot(
      childDoc(userId, childId, 'routines', docId),
      (snap) => {
        latestMeta = snap.exists()
          ? normalizeRoutineMeta(snap.id, snap.data() as Record<string, unknown>)
          : null;
        routineReady = true;
        emit();
      },
      fail
    );

    const unsubscribeActivities = onSnapshot(
      childCollection(userId, childId, 'routines', docId, 'activities'),
      (snap) => {
        latestActivities = normalizeActivityDocs(
          snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }))
        );
        activitiesReady = true;
        emit();
      },
      fail
    );

    return () => {
      unsubscribeUser();
      unsubscribeRoutine();
      unsubscribeActivities();
    };
  }, [routineId, userId]);

  return { routine, loading, error };
}

type ChildRoutinesSubscription = {
  isReady: () => boolean;
  routines: (child: RoutineChild | undefined) => Routine[];
  unsubscribe: () => void;
};

/** Live routines (with their activities) of one child. */
function subscribeChildRoutines(
  userId: string,
  childId: string,
  onChange: () => void,
  onError: (err: Error) => void
): ChildRoutinesSubscription {
  const metaById = new Map<string, RoutineMeta>();
  const activitiesById = new Map<string, ActivityDoc[]>();
  const activityUnsubs = new Map<string, () => void>();
  let routinesReady = false;

  const unsubscribeRoutines = onSnapshot(
    childCollection(userId, childId, 'routines'),
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.metadata.fromCache) return;
      const nextIds = new Set<string>();

      snap.docs.forEach((d) => {
        if (!isRoutineDocFor(childId, d.id)) return;
        nextIds.add(d.id);
        metaById.set(d.id, normalizeRoutineMeta(d.id, d.data() as Record<string, unknown>));

        if (!activityUnsubs.has(d.id)) {
          const unsub = onSnapshot(
            childCollection(userId, childId, 'routines', d.id, 'activities'),
            { includeMetadataChanges: true },
            (activitySnap) => {
              if (activitySnap.metadata.fromCache) return;
              activitiesById.set(
                d.id,
                normalizeActivityDocs(
                  activitySnap.docs.map((a) => ({ id: a.id, data: a.data() as Record<string, unknown> }))
                )
              );
              onChange();
            },
            onError
          );
          activityUnsubs.set(d.id, unsub);
        }
      });

      Array.from(metaById.keys()).forEach((id) => {
        if (nextIds.has(id)) return;
        metaById.delete(id);
        activitiesById.delete(id);
        activityUnsubs.get(id)?.();
        activityUnsubs.delete(id);
      });

      routinesReady = true;
      onChange();
    },
    onError
  );

  return {
    isReady: () => routinesReady && Array.from(metaById.keys()).every((id) => activitiesById.has(id)),
    routines: (child) => Array.from(metaById.values()).map((meta) =>
      composeRoutine(userId, childId, meta, activitiesById.get(meta.id) ?? [], child)),
    unsubscribe: () => {
      unsubscribeRoutines();
      Array.from(activityUnsubs.values()).forEach((unsub) => unsub());
    },
  };
}

/**
 * Subscribe to the routines of every child of a user. Each routine carries its `childId`
 * (absent for the primary child); screens filter by the child being viewed.
 */
export function useUserRoutines(userId: string) {
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      setRoutines([]);
      return;
    }

    const bootstrapped = getHomeBootstrapSnapshot(userId);
    if (bootstrapped?.routines?.length) {
      setRoutines(bootstrapped.routines);
      setLoading(false);
    } else {
      setLoading(true);
    }

    let children = new Map<string, RoutineChild>();
    const subscriptions = new Map<string, ChildRoutinesSubscription>();
    let userReady = false;

    const fail = (err: Error) => {
      setError(err);
      setLoading(false);
    };

    const emit = () => {
      if (!userReady || Array.from(subscriptions.values()).some((sub) => !sub.isReady())) return;
      const data = Array.from(subscriptions.entries())
        .flatMap(([childId, sub]) => sub.routines(children.get(childId)))
        .sort((a, b) => a.id.localeCompare(b.id));
      setRoutines(data);
      setLoading(false);
      cacheRoutines(userId, data).catch((err) => {
        console.warn('[useUserRoutines] Failed to cache routines:', err);
      });
    };

    // The primary child's routines never wait for the user doc.
    subscriptions.set(PRIMARY_CHILD_ID, subscribeChildRoutines(userId, PRIMARY_CHILD_ID, emit, fail));

    const unsubscribeUser = onSnapshot(
      doc(db, 'users', userId),
      (snap) => {
        children = routineChildrenFromUserDoc(snap.exists() ? snap.data() : null);
        for (const childId of children.keys()) {
          if (!subscriptions.has(childId)) {
            subscriptions.set(childId, subscribeChildRoutines(userId, childId, emit, fail));
          }
        }
        for (const [childId, sub] of Array.from(subscriptions.entries())) {
          if (childId === PRIMARY_CHILD_ID || children.has(childId)) continue;
          sub.unsubscribe();
          subscriptions.delete(childId);
        }
        userReady = true;
        emit();
      },
      fail
    );

    return () => {
      unsubscribeUser();
      Array.from(subscriptions.values()).forEach((sub) => sub.unsubscribe());
    };
  }, [userId]);

  return { routines, loading, error };
}

/**
 * Save or update a routine in Firestore under the fixed IDs morning/evening of its child.
 * Activities are stored as one document per step in `activities`.
 */
export async function saveRoutine(routine: Routine): Promise<void> {
  if (!routine.userId) {
    throw new Error('Cannot save routine without userId.');
  }

  const childId = routineChildId(routine);
  const segment = inferSegment(routine);
  const routineRef = childDoc(routine.userId, childId, 'routines', segment);
  const existingActivities = await getDocs(
    childCollection(routine.userId, childId, 'routines', segment, 'activities')
  );

  const batch = writeBatch(db);
  existingActivities.docs.forEach((activityDoc) => {
    batch.delete(activityDoc.ref);
  });

  const stepTimes = routine.stepTimes ?? [];
  const stepIds = routine.stepIds ?? [];
  routine.activityStack.forEach((step, index) => {
    const activityKey = step[0];
    if (!activityKey) return;
    const stepId = typeof stepIds[index] === 'string' && stepIds[index].length > 0
      ? stepIds[index]
      : `step_${index}`;
    batch.set(childDoc(routine.userId, childId, 'routines', segment, 'activities', stepId), {
      activityKey,
      order: index,
      time: stepTimes[index] ?? routine.scheduledTime,
      durationMinutes: routine.stepDurations?.[index] ?? defaultDurationMinutes(activityKey),
      durationMode: routine.stepDurationModes?.[index] ?? resolveDurationMode(activityKey, undefined, routine.stepDurations?.[index]),
      stars: routine.stepStars?.[index] ?? starsForStep(step),
      updatedAt: Date.now(),
    });
  });

  await batch.commit();

  const meta: Record<string, unknown> = {
    scheduledTime: stepTimes[0] ?? routine.scheduledTime,
    updatedAt: Date.now(),
  };
  if (typeof routine.notificationId === 'string' && routine.notificationId.length > 0) {
    meta.notificationId = routine.notificationId;
  }
  await setDoc(routineRef, meta, { merge: true });

  await cacheRoutine({
    ...routine,
    id: routineIdFor(childId, segment),
    ...(childId === PRIMARY_CHILD_ID ? {} : { childId }),
    stepIds: routine.activityStack.map((_, index) => stepIds[index] ?? `step_${index}`),
    stepTimes: routine.activityStack.map((_, index) => stepTimes[index] ?? routine.scheduledTime),
    stepDurations: routine.activityStack.map((step, index) =>
      routine.stepDurations?.[index] ?? defaultDurationMinutes(step[0])
    ),
    stepDurationModes: routine.activityStack.map((step, index) =>
      routine.stepDurationModes?.[index] ?? resolveDurationMode(step[0], undefined, routine.stepDurations?.[index])
    ),
    stepStars: routine.activityStack.map((step, index) => routine.stepStars?.[index] ?? starsForStep(step)),
  });
}

export async function saveRoutineIfMissing(routine: Routine): Promise<boolean> {
  if (!routine.userId) {
    throw new Error('Cannot save routine without userId.');
  }
  const childId = routineChildId(routine);
  const segment = inferSegment(routine);
  const existing = await getDoc(childDoc(routine.userId, childId, 'routines', segment));
  if (existing.exists()) return false;

  await saveRoutine({ ...routine, id: routineIdFor(childId, segment) });
  return true;
}

/**
 * Update only the notificationId field on an existing routine.
 */
export async function updateNotificationId(
  userId: string,
  routineId: string,
  notificationId: string
): Promise<void> {
  const { childId, docId } = parseRoutineId(routineId);
  await updateDoc(childDoc(userId, childId, 'routines', docId), { notificationId });
}

export async function deleteRoutine(userId: string, routineId: string): Promise<void> {
  const { childId, docId } = parseRoutineId(routineId);
  const activityDocs = await getDocs(childCollection(userId, childId, 'routines', docId, 'activities'));
  await Promise.all(activityDocs.docs.map((d) => deleteDoc(d.ref)));
  await deleteDoc(childDoc(userId, childId, 'routines', docId));
}
