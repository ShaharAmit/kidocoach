import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Animated, TouchableOpacity } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { ensureAuth } from '../services/firebase';
import { requestNotificationPermissions } from '../services/notifications';
import {
  downloadWelcomeAssets,
  ensureCatalogListener,
  scheduleBackgroundPrefetch,
  warmSegmentAssets,
} from '../services/assetCacheService';
import { hasActivityCatalog, refreshActivityCatalog } from '../services/activityCatalog';
import { getCurrentSegment } from '../utils/timeOfDay';
import { getPaidStatus, refreshPaidStatusFromRevenueCat } from '../services/subscription';
import { getChildProfile } from '../services/profile';
import { recoverSignedInFamily, syncSignedInFamily } from '../services/accountSession';
import { PRIMARY_CHILD_ID, childIdOf, parseRoutineId, routineIdFor } from '../utils/children';
import { getAccessRoute } from '../utils/accessRoute';
import { markBootComplete } from '../services/bootState';
import { initPurchases } from '../services/purchases';
import { Routine } from '../types';
import { getHomeBootstrapSnapshot, primeHomeBootstrap } from '../services/homeBootstrap';
import { colors, contentColumn, fs, ms, s, vs } from '../theme';
import { requestParentalGate } from '../components/ParentalGate';
import DayNightTransition from '../components/DayNightTransition';
import { useIsOnline } from '../hooks/useIsOnline';
import { useT } from '../hooks/useT';
import { t as translateNow } from '../i18n';

const PAID_STATUS_BOOT_BUDGET_MS = 5000;
// Children added or removed on another device; past this, boot uses the family already on this one.
const FAMILY_SYNC_BOOT_BUDGET_MS = 5000;

/** Resolves true when another device changed the family and this one caught up in time. */
function syncFamilyWithinBootBudget(): Promise<boolean> {
  let budgetTimer: ReturnType<typeof setTimeout> | undefined;
  const fallback = new Promise<boolean>((resolve) => {
    budgetTimer = setTimeout(() => resolve(false), FAMILY_SYNC_BOOT_BUDGET_MS);
  });
  const sync = syncSignedInFamily().catch((err) => {
    console.warn('[Loading] Family sync failed; using the family on this device:', err);
    return false;
  });
  return Promise.race([sync, fallback]).finally(() => clearTimeout(budgetTimer));
}

async function refreshPaidStatusWithinBootBudget(): Promise<boolean> {
  await initPurchases();
  let budgetTimer: ReturnType<typeof setTimeout> | undefined;
  const fallback = new Promise<boolean>((resolve) => {
    budgetTimer = setTimeout(() => {
      console.warn('[Loading] RevenueCat refresh exceeded boot budget; using cached paid status.');
      resolve(getPaidStatus());
    }, PAID_STATUS_BOOT_BUDGET_MS);
  });
  try {
    return await Promise.race([refreshPaidStatusFromRevenueCat(), fallback]);
  } finally {
    clearTimeout(budgetTimer);
  }
}

