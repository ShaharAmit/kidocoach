import AsyncStorage from '@react-native-async-storage/async-storage';
import { reloadAppAsync } from 'expo';
import { getLocales } from 'expo-localization';
import { doc, getDocFromServer, setDoc } from 'firebase/firestore';
import { I18nManager } from 'react-native';
import { auth, db } from './firebase';
import { getPrefetchRoutines } from './assetCacheService';
import { scheduleRoutineNotification } from './notifications';
import {
  DEFAULT_LANGUAGE,
  getLanguage,
  isLanguage,
  isRtlLanguage,
  languageFromLocaleTag,
  setLanguage,
  type Language,
} from '../i18n';

/**
 * The family's language (ADR-028): app text, activity names, the coach's videos, greetings and
 * captions. The device copy decides; `users/{uid}.language` is a backup that is read only when
 * this device has no choice yet (a new device of a linked account).
 */

const STORAGE_KEY = 'app_language_v1';
// The phone's language at first launch. Kept apart from STORAGE_KEY, so a linked account's
// language (adoptCloudLanguage) can still replace it on a new device.
const FIRST_LAUNCH_KEY = 'app_language_first_launch_v1';
// Language a direction restart was already tried for (see alignDirectionAtLaunch).
const DIRECTION_RESTART_KEY = 'app_direction_restart_v1';
const CLOUD_READ_TIMEOUT_MS = 4000;
const REMINDER_RESCHEDULE_BUDGET_MS = 4000;

let loaded: Promise<Language> | null = null;
let hasDeviceChoice = false;

/**
 * Hebrew flips the whole layout. `I18nManager.isRTL` is fixed for this launch; `setDirection`
 * only stores the direction of the next one, so a change needs a restart to show.
 */
function directionMatches(language: Language): boolean {
  return I18nManager.isRTL === isRtlLanguage(language);
}

function setDirection(language: Language): void {
  const rtl = isRtlLanguage(language);
  I18nManager.allowRTL(rtl);
  I18nManager.forceRTL(rtl);
}

/**
 * A launch whose layout direction doesn't fit the language (e.g. English on a phone set to
 * Hebrew, or a choice restored from a device backup) restarts once, before anything is drawn.
 * The marker stops a restart loop on a platform that ignores the request.
 */
async function alignDirectionAtLaunch(language: Language): Promise<void> {
  setDirection(language);
  if (directionMatches(language)) {
    await AsyncStorage.removeItem(DIRECTION_RESTART_KEY).catch(() => undefined);
    return;
  }
  try {
    if ((await AsyncStorage.getItem(DIRECTION_RESTART_KEY)) === language) return;
    await AsyncStorage.setItem(DIRECTION_RESTART_KEY, language);
    await reloadAppAsync('Layout direction');
  } catch (err) {
    console.warn('[Language] Could not restart for the layout direction:', err);
  }
}

/** The phone's primary language mapped to an app language. */
function phoneLanguage(): Language {
  try {
    return languageFromLocaleTag(getLocales()[0]?.languageTag);
  } catch (err) {
    console.warn('[Language] Could not read the phone language:', err);
    return DEFAULT_LANGUAGE;
  }
}

/**
 * Restores the saved language before the first screen renders. Without one, the phone's language
 * at first launch is used and kept, so later phone changes don't switch the app; Settings (or a
 * linked account's language) replaces it. Safe to call repeatedly.
 */
export function loadLanguage(): Promise<Language> {
  if (!loaded) {
    loaded = (async () => {
      let stored: string | null = null;
      let firstLaunch: string | null = null;
      try {
        [stored, firstLaunch] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEY),
          AsyncStorage.getItem(FIRST_LAUNCH_KEY),
        ]);
      } catch (err) {
        console.warn('[Language] Failed to read the saved language:', err);
      }
      if (isLanguage(stored)) {
        hasDeviceChoice = true;
        setLanguage(stored);
      } else if (isLanguage(firstLaunch)) {
        setLanguage(firstLaunch);
      } else {
        const detected = phoneLanguage();
        setLanguage(detected);
        await AsyncStorage.setItem(FIRST_LAUNCH_KEY, detected).catch((err) =>
          console.warn('[Language] Failed to save the phone language:', err)
        );
      }
      await alignDirectionAtLaunch(getLanguage());
      return getLanguage();
    })();
  }
  return loaded;
}

async function backUpLanguage(language: Language): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  await setDoc(doc(db, 'users', user.uid), { language }, { mergeFields: ['language'] });
}

/** Reminders are scheduled with their text, so they are re-created in the new language. */
async function rescheduleReminders(): Promise<void> {
  const work = Promise.allSettled(
    getPrefetchRoutines().map((routine) => scheduleRoutineNotification({ ...routine, notificationId: undefined }))
  );
  await Promise.race([work, new Promise((resolve) => setTimeout(resolve, REMINDER_RESCHEDULE_BUDGET_MS))]);
}

/** Whether switching to `language` restarts the app (the layout direction changes). */
export function languageChangeRestartsApp(language: Language): boolean {
  return !directionMatches(language);
}

/**
 * Saves and applies the parent's choice. Text, activity names and media follow at once; when the
 * layout direction changes (to or from Hebrew) the app restarts to apply it.
 */
export async function changeLanguage(language: Language): Promise<void> {
  await loadLanguage();
  await AsyncStorage.setItem(STORAGE_KEY, language);
  hasDeviceChoice = true;
  setLanguage(language);
  backUpLanguage(language).catch((err) => console.warn('[Language] Cloud backup failed:', err));
  await rescheduleReminders();
  // Always stored: an earlier call in this launch may have stored the other direction.
  setDirection(language);
  if (!directionMatches(language)) await reloadAppAsync('Language changed');
}

/**
 * On a device that has no language choice yet, adopts the one saved with the family account
 * (text and media follow at once). Resolves within the timeout when offline. Returns true when
 * the layout direction changed too: the caller finishes its work, then calls
 * {@link restartForLanguage}.
 */
export async function adoptCloudLanguage(userId: string, timeoutMs = CLOUD_READ_TIMEOUT_MS): Promise<boolean> {
  await loadLanguage();
  if (hasDeviceChoice || auth.currentUser?.uid !== userId) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const snap = await Promise.race([
      getDocFromServer(doc(db, 'users', userId)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Language read timed out.')), timeoutMs);
      }),
    ]);
    const cloud = snap.exists() ? snap.get('language') : undefined;
    if (!isLanguage(cloud) || hasDeviceChoice || auth.currentUser?.uid !== userId) return false;
    await AsyncStorage.setItem(STORAGE_KEY, cloud);
    hasDeviceChoice = true;
    if (cloud === getLanguage()) return false;
    setLanguage(cloud);
    setDirection(cloud);
    return !directionMatches(cloud);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Restarts the app so a layout direction set by {@link adoptCloudLanguage} takes effect. */
export async function restartForLanguage(): Promise<void> {
  await reloadAppAsync('Language restored');
}
