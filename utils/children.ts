/**
 * Multi-child model (ADR-026). Pure helpers shared by the app, the tests and the website.
 *
 * The first child keeps the single-child data layout (`users/{uid}` fields, `users/{uid}/routines`,
 * `stats/main`, ...) so older builds and the website keep working. Every additional child lives
 * under `users/{uid}/children/{childId}/...`, which older builds never read.
 */

export const PRIMARY_CHILD_ID = 'primary';
export const MAX_CHILDREN = 4;

export type RoutineSegment = 'morning' | 'evening';

const EXTRA_CHILD_ID = /^c[a-z0-9]{8}$/;
const EXTRA_ROUTINE_ID = /^(c[a-z0-9]{8})_(morning|evening)$/;

export function isExtraChildId(value: unknown): value is string {
  return typeof value === 'string' && EXTRA_CHILD_ID.test(value);
}

export function isChildId(value: unknown): value is string {
  return value === PRIMARY_CHILD_ID || isExtraChildId(value);
}

/** Profiles saved before multi-child have no `childId`; they are the primary child. */
export function childIdOf(child: { childId?: string }): string {
  return child.childId ?? PRIMARY_CHILD_ID;
}

function randomChildId(random: () => number): string {
  let id = 'c';
  while (id.length < 9) id += Math.floor(random() * 36).toString(36);
  return id;
}

/** The primary slot when it is free (so legacy readers see a child again), else a new id. */
export function nextChildId(existingIds: readonly string[], random: () => number = Math.random): string {
  if (!existingIds.includes(PRIMARY_CHILD_ID)) return PRIMARY_CHILD_ID;
  let id = randomChildId(random);
  while (existingIds.includes(id)) id = randomChildId(random);
  return id;
}

/** App-wide unique routine id. The primary child keeps the legacy `morning` / `evening` ids. */
export function routineIdFor(childId: string, segment: RoutineSegment): string {
  return childId === PRIMARY_CHILD_ID ? segment : `${childId}_${segment}`;
}

/** Splits an app routine id into its child and the Firestore document id under that child. */
export function parseRoutineId(routineId: string): { childId: string; docId: string } {
  const match = EXTRA_ROUTINE_ID.exec(routineId);
  return match
    ? { childId: match[1], docId: match[2] }
    : { childId: PRIMARY_CHILD_ID, docId: routineId };
}

/** Firestore path segments of the document that owns a child's routines, stars and trophies. */
export function childRootPath(userId: string, childId: string): string[] {
  return childId === PRIMARY_CHILD_ID ? ['users', userId] : ['users', userId, 'children', childId];
}

/** Oldest first; the primary child wins ties so a migrated family keeps its order. */
export function sortChildren<T extends { childId?: string; createdAt?: number }>(children: readonly T[]): T[] {
  return [...children].sort((a, b) =>
    (a.createdAt ?? 0) - (b.createdAt ?? 0) ||
    Number(childIdOf(b) === PRIMARY_CHILD_ID) - Number(childIdOf(a) === PRIMARY_CHILD_ID) ||
    childIdOf(a).localeCompare(childIdOf(b)));
}

export function hasChildNamed(
  children: readonly { childId?: string; childName: string }[],
  name: string,
  exceptChildId?: string
): boolean {
  const wanted = name.trim().toLowerCase();
  return children.some((child) =>
    childIdOf(child) !== exceptChildId && child.childName.trim().toLowerCase() === wanted);
}

export type ChildSyncPlan<T> = {
  /** The family this device should hold after the sync. */
  children: T[];
  /** Children whose device copy must be written to the cloud. */
  upload: string[];
  /** Children that another device added. */
  added: string[];
  /** Children that another device removed. */
  removed: string[];
};

/**
 * Reconciles this device's children with the cloud copy of a linked account.
 * The cloud decides who is in the family; a device copy wins only while it is `unsynced`
 * (saved here but not yet backed up). An empty cloud never wipes a device.
 */
export function planChildSync<T extends { childId?: string; updatedAt: number; totalStarsEarned: number }>(
  local: readonly T[],
  cloud: readonly T[],
  unsynced: readonly string[]
): ChildSyncPlan<T> {
  if (cloud.length === 0) {
    return { children: [...local], upload: local.map(childIdOf), added: [], removed: [] };
  }
  const localById = new Map(local.map((child) => [childIdOf(child), child]));
  const cloudIds = new Set(cloud.map(childIdOf));
  const plan: ChildSyncPlan<T> = { children: [], upload: [], added: [], removed: [] };

  for (const remote of cloud) {
    const id = childIdOf(remote);
    const mine = localById.get(id);
    if (!mine) {
      plan.children.push(remote);
      plan.added.push(id);
    } else if (unsynced.includes(id) && mine.updatedAt >= remote.updatedAt) {
      plan.children.push(mine);
      plan.upload.push(id);
    } else {
      // Star totals are a device-side cache of the server count; never move them backwards.
      plan.children.push({ ...remote, totalStarsEarned: Math.max(remote.totalStarsEarned, mine.totalStarsEarned) });
    }
  }
  for (const mine of local) {
    const id = childIdOf(mine);
    if (cloudIds.has(id)) continue;
    if (unsynced.includes(id) && plan.children.length < MAX_CHILDREN) {
      plan.children.push(mine);
      plan.upload.push(id);
    } else {
      plan.removed.push(id);
    }
  }
  return plan;
}
