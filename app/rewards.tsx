import React, { useEffect, useMemo, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Stack, usePathname } from 'expo-router';
import StarBank from '../components/StarBank';
import DailyProgressCard from '../components/DailyProgressCard';
import PageBackground from '../components/PageBackground';
import { getNativeHeaderOptions } from '../components/ScreenHeader';
import { useFamily } from '../hooks/useFamily';
import { parseRoutineId } from '../utils/children';
import { ensureAuth } from '../services/firebase';
import { useUserRoutines } from '../hooks/useRoutine';
import { getDisplayedTotalStars } from '../services/stars';
import { DailyProgress, Routine } from '../types';
import { colors, contentColumn, fs, ms, vs } from '../theme';
import { completionStorageKey } from '../utils/dailyCompletion';
import { getTodayISO } from '../utils/date';
import { isMorningTime } from '../utils/timeOfDay';
import { useT } from '../hooks/useT';

async function computeDailyProgress(routines: Routine[]): Promise<DailyProgress> {
  const today = getTodayISO();
  let morningTotal = 0;
  let eveningTotal = 0;
  let morningCompleted = 0;
  let eveningCompleted = 0;

  for (const routine of routines) {
    const raw = await AsyncStorage.getItem(completionStorageKey(routine.id));
    let parsed: { date?: string; morning?: string[]; evening?: string[] } | null = null;
    try {
      parsed = raw ? JSON.parse(raw) : null;
    } catch {
      parsed = null;
    }
    const morningSet = new Set<string>(parsed?.date === today ? parsed?.morning ?? [] : []);
    const eveningSet = new Set<string>(parsed?.date === today ? parsed?.evening ?? [] : []);

    routine.activityStack.forEach((_, index) => {
      const stepId = routine.stepIds?.[index] ?? `step_${index}`;
      const stepTime = routine.stepTimes?.[index] ?? routine.scheduledTime;
      if (isMorningTime(stepTime)) {
        morningTotal += 1;
        if (morningSet.has(stepId)) morningCompleted += 1;
      } else {
        eveningTotal += 1;
        if (eveningSet.has(stepId)) eveningCompleted += 1;
      }
    });
  }

  return { morningCompleted, morningTotal, eveningCompleted, eveningTotal };
}

export default function RewardsScreen() {
  const t = useT();
  const pathname = usePathname();
  // Rewards always show the child being viewed on Home.
  const { activeChild, activeChildId, loading } = useFamily();
  const [userId, setUserId] = useState<string>('');
  const [totalStars, setTotalStars] = useState(0);
  const [dailyProgress, setDailyProgress] = useState<DailyProgress>({
    morningCompleted: 0,
    morningTotal: 0,
    eveningCompleted: 0,
    eveningTotal: 0,
  });

  useEffect(() => {
    let mounted = true;
    ensureAuth()
      .then((user) => {
        if (mounted) setUserId(user.uid);
      })
      .catch((err) => console.warn('[Rewards] init failed:', err));
    return () => {
      mounted = false;
    };
  }, []);

  const routinesResult = useUserRoutines(userId);
  const routines = useMemo(
    () => (routinesResult?.routines ?? []).filter((routine) =>
      (routine.childId ?? parseRoutineId(routine.id).childId) === activeChildId),
    [routinesResult?.routines, activeChildId]
  );

  const cachedStars = activeChild?.totalStarsEarned ?? 0;
  useEffect(() => {
    if (pathname !== '/rewards' || !userId || !activeChildId) return;
    let mounted = true;
    setTotalStars(cachedStars);

    async function refreshRewardsData(childId: string) {
      const [starsResult, progressResult] = await Promise.allSettled([
        getDisplayedTotalStars(userId, cachedStars, childId),
        computeDailyProgress(routines),
      ]);
      if (!mounted) return;
      if (starsResult.status === 'fulfilled') setTotalStars(starsResult.value);
      setDailyProgress(progressResult.status === 'fulfilled'
        ? progressResult.value
        : { morningCompleted: 0, morningTotal: 0, eveningCompleted: 0, eveningTotal: 0 });
    }

    refreshRewardsData(activeChildId).catch((err) => console.warn('[Rewards] refresh failed:', err));
    return () => {
      mounted = false;
    };
  }, [pathname, userId, routines, activeChildId, cachedStars]);

  const profile = activeChild;

  if (loading || !profile) {
    return (
      <PageBackground variant="clouds">
        <Stack.Screen options={getNativeHeaderOptions(t('common.tabRewards'))} />
        <View style={styles.loadingContainer}>
          <Text style={styles.loadingText}>{t('rewards.loading')}</Text>
        </View>
      </PageBackground>
    );
  }

  return (
    <PageBackground variant="clouds">
      <Stack.Screen options={getNativeHeaderOptions(t('rewards.titleFor', { name: profile.childName }))} />
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <StarBank totalStars={totalStars} />

        {/* Today's Journey Section */}
        <View style={styles.sectionContainer}>
          <Text style={styles.sectionTitle}>{t('rewards.todaysJourney')}</Text>
          {routines.length > 0 ? (
            <>
              <DailyProgressCard segment="morning" progress={dailyProgress} />
              <DailyProgressCard segment="evening" progress={dailyProgress} />
            </>
          ) : (
            <View style={styles.emptyState}>
              <Text style={styles.emptyStateText}>{t('rewards.noRoutine')}</Text>
              <Text style={styles.emptyStateSubtext}>{t('rewards.noRoutineHint')}</Text>
            </View>
          )}
        </View>

        {/* Info Box */}
        <View style={styles.infoBox}>
          <Text style={styles.infoLabel}>{t('rewards.howToEarnTitle')}</Text>
          <Text style={styles.infoText}>{t('rewards.howToEarnBody')}</Text>
        </View>
      </ScrollView>
    </PageBackground>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  content: {
    ...contentColumn,
    padding: ms(16),
    paddingBottom: vs(130),
  },
  sectionContainer: {
    marginTop: vs(20),
    marginBottom: vs(20),
  },
  sectionTitle: {
    fontSize: fs(18),
    fontWeight: '700',
    color: colors.textDark,
    marginBottom: vs(12),
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    fontSize: fs(16),
    color: colors.textMuted,
  },
  emptyState: {
    backgroundColor: colors.white,
    borderRadius: ms(12),
    padding: ms(20),
    alignItems: 'center',
  },
  emptyStateText: {
    fontSize: fs(16),
    fontWeight: '600',
    color: colors.textDark,
    marginBottom: vs(8),
  },
  emptyStateSubtext: {
    fontSize: fs(14),
    color: colors.textMuted,
    textAlign: 'center',
  },
  infoBox: {
    backgroundColor: '#E6F2FF',
    borderRadius: ms(12),
    padding: ms(14),
    borderLeftWidth: 4,
    borderLeftColor: colors.primary,
    marginTop: vs(20),
  },
  infoLabel: {
    fontSize: fs(14),
    fontWeight: '700',
    color: colors.textDark,
    marginBottom: vs(6),
  },
  infoText: {
    fontSize: fs(13),
    color: colors.textSlate,
    lineHeight: fs(19),
  },
});
