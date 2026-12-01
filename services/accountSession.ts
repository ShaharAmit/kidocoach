import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { httpsCallable } from 'firebase/functions';
import { clearHomeBootstrap, primeHomeBootstrap } from './homeBootstrap';
import {
  clearChildProfile, getChildren, recoverFamily, removeChildProfile, saveUserProfileDoc, syncChildrenWithCloud,
} from './profile';
import { completionStorageKey } from '../utils/dailyCompletion';
import { auth, functions } from './firebase';
import { scheduleRoutineNotification } from './notifications';
import { adoptCloudLanguage, restartForLanguage } from './language';
import { clearLocalParentalLock } from './parentalLock';
import { clearPendingStars, dropPendingStarsForChild } from './stars';
import { Routine } from '../types';
import { parseRoutineId, routineIdFor } from '../utils/children';
import { t } from '../i18n';

export async function backUpCurrentFamily(): Promise<void> {
  for (const child of await getChildren()) await saveUserProfileDoc(child);
}

export async function clearLocalFamilySession(): Promise<void> {
  clearHomeBootstrap();
  await clearChildProfile();
  await clearLocalParentalLock();
  const notifications = await Notifications.getAllScheduledNotificationsAsync();
  for (const notification of notifications) {
    if (typeof notification.content.data?.routineId === 'string') {
      await Notifications.cancelScheduledNotificationAsync(notification.identifier);
    }
  }
  // Completion keys predate account linking and use shared morning/evening IDs.
  const keys = await AsyncStorage.getAllKeys();
  const completionKeys = keys.filter((key) => key.startsWith(completionStorageKey('')));
  if (completionKeys.length) await AsyncStorage.removeMany(completionKeys);
}

/** Notification IDs from Firestore belong to the original device, so reminders are rebuilt here. */
async function scheduleReminders(routines: Routine[]): Promise<void> {
  for (const routine of routines) {
    await scheduleRoutineNotification({ ...routine, notificationId: undefined });
  }
}

/** Removes what this device keeps for one child besides the profile: reminders, today's ticks, queued stars. */
async function clearLocalChildData(userId: string, childId: string): Promise<void> {
  const notifications = await Notifications.getAllScheduledNotificationsAsync();
  for (const notification of notifications) {
    const routineId = notification.content.data?.routineId;
    if (typeof routineId === 'string' && parseRoutineId(routineId).childId === childId) {
      await Notifications.cancelScheduledNotificationAsync(notification.identifier);
    }
  }
  await AsyncStorage.removeMany((['morning', 'evening'] as const)
    .map((segment) => completionStorageKey(routineIdFor(childId, segment))));
  await dropPendingStarsForChild(userId, childId);
}

export async function recoverSignedInFamily(): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || user.isAnonymous) throw new Error(t('services.recoverSignIn'));
  const localChildren = await getChildren();
  if (auth.currentUser?.uid !== user.uid) throw new Error(t('services.familyChangedRecovery'));
  // Keep same-account offline state, but isolate an explicitly switched family before any network work.
  if (!localChildren.length) await clearLocalFamilySession();
  const recovered = await recoverFamily(user.uid);
  if (!recovered.length) return false;
  // A new device of this account starts in the family's language (reminder text included).
  const needsRestart = await adoptCloudLanguage(user.uid);
  const snapshot = await primeHomeBootstrap(user.uid);
  await scheduleReminders(snapshot.routines);
  if (needsRestart) await restartForLanguage();
  return true;
}

/**
 * Brings children added or removed on another device of the same linked account onto this one.
 * Best effort: guests have a single device, and offline launches keep what they have.
 * Returns true when the family on this device changed.
 */
export async function syncSignedInFamily(): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || user.isAnonymous) return false;
  const { added, removed } = await syncChildrenWithCloud(user.uid);
  if (auth.currentUser?.uid !== user.uid || (!added.length && !removed.length)) return false;
  for (const childId of removed) await clearLocalChildData(user.uid, childId);
  const snapshot = await primeHomeBootstrap(user.uid);
  await scheduleReminders(snapshot.routines.filter((routine) =>
    added.includes(parseRoutineId(routine.id).childId)));
  return true;
}

/**
 * Permanently removes one child: its routines, stars and trophies on the server (`removeChild`
 * callable, which refuses to remove the last child), then everything this device keeps for it.
 */
export async function removeChild(childId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error(t('services.removeChildSignIn'));
  await httpsCallable<{ childId: string }, { removed: true }>(functions, 'removeChild')({ childId });
  if (auth.currentUser?.uid !== user.uid) return;
  await clearLocalChildData(user.uid, childId);
  await removeChildProfile(user.uid, childId);
  await primeHomeBootstrap(user.uid).catch((err) => {
    console.warn('[AccountSession] Could not refresh routines after removing a child:', err);
  });
}

/**
 * "Reset questionnaire": deletes every child with its routines, stars and trophies on the server
 * (`resetFamily` callable; stars are not client-writable), then this device's copy. The account,
 * its sign-in and its subscription are untouched.
 */
export async function resetFamily(): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error(t('services.resetSignIn'));
  await httpsCallable<Record<string, never>, { reset: true }>(functions, 'resetFamily')({});
  if (auth.currentUser?.uid !== user.uid) return;
  await clearLocalFamilySession();
  await clearPendingStars(user.uid);
}