export default function LoadingScreen() {
  const t = useT();
  const params = useLocalSearchParams<{ mode?: string }>();
  const isPostQuestionnaire = params.mode === 'generating_experience';
  const isWarmStart = isPostQuestionnaire;

  const progressAnim = useRef(new Animated.Value(0)).current;
  const [progress, setProgress] = useState(isWarmStart ? 15 : 0);
  const [stage, setStage] = useState(() =>
    translateNow(isWarmStart ? 'loading.generatingExperience' : 'loading.starting')
  );
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const isOnline = useIsOnline();

  useEffect(() => {
    Animated.timing(progressAnim, {
      toValue: progress,
      duration: 250,
      useNativeDriver: false,
    }).start();
  }, [progress, progressAnim]);

  useEffect(() => {
    let isCancelled = false;

    async function run() {
      try {
        if (!isWarmStart) {
          setStage(translateNow('loading.signingIn'));
          setProgress(15);
          await requestNotificationPermissions();
        }

        const user = await ensureAuth();
        // Every launch checks the cloud catalog for new/updated activities (bounded, falls back
        // to the device copy offline). Started now so it overlaps the profile/paywall checks.
        const catalogRefresh = refreshActivityCatalog();
        let profile = await getChildProfile();
        if (!profile && !user.isAnonymous) {
          setStage(translateNow('loading.recoveringFamily'));
          await recoverSignedInFamily();
          profile = await getChildProfile();
        }

        const onboardingDone = profile !== null;
        // Linked accounts can be used on several devices; overlaps the checks below.
        const familySync = profile && !user.isAnonymous && !isWarmStart ? syncFamilyWithinBootBudget() : null;
        // Started early so Firestore reads overlap the subscription check.
        const bootstrap = onboardingDone
          ? primeHomeBootstrap(user.uid).catch((err) => {
              console.warn('[Loading] Home bootstrap preload failed:', err);
            })
          : null;

        // Purchase arrivals use the cached flag; cold starts refresh RevenueCat within a budget
        // (offline/slow store falls back to the cached flag; startPaidStatusSync keeps it fresh).
        const isPaid = isWarmStart ? await getPaidStatus() : await refreshPaidStatusWithinBootBudget();
        const route = getAccessRoute(isPaid, onboardingDone);

        // Activities exist only in the cloud catalog. With no device copy and no connection
        // there is nothing to show, so ask for a connection instead of routing into empty screens.
        await catalogRefresh;
        if (!hasActivityCatalog()) {
          if (!isCancelled) {
            setError(translateNow('loading.connectToLoad'));
          }
          return;
        }

        if (!isWarmStart && route === '/onboarding/welcome') {
          setStage(translateNow('loading.preparingCoach'));
          setProgress(35);
          await downloadWelcomeAssets().catch((err) => {
            console.warn('[Loading] Welcome asset download error:', err);
          });
        }

        if (onboardingDone && isPaid) {
          setStage(translateNow('loading.generatingExperience'));
          setProgress(50);

          await bootstrap;
          // A sync that changed the family already refreshed the routines snapshot.
          if (familySync && await familySync) profile = (await getChildProfile()) ?? profile;

          const snapshot = getHomeBootstrapSnapshot(user.uid);
          const allRoutines: Routine[] = snapshot?.routines ?? [];
          const activeChildId = profile ? childIdOf(profile) : PRIMARY_CHILD_ID;
          // Only the child on screen blocks the launch; the other children prefetch behind it.
          const routines = allRoutines.filter((routine) =>
            (routine.childId ?? parseRoutineId(routine.id).childId) === activeChildId);

          if (routines.length === 0 && profile) {
            const fallbackMorning: Routine = {
              id: routineIdFor(activeChildId, 'morning'),
              userId: profile.userId,
              ...(activeChildId === PRIMARY_CHILD_ID ? {} : { childId: activeChildId }),
              childName: profile.childName,
              childAge: profile.age,
              avatarId: profile.avatarId,
              scheduledTime: profile.scheduledTime,
              activityStack: profile.activityStack,
              stepTimes: profile.stepTimes,
              tone: profile.tone,
              voice: profile.voice,
            };
            routines.push(fallbackMorning);
          }

          if (routines.length > 0) {
            // Only the segment on screen blocks the app. Post-questionnaire (and Android, by the
            // service default) also wait for its merged videos, so the first play is instant.
            // Everything else downloads in the background while the family uses the app.
            await warmSegmentAssets(
              routines,
              getCurrentSegment(),
              (stageText, pct) => {
                if (isCancelled) return;
                setStage(stageText);
                setProgress(pct);
              },
              isWarmStart ? { awaitMergedVideos: true } : undefined
            );
            scheduleBackgroundPrefetch([
              ...routines,
              ...allRoutines.filter((routine) => !routines.includes(routine)),
            ]);
            ensureCatalogListener();
          }
        }

        setStage(translateNow('loading.ready'));
        setProgress(100);

        if (isCancelled) return;

        markBootComplete();
        router.replace(route);
      } catch (err) {
        console.warn('[Loading] Failed to initialize app:', err);
        if (!isCancelled) {
          setError(translateNow('loading.loadFailed'));
        }
      }
    }

    run();

    return () => {
      isCancelled = true;
    };
  }, [isWarmStart, attempt]);

  const width = progressAnim.interpolate({
    inputRange: [0, 100],
    outputRange: ['0%', '100%'],
  });

  return (
    <DayNightTransition>
      <View style={styles.sceneContent}>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('loading.title')}</Text>
          <Text style={styles.cardStage}>{stage}</Text>

          <View style={styles.barTrack}>
            <Animated.View style={[styles.barFill, { width }]} />
          </View>

          <Text style={styles.percent}>{Math.round(progress)}%</Text>
          {error ? (
            <>
              <Text style={styles.cardStage}>{error}</Text>
              <TouchableOpacity onPress={() => { setError(''); setAttempt((value) => value + 1); }}>
                <Text style={styles.percent}>{t('common.tryAgain')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={!isOnline}
                accessibilityState={{ disabled: !isOnline }}
                style={{ opacity: isOnline ? 1 : 0.45 }}
                onPress={() => { void requestParentalGate().then((passed) => { if (passed) router.replace('/profile'); }); }}
              >
                <Text style={styles.percent}>{t('loading.parentSignIn')}</Text>
              </TouchableOpacity>
            </>
          ) : null}
        </View>
      </View>
    </DayNightTransition>
  );
}

const styles = StyleSheet.create({
  barTrack: {
    width: '100%',
    height: vs(12),
    borderRadius: ms(8),
    backgroundColor: '#DFE5EC',
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    backgroundColor: colors.primary,
  },
  percent: {
    marginTop: vs(12),
    fontSize: fs(14),
    color: '#667085',
    fontWeight: '700',
  },
  sceneContent: {
    flex: 1,
    justifyContent: 'flex-end',
    paddingHorizontal: s(24),
    paddingBottom: vs(80),
  },
  card: {
    ...contentColumn,
    width: '100%',
    alignItems: 'center',
    paddingVertical: vs(24),
    paddingHorizontal: s(22),
    borderRadius: ms(24),
    backgroundColor: colors.surfaceTranslucent,
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: vs(6) },
    shadowOpacity: 0.16,
    shadowRadius: ms(14),
    elevation: 8,
  },
  cardTitle: {
    fontSize: fs(24),
    fontWeight: '800',
    color: colors.textInk,
    textAlign: 'center',
    marginBottom: vs(10),
  },
  cardStage: {
    fontSize: fs(15),
    color: colors.textSlate,
    textAlign: 'center',
    marginBottom: vs(20),
  },
});
