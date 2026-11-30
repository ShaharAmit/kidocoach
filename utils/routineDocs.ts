import { defaultDurationMinutes, resolveDurationMode, starsForStep } from '../constants/activities';
import { ActivityKey, ActivityStep, ChildProfile, DurationMode, Routine } from '../types';
import { PRIMARY_CHILD_ID, isExtraChildId, routineIdFor } from './children';

/** The child fields a routine is rendered with; they live on the user doc, not on the routine. */
export type RoutineChild = {
  childName: string;
  childAge?: number;
  tone?: ChildProfile['tone'];
  voice?: ChildProfile['voice'];
  avatarId?: string;
};

export type RoutineMeta = {
  id: string;
  scheduledTime: string;
  notificationId?: string;
};

export type ActivityDoc = {
  id: string;
  activityKey: ActivityKey;
  order: number;
  time: string;
  durationMinutes: number;
  durationMode: DurationMode;
  stars: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function normalizeRoutineChild(raw: unknown): RoutineChild | null {
  if (!isRecord(raw)) return null;
  const childName = typeof raw.childName === 'string' ? raw.childName.trim() : '';
  if (!childName) return null;
  return {
    childName,
    childAge: typeof raw.age === 'number' ? raw.age : undefined,
    tone: raw.tone === 'cheerful' || raw.tone === 'encouraging' || raw.tone === 'calm' ? raw.tone : undefined,
    voice: raw.voice === 'woman' || raw.voice === 'man' ? raw.voice : undefined,
    avatarId: typeof raw.avatarId === 'string' && raw.avatarId.trim().length > 0 ? raw.avatarId : undefined,
  };
}

/**
 * Children of a `users/{uid}` doc by child id: the primary child from the top-level fields,
 * every other child from the `children` map (ADR-026).
 */
export function routineChildrenFromUserDoc(raw: unknown): Map<string, RoutineChild> {
  const children = new Map<string, RoutineChild>();
  if (!isRecord(raw)) return children;
  const primary = normalizeRoutineChild(raw);
  if (primary) children.set(PRIMARY_CHILD_ID, primary);
  if (isRecord(raw.children)) {
    for (const [id, value] of Object.entries(raw.children)) {
      const child = isExtraChildId(id) ? normalizeRoutineChild(value) : null;
      if (child) children.set(id, child);
    }
  }
  return children;
}

export function normalizeRoutineMeta(id: string, raw: Record<string, unknown>): RoutineMeta {
  return {
    id,
    scheduledTime: typeof raw.scheduledTime === 'string' ? raw.scheduledTime : '08:00',
    notificationId: typeof raw.notificationId === 'string' ? raw.notificationId : undefined,
  };
}

export function normalizeActivityDocs(docs: { id: string; data: Record<string, unknown> }[]): ActivityDoc[] {
  return docs
    .map((entry, index) => {
      const activityKey = entry.data.activityKey;
      const orderRaw = entry.data.order;
      const timeRaw = entry.data.time;
      if (typeof activityKey !== 'string') return null;
      if (typeof timeRaw !== 'string') return null;
      const minutes = entry.data.durationMinutes;

      return {
        id: entry.id,
        activityKey: activityKey as ActivityKey,
        order: typeof orderRaw === 'number' ? orderRaw : index,
        time: timeRaw,
        durationMinutes: typeof minutes === 'number' && Number.isInteger(minutes * 4) && minutes >= 0.25 && minutes <= 180
          ? minutes : defaultDurationMinutes(activityKey),
        durationMode: resolveDurationMode(
          activityKey,
          entry.data.durationMode,
          typeof minutes === 'number' ? minutes : undefined
        ),
        stars: Number.isInteger(entry.data.stars) && (entry.data.stars as number) >= 0 && (entry.data.stars as number) <= 2
          ? entry.data.stars as number : starsForStep([activityKey]),
      };
    })
    .filter((item): item is ActivityDoc => Boolean(item))
    .sort((a, b) => a.order - b.order);
}

/** Whether a routine document under `childId` is one the app shows. Extra children only have morning/evening. */
export function isRoutineDocFor(childId: string, docId: string): boolean {
  return childId === PRIMARY_CHILD_ID || docId === 'morning' || docId === 'evening';
}

export function composeRoutine(
  userId: string,
  childId: string,
  meta: RoutineMeta,
  activities: ActivityDoc[],
  child: RoutineChild | null | undefined
): Routine {
  const activityStack: ActivityStep[] = activities.map((item) => [item.activityKey]);
  const stepTimes = activities.map((item) => item.time);

  return {
    id: childId === PRIMARY_CHILD_ID ? meta.id : routineIdFor(childId, meta.id as 'morning' | 'evening'),
    userId,
    ...(childId === PRIMARY_CHILD_ID ? {} : { childId }),
    childName: child?.childName ?? '',
    childAge: child?.childAge,
    avatarId: child?.avatarId ?? 'becky',
    scheduledTime: meta.scheduledTime || stepTimes[0] || '08:00',
    activityStack,
    stepIds: activities.map((item) => item.id),
    stepTimes,
    stepDurations: activities.map((item) => item.durationMinutes),
    stepDurationModes: activities.map((item) => item.durationMode),
    stepStars: activities.map((item) => item.stars),
    tone: child?.tone,
    voice: child?.voice,
    notificationId: meta.notificationId,
  };
}
