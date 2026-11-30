import { collection, doc } from 'firebase/firestore';
import { db } from './firebase';
import { childRootPath } from '../utils/children';

/** A collection owned by one child, e.g. `childCollection(uid, childId, 'routines')` (ADR-026). */
export function childCollection(userId: string, childId: string, ...segments: string[]) {
  return collection(db, [...childRootPath(userId, childId), ...segments].join('/'));
}

/** A document owned by one child, e.g. `childDoc(uid, childId, 'stats', 'main')`. */
export function childDoc(userId: string, childId: string, ...segments: string[]) {
  return doc(db, [...childRootPath(userId, childId), ...segments].join('/'));
}
