import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import PageBackground from '../../components/PageBackground';
import { getActivityDefinition, getSelectableActivityDefinitions } from '../../constants/activities';
import { composeRoutine } from '../../utils/routineComposer';
import { refreshActivityCatalog } from '../../services/activityCatalog';
import { InPageHeader } from '../../components/ScreenHeader';
import {
  ChildProfile,
  QuestionnaireAnswers,
  Routine,
} from '../../types';
import { ensureAuth } from '../../services/firebase';
import { saveRoutine, saveRoutineIfMissing } from '../../hooks/useRoutine';
import { scheduleRoutineNotification } from '../../services/notifications';
import { saveChildProfile, getChildProfile, getChildren, saveUserProfileDoc } from '../../services/profile';
import {
  MAX_CHILDREN, PRIMARY_CHILD_ID, childIdOf, hasChildNamed, nextChildId, routineIdFor,
} from '../../utils/children';
import { getPaidStatus } from '../../services/subscription';
import { calculateAgeFromISO, formatBirthDate, getTodayISO, isoDateYearsAgo } from '../../utils/date';
import { colors, contentColumn, fs, ms, s, vs } from '../../theme';
import { retryLocalImage, useLocalImage } from '../../utils/localImages';
import { GRASS_IMAGE as GRASS } from '../../constants/images';
import { isValidChildName, MAX_CHILD_NAME_LENGTH } from '../../utils/nameToken';
import { isMorningTime } from '../../utils/timeOfDay';
import { scheduleFromStart, scheduleToEnd } from '../../utils/routineSchedule';
import {
  BEDTIME_OPTIONS, HELP_OPTIONS, MASTERED_OPTIONS, MORNING_STUCK_OPTIONS, MOTIVATION_OPTIONS,
  SPEED_OPTIONS, WAKE_TIME_OPTIONS, toggleMulti, toneFromMotivation,
} from '../../utils/questionnaire';
import { useLanguage, useT } from '../../hooks/useT';
import { getDateLocale, getLanguage, type TranslationKey } from '../../i18n';
import { IS_RTL } from '../../utils/rtl';


const DEFAULT_AVATAR_ID = 'becky';
const DEFAULT_VOICE = 'woman' as const;
const DEFAULT_WAKE_TIME = '07:00';
const DEFAULT_BEDTIME = '20:00';

const MIN_AGE = 2;
const MAX_AGE = 12;
const FORWARD_ARROW = IS_RTL ? '←' : '→';
const NAME_SLOT = '\u0000';

type Option<T extends string> = { key: T; label: string };

/** "7:00 AM" in English; Spanish and Hebrew read times on the 24-hour clock ("07:00"). */
function formatTime12h(time: string): string {
  if (getLanguage() !== 'en') return time;
  const [hour, minute] = time.split(':').map(Number);
  const period = hour >= 12 ? 'PM' : 'AM';
  const displayHour = hour % 12 === 0 ? 12 : hour % 12;
  return `${displayHour}:${String(minute).padStart(2, '0')} ${period}`;
}

/** Preset chips plus the saved time when it isn't one of them (edited later in Add Routine). */
function withCurrentTime(options: string[], current: string): string[] {
  return options.includes(current) ? options : [...options, current].sort();
}

// Step 0 = name + age, steps 1..5 = questions (1 and 3 are multi-select),
// step 6 = morning/evening start times. Final = trust screen.
const QUESTION_STEP_COUNT = 7;

export default function QuestionnaireScreen() {
  const t = useT();
  // `?child=new` adds another child (from Settings); otherwise this sets up or edits the child being viewed.
  const addingChild = useLocalSearchParams<{ child?: string }>().child === 'new';
  // Id given to the child being added, kept so a retry after a failed save updates it instead of adding a twin.
  const newChildIdRef = useRef<string | null>(null);
  const grassSource = useLocalImage(GRASS);
  const [stepIndex, setStepIndex] = useState(0);
  const [showFinal, setShowFinal] = useState(false);
  const [saving, setSaving] = useState(false);

  const [childName, setChildName] = useState('');
  const [birthDate, setBirthDate] = useState(() => isoDateYearsAgo(6));

  const age = useMemo(() => calculateAgeFromISO(birthDate), [birthDate]);

  const [answers, setAnswers] = useState<QuestionnaireAnswers>({});
  const [wakeTime, setWakeTime] = useState(DEFAULT_WAKE_TIME);
  const [bedtime, setBedtime] = useState(DEFAULT_BEDTIME);

  useEffect(() => {
    let mounted = true;
    if (addingChild) {
      getChildren()
        .then((children) => {
          if (!mounted || children.length < MAX_CHILDREN) return;
          Alert.alert(t('onboarding.familyFullTitle'), t('onboarding.familyFullBody', { max: MAX_CHILDREN }), [
            { text: t('common.ok'), onPress: () => router.replace('/settings') },
          ]);
        })
        .catch((err) => console.warn('[Questionnaire] failed to load the family:', err));
      return () => {
        mounted = false;
      };
    }
    getChildProfile()
      .then((profile) => {
        if (!profile || !mounted) return;
        setChildName(profile.childName);
        setBirthDate(profile.birthDate ?? isoDateYearsAgo(profile.age));
        if (profile.answers) setAnswers(profile.answers);
        if (isMorningTime(profile.scheduledTime)) setWakeTime(profile.scheduledTime);
        if (profile.bedtime && !isMorningTime(profile.bedtime)) setBedtime(profile.bedtime);
      })
      .catch((err) => console.warn('[Questionnaire] failed to load profile defaults:', err));
    return () => {
      mounted = false;
    };
  }, [addingChild, t]);

  const displayName = childName.trim() || t('onboarding.yourChildInline');

  const goBack = useCallback(() => {
    if (showFinal) {
      setShowFinal(false);
      return;
    }
    if (stepIndex > 0) {
      setStepIndex((prev) => prev - 1);
      return;
    }
    // "Add a child" is opened from Settings, which lives in a different navigator.
    if (addingChild) router.replace('/settings');
    else router.back();
  }, [showFinal, stepIndex, addingChild]);

  const canContinue = useMemo(() => {
    switch (stepIndex) {
      case 0:
        return isValidChildName(childName) && age >= MIN_AGE && age <= MAX_AGE;
      case 1:
        return !!answers.stuckPoints?.length;
      case 2:
        return !!answers.motivationStyle;
      case 3:
        return !!answers.masteredTasks?.length;
      case 4:
        return !!answers.helpLevel;
      case 5:
        return !!answers.morningSpeed;
      case 6:
        return isMorningTime(wakeTime) && !isMorningTime(bedtime);
      default:
        return false;
    }
  }, [stepIndex, childName, age, answers, wakeTime, bedtime]);

  const handleContinue = useCallback(async () => {
    if (!canContinue) return;
    if (stepIndex === 0) {
      // Two children with one name can't be told apart in the child switcher or in reminders.
      const [children, current] = await Promise.all([getChildren(), getChildProfile()]);
      if (hasChildNamed(children, childName, addingChild ? newChildIdRef.current ?? undefined : current ? childIdOf(current) : undefined)) {
        Alert.alert(t('onboarding.nameUsedTitle'), t('onboarding.nameUsedBody', { name: childName.trim() }));
        return;
      }
    }
    if (stepIndex < QUESTION_STEP_COUNT - 1) {
      setStepIndex((prev) => prev + 1);
    } else {
      setShowFinal(true);
    }
  }, [canContinue, stepIndex, childName, addingChild, t]);

  const saveQuestionnaire = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    try {
      const user = await ensureAuth();
      const userId = user.uid;
      const family = await getChildren();
      const existing = addingChild
        ? (newChildIdRef.current ? await getChildProfile(newChildIdRef.current) : null)
        : await getChildProfile();
      if (!existing && family.length >= MAX_CHILDREN) {
        Alert.alert(t('onboarding.familyFullTitle'), t('onboarding.familyFullBody', { max: MAX_CHILDREN }));
        setSaving(false);
        return;
      }
      const childId = existing ? childIdOf(existing) : nextChildId(family.map(childIdOf));
      if (addingChild) newChildIdRef.current = childId;
      const childRef = childId === PRIMARY_CHILD_ID ? {} : { childId };
      const tone = toneFromMotivation(answers.motivationStyle);
      // Composition rules (tags/levels) come only from the cloud catalog, so make sure it's loaded.
      await refreshActivityCatalog();
      // Only selectable activities (complete media) are used.
      const selectable = getSelectableActivityDefinitions();
      const morningActivityStack = composeRoutine(selectable, 'morning', age, answers).map((key) => [key]);
      const eveningActivityStack = composeRoutine(selectable, 'evening', age, answers).map((key) => [key]);
      if (!morningActivityStack.length || !eveningActivityStack.length) {
        Alert.alert(
          t('common.noConnection'),
          t('onboarding.catalogUnavailableBody')
        );
        setSaving(false);
        return;
      }
      // Ordinary tasks share a 30-min window; long ones (e.g. dinner) use their catalog slot.
      const slotMinutes = (key: string) => getActivityDefinition(key).scheduleMinutes;
      const morningStepTimes = scheduleFromStart(wakeTime, morningActivityStack.map(([key]) => key), slotMinutes);
      const eveningStepTimes = scheduleToEnd(bedtime, eveningActivityStack.map(([key]) => key), slotMinutes);

      const profile: ChildProfile = {
        userId,
        ...childRef,
        ...(existing?.createdAt ? { createdAt: existing.createdAt } : {}),
        childName: childName.trim(),
        age,
        birthDate,
        avatarId: DEFAULT_AVATAR_ID,
        voice: DEFAULT_VOICE,
        tone,
        scheduledTime: wakeTime,
        bedtime,
        activityStack: morningActivityStack,
        stepTimes: morningStepTimes,
        answers,
        totalStarsEarned: existing?.totalStarsEarned ?? 0,
        updatedAt: Date.now(),
        ...(existing?.showCaptions === undefined ? {} : { showCaptions: existing.showCaptions }),
      };

      const morningRoutine: Routine = {
        id: routineIdFor(childId, 'morning'),
        userId,
        ...childRef,
        childName: profile.childName,
        childAge: age,
        avatarId: DEFAULT_AVATAR_ID,
        scheduledTime: morningStepTimes[0],
        activityStack: morningActivityStack,
        stepTimes: morningStepTimes,
        tone,
        voice: DEFAULT_VOICE,
      };
      const eveningRoutine: Routine = {
        id: routineIdFor(childId, 'evening'),
        userId,
        ...childRef,
        childName: profile.childName,
        childAge: age,
        avatarId: DEFAULT_AVATAR_ID,
        scheduledTime: eveningStepTimes[0],
        activityStack: eveningActivityStack,
        stepTimes: eveningStepTimes,
        tone,
        voice: DEFAULT_VOICE,
      };

      // The new or edited child becomes the one on screen.
      await saveChildProfile(profile, { activate: true });
      await saveUserProfileDoc(profile);

      const morningCreated = await saveRoutineIfMissing(morningRoutine);
      const eveningCreated = await saveRoutineIfMissing(eveningRoutine);
      for (const [created, routine] of [
        [morningCreated, morningRoutine],
        [eveningCreated, eveningRoutine],
      ] as const) {
        if (!created) continue;
        const notificationId = await scheduleRoutineNotification(routine);
        const routineWithNotif: Routine = { ...routine, notificationId };
        await saveRoutine(routineWithNotif);
      }
      // The paywall's purchase/restore buttons sit behind the parental gate (math until the parent
      // picks their own lock method the first time they open Settings or Profile).
      const isPaid = await getPaidStatus();
      router.replace(isPaid
        ? { pathname: '/loading', params: { mode: 'generating_experience' } }
        : '/paywall');
    } catch (err) {
      console.warn('[Questionnaire] failed to save:', err);
      Alert.alert(t('onboarding.saveFailedTitle'), t('onboarding.saveFailedBody'));
      setSaving(false);
    }
  }, [age, birthDate, answers, childName, saving, wakeTime, bedtime, addingChild, t]);

  return (
    <PageBackground variant="clouds">
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Header */}
        <View style={styles.headerPad}>
          <InPageHeader title={addingChild ? t('onboarding.addChildTitle') : t('onboarding.setupTitle')} onBack={goBack} />
        </View>

          {!showFinal && (
            <View style={styles.progressWrap}>
              <View style={styles.dotsRow}>
                {Array.from({ length: QUESTION_STEP_COUNT }).map((_, index) => {
                  const active = index === stepIndex;
                  const done = index < stepIndex;
                  return (
                    <React.Fragment key={index}>
                      {index > 0 && <View style={styles.dotConnector} />}
                      <View
                        style={[styles.dot, active && styles.dotActive, done && styles.dotDone]}
                      />
                    </React.Fragment>
                  );
                })}
              </View>
              <Text style={styles.progressLabel}>
                {t('onboarding.stepProgress', { current: stepIndex + 1, total: QUESTION_STEP_COUNT })}
              </Text>
            </View>
          )}

          {/* Body */}
          {showFinal ? (
            <FinalCard name={displayName} saving={saving} onStart={saveQuestionnaire} />
          ) : (
            <View style={styles.cardWrap}>
              <View style={styles.card}>
                <ScrollView
                  style={styles.cardBody}
                  contentContainerStyle={styles.cardScroll}
                  keyboardShouldPersistTaps="handled"
                  showsVerticalScrollIndicator={false}
                >
                  {stepIndex === 0 && (
                    <NameAgeStep
                      childName={childName}
                      onChangeName={setChildName}
                      birthDate={birthDate}
                      age={age}
                      onChangeBirthDate={setBirthDate}
                    />
                  )}

                  {stepIndex === 1 && (
                    <SelectStep
                      title={t('onboarding.stuckTitle')}
                      hint={t('onboarding.pickAllHint')}
                      options={MORNING_STUCK_OPTIONS}
                      selected={answers.stuckPoints ?? []}
                      multi
                      onSelect={(key) =>
                        setAnswers((a) => ({
                          ...a,
                          stuckPoints: toggleMulti(a.stuckPoints, key, 'everything_negotiation'),
                        }))
                      }
                    />
                  )}

                  {stepIndex === 2 && (
                    <SelectStep
                      title={t('onboarding.motivationTitle', { name: displayName })}
                      options={MOTIVATION_OPTIONS}
                      selected={answers.motivationStyle ? [answers.motivationStyle] : []}
                      onSelect={(key) => setAnswers((a) => ({ ...a, motivationStyle: key }))}
                    />
                  )}

                  {stepIndex === 3 && (
                    <SelectStep
                      title={t('onboarding.masteredTitle', { name: displayName })}
                      hint={t('onboarding.pickAllHint')}
                      options={MASTERED_OPTIONS}
                      selected={answers.masteredTasks ?? []}
                      multi
                      onSelect={(key) =>
                        setAnswers((a) => ({
                          ...a,
                          masteredTasks: toggleMulti(a.masteredTasks, key, 'none_yet'),
                        }))
                      }
                    />
                  )}

                  {stepIndex === 4 && (
                    <SelectStep
                      title={t('onboarding.helpTitle', { name: displayName })}
                      options={HELP_OPTIONS}
                      selected={answers.helpLevel ? [answers.helpLevel] : []}
                      onSelect={(key) => setAnswers((a) => ({ ...a, helpLevel: key }))}
                    />
                  )}

                  {stepIndex === 5 && (
                    <SelectStep
                      title={t('onboarding.speedTitle', { name: displayName })}
                      options={SPEED_OPTIONS}
                      selected={answers.morningSpeed ? [answers.morningSpeed] : []}
                      onSelect={(key) => setAnswers((a) => ({ ...a, morningSpeed: key }))}
                    />
                  )}

                  {stepIndex === 6 && (
                    <ScheduleStep
                      name={displayName}
                      wakeTime={wakeTime}
                      onChangeWake={setWakeTime}
                      bedtime={bedtime}
                      onChangeBedtime={setBedtime}
                    />
                  )}
                </ScrollView>
                <View style={styles.grassScene} pointerEvents="none">
                  <Image
            source={grassSource}
            style={styles.grass}
            resizeMode="stretch"
            onError={() => retryLocalImage(GRASS)}
          />
                </View>
              </View>

              <TouchableOpacity
                style={[styles.continueButton, !canContinue && styles.continueButtonDisabled]}
                onPress={() => { void handleContinue(); }}
                disabled={!canContinue}
                activeOpacity={0.85}
              >
                <Text style={styles.continueText}>{t('common.continue')}</Text>
                <Text style={styles.continueArrow}>{FORWARD_ARROW}</Text>
              </TouchableOpacity>
            </View>
          )}
        </KeyboardAvoidingView>
    </PageBackground>
  );
}

function NameAgeStep({
  childName,
  onChangeName,
  birthDate,
  age,
  onChangeBirthDate,
}: {
  childName: string;
  onChangeName: (value: string) => void;
  birthDate: string;
  age: number;
  onChangeBirthDate: (value: string) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const pickerLocale = language === 'he' ? 'he-IL' : language === 'es' ? 'es' : undefined;
  const [showPicker, setShowPicker] = useState(false);
  const [draftDate, setDraftDate] = useState(() => new Date(`${birthDate}T00:00:00`));

  const minDate = useMemo(() => new Date(`${isoDateYearsAgo(MAX_AGE + 1)}T00:00:00`), []);
  const maxDate = useMemo(() => new Date(`${isoDateYearsAgo(MIN_AGE)}T00:00:00`), []);

  const openPicker = useCallback(() => {
    setDraftDate(new Date(`${birthDate}T00:00:00`));
    setShowPicker(true);
  }, [birthDate]);

  const handleChange = useCallback(
    (event: DateTimePickerEvent, selectedDate?: Date) => {
      if (Platform.OS === 'android') {
        setShowPicker(false);
        if (event.type === 'set' && selectedDate) {
          onChangeBirthDate(getTodayISO(selectedDate));
        }
        return;
      }
      if (selectedDate) setDraftDate(selectedDate);
    },
    [onChangeBirthDate]
  );

  const confirmIOSDate = useCallback(() => {
    onChangeBirthDate(getTodayISO(draftDate));
    setShowPicker(false);
  }, [draftDate, onChangeBirthDate]);

  return (
    <View>
      <Text style={styles.cardTitle}>
        <Text style={styles.heartIcon}>💙 </Text>
        {t('onboarding.introTitle')}
      </Text>

      <Text style={styles.fieldLabel}>{t('onboarding.nameLabel')}</Text>
      <View style={styles.inputRow}>
        <Text style={styles.inputIcon}>👤</Text>
        <TextInput
          value={childName}
          onChangeText={onChangeName}
          style={styles.input}
          placeholder={t('onboarding.namePlaceholder')}
          placeholderTextColor="#9CB8B8"
          autoCapitalize="words"
          returnKeyType="done"
          maxLength={MAX_CHILD_NAME_LENGTH}
        />
      </View>

      <Text style={[styles.fieldLabel, { marginTop: vs(22) }]}>{t('onboarding.ageLabel')}</Text>
      <TouchableOpacity style={styles.inputRow} onPress={openPicker} activeOpacity={0.8}>
        <Text style={styles.inputIcon}>📅</Text>
        <Text style={styles.input} numberOfLines={1}>
          {formatBirthDate(birthDate, getDateLocale())}
        </Text>
        <View style={styles.ageBadge}>
          <Text style={styles.ageBadgeText}>{t('onboarding.ageYears', { count: age })}</Text>
        </View>
      </TouchableOpacity>

      {showPicker && Platform.OS === 'android' && (
        <DateTimePicker
          value={draftDate}
          mode="date"
          display="default"
          locale={pickerLocale}
          maximumDate={maxDate}
          minimumDate={minDate}
          onChange={handleChange}
        />
      )}

      {Platform.OS === 'ios' && (
        <Modal
          transparent
          animationType="fade"
          visible={showPicker}
          onRequestClose={() => setShowPicker(false)}
        >
          <TouchableOpacity
            style={styles.pickerOverlay}
            activeOpacity={1}
            onPress={() => setShowPicker(false)}
          >
            <TouchableOpacity style={styles.pickerSheet} activeOpacity={1} onPress={() => {}}>
              <DateTimePicker
                value={draftDate}
                mode="date"
                display="spinner"
                locale={pickerLocale}
                maximumDate={maxDate}
                minimumDate={minDate}
                onChange={handleChange}
              />
              <TouchableOpacity style={styles.pickerDoneButton} onPress={confirmIOSDate}>
                <Text style={styles.pickerDoneText}>{t('common.done')}</Text>
              </TouchableOpacity>
            </TouchableOpacity>
          </TouchableOpacity>
        </Modal>
      )}

      <View style={styles.helperRow}>
        <Text style={styles.heartIconSmall}>💙</Text>
        <Text style={styles.helperText}>
          {t('onboarding.personalizeHint')}
        </Text>
      </View>
    </View>
  );
}

function SelectStep<T extends string>({
  title,
  hint,
  options,
  selected,
  multi = false,
  onSelect,
}: {
  title: string;
  hint?: string;
  options: Option<T>[];
  selected: T[];
  multi?: boolean;
  onSelect: (key: T) => void;
}) {
  const t = useT();
  return (
    <View>
      <Text style={[styles.cardTitle, hint ? styles.cardTitleWithHint : null]}>{title}</Text>
      {hint ? <Text style={styles.selectHint}>{hint}</Text> : null}
      <View style={styles.optionsList} accessibilityRole={multi ? undefined : 'radiogroup'}>
        {options.map((option) => {
          const active = selected.includes(option.key);
          return (
            <TouchableOpacity
              key={option.key}
              style={[styles.option, active && styles.optionSelected]}
              onPress={() => onSelect(option.key)}
              activeOpacity={0.85}
              accessibilityRole={multi ? 'checkbox' : 'radio'}
              accessibilityState={{ checked: active }}
            >
              <View
                style={[
                  styles.radio,
                  multi && styles.checkbox,
                  active && styles.radioSelected,
                  active && multi && styles.checkboxSelected,
                ]}
              >
                {active && (multi ? <Text style={styles.checkmark}>✓</Text> : <View style={styles.radioInner} />)}
              </View>
              <Text style={[styles.optionLabel, active && styles.optionLabelSelected]}>
                {t(`onboarding.option_${option.key}` as TranslationKey)}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

function TimeChips({
  options,
  selected,
  onSelect,
}: {
  options: string[];
  selected: string;
  onSelect: (time: string) => void;
}) {
  return (
    <View style={styles.timeChips} accessibilityRole="radiogroup">
      {options.map((time) => {
        const active = time === selected;
        return (
          <TouchableOpacity
            key={time}
            style={[styles.timeChip, active && styles.optionSelected]}
            onPress={() => onSelect(time)}
            activeOpacity={0.85}
            accessibilityRole="radio"
            accessibilityState={{ checked: active }}
          >
            <Text style={[styles.timeChipLabel, active && styles.optionLabelSelected]}>
              {formatTime12h(time)}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

function ScheduleStep({
  name,
  wakeTime,
  onChangeWake,
  bedtime,
  onChangeBedtime,
}: {
  name: string;
  wakeTime: string;
  onChangeWake: (time: string) => void;
  bedtime: string;
  onChangeBedtime: (time: string) => void;
}) {
  const t = useT();
  return (
    <View>
      <Text style={[styles.cardTitle, styles.cardTitleWithHint]}>
        {t('onboarding.scheduleTitle', { name })}
      </Text>
      <Text style={styles.selectHint}>
        {t('onboarding.scheduleHint', { name })}
      </Text>

      <Text style={styles.fieldLabel}>{t('onboarding.wakesUpAt')}</Text>
      <TimeChips
        options={withCurrentTime(WAKE_TIME_OPTIONS, wakeTime)}
        selected={wakeTime}
        onSelect={onChangeWake}
      />

      <Text style={[styles.fieldLabel, { marginTop: vs(22) }]}>{t('onboarding.bedtime')}</Text>
      <TimeChips
        options={withCurrentTime(BEDTIME_OPTIONS, bedtime)}
        selected={bedtime}
        onSelect={onChangeBedtime}
      />

      <View style={styles.helperRow}>
        <Text style={styles.heartIconSmall}>💙</Text>
        <Text style={styles.helperText}>
          {t('onboarding.fineTuneHint')}
        </Text>
      </View>
    </View>
  );
}

function FinalCard({
  name,
  saving,
  onStart,
}: {
  name: string;
  saving: boolean;
  onStart: () => void;
}) {
  const t = useT();
  const grassSource = useLocalImage(GRASS);
  // One sentence per language; the name is styled, so split around its placeholder.
  const [bodyBefore, bodyAfter = ''] = t('onboarding.finalBody', { name: NAME_SLOT }).split(NAME_SLOT);

  return (
    <View style={styles.cardWrap}>
      <View style={styles.card}>
        <View style={styles.finalContent}>
          <Text style={styles.finalEmoji}>🎉</Text>
          <Text style={styles.finalTitle}>{t('onboarding.finalTitle')}</Text>
          <Text style={styles.finalBody}>
            {bodyBefore}
            <Text style={styles.finalName}>{name}</Text>
            {bodyAfter}
          </Text>
          <Text style={styles.finalCta}>{t('onboarding.letsGo')}</Text>
        </View>
        <View style={styles.grassScene} pointerEvents="none">
          <Image
            source={grassSource}
            style={styles.grass}
            resizeMode="stretch"
            onError={() => retryLocalImage(GRASS)}
          />
        </View>
      </View>

      <TouchableOpacity
        style={[styles.continueButton, saving && styles.continueButtonDisabled]}
        onPress={onStart}
        disabled={saving}
        activeOpacity={0.85}
      >
        <Text style={styles.continueText}>{saving ? t('onboarding.settingUp') : t('onboarding.letsGo')}</Text>
        {!saving && <Text style={styles.continueArrow}>{FORWARD_ARROW}</Text>}
      </TouchableOpacity>
    </View>
  );
}

const TEAL_DARK = colors.teal;
const TEAL = '#3FA9A0';

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  headerPad: {
    ...contentColumn,
    paddingHorizontal: s(18),
    paddingTop: vs(6),
  },
  progressWrap: {
    alignItems: 'center',
    marginTop: vs(14),
    marginBottom: vs(8),
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  dot: {
    width: s(16),
    height: s(16),
    borderRadius: ms(8),
    borderWidth: 2,
    borderColor: colors.white,
    backgroundColor: 'transparent',
  },
  dotActive: {
    backgroundColor: TEAL_DARK,
    borderColor: TEAL_DARK,
  },
  dotDone: {
    backgroundColor: colors.white,
  },
  dotConnector: {
    width: s(26),
    height: s(2),
    backgroundColor: colors.white,
  },
  progressLabel: {
    marginTop: vs(10),
    fontSize: fs(15),
    fontWeight: '700',
    color: TEAL_DARK,
  },
  cardWrap: {
    ...contentColumn,
    flex: 1,
    paddingHorizontal: s(18),
    paddingTop: vs(12),
    paddingBottom: vs(12),
  },
  card: {
    flex: 1,
    flexDirection: 'column',
    backgroundColor: colors.white,
    borderRadius: ms(28),
    overflow: 'hidden',
    shadowColor: '#0B5757',
    shadowOpacity: 0.1,
    shadowRadius: ms(16),
    shadowOffset: { width: s(0), height: vs(8) },
    elevation: 4,
  },
  cardScroll: {
    padding: ms(26),
    paddingBottom: vs(190),
  },
  cardBody: {
    flex: 1,
    zIndex: 1,
  },
  grass: {
    width: '100%',
    height: '100%',
  },
  grassScene: {
    position: 'absolute',
    left: s(0),
    right: s(0),
    bottom: vs(0),
    height: s(190),
    width: '100%',
    zIndex: 0,
  },
  cardTitle: {
    fontSize: fs(26),
    lineHeight: fs(32),
    fontWeight: '800',
    color: TEAL_DARK,
    marginBottom: vs(24),
  },
  cardTitleWithHint: {
    marginBottom: vs(6),
  },
  selectHint: {
    fontSize: fs(14),
    color: '#5C7A78',
    fontWeight: '600',
    marginBottom: vs(18),
  },
  heartIcon: {
    fontSize: fs(22),
  },
  fieldLabel: {
    fontSize: fs(16),
    fontWeight: '700',
    color: TEAL_DARK,
    marginBottom: vs(10),
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.white,
    borderRadius: ms(16),
    borderWidth: 1.5,
    borderColor: '#D6ECEC',
    paddingHorizontal: s(16),
    height: s(60),
  },
  inputIcon: {
    fontSize: fs(20),
    marginRight: s(12),
  },
  input: {
    flex: 1,
    fontSize: fs(20),
    color: '#21413F',
    fontWeight: '600',
  },
  ageBadge: {
    backgroundColor: '#EAF6F6',
    borderRadius: ms(10),
    paddingHorizontal: s(10),
    paddingVertical: vs(5),
  },
  ageBadgeText: {
    fontSize: fs(14),
    fontWeight: '700',
    color: TEAL_DARK,
  },
  pickerOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: colors.overlayLight,
  },
  pickerSheet: {
    backgroundColor: colors.white,
    borderTopLeftRadius: ms(20),
    borderTopRightRadius: ms(20),
    paddingTop: vs(8),
    paddingBottom: vs(24),
    paddingHorizontal: s(16),
  },
  pickerDoneButton: {
    marginTop: vs(8),
    backgroundColor: TEAL_DARK,
    borderRadius: ms(14),
    paddingVertical: vs(12),
    alignItems: 'center',
  },
  pickerDoneText: {
    color: colors.white,
    fontSize: fs(16),
    fontWeight: '700',
  },
  helperRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: vs(26),
    gap: s(8),
  },
  heartIconSmall: {
    fontSize: fs(16),
  },
  helperText: {
    flex: 1,
    fontSize: fs(14),
    lineHeight: fs(20),
    color: '#5C7A78',
    fontWeight: '500',
  },
  optionsList: {
    gap: s(12),
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.white,
    borderRadius: ms(16),
    borderWidth: 1.5,
    borderColor: '#D6ECEC',
    paddingHorizontal: s(16),
    paddingVertical: vs(16),
    gap: s(14),
  },
  optionSelected: {
    borderColor: TEAL,
    backgroundColor: '#EAF7F6',
  },
  radio: {
    width: s(24),
    height: s(24),
    borderRadius: ms(12),
    borderWidth: 2,
    borderColor: '#C2DDDD',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioSelected: {
    borderColor: TEAL,
  },
  radioInner: {
    width: s(12),
    height: s(12),
    borderRadius: ms(6),
    backgroundColor: TEAL,
  },
  checkbox: {
    borderRadius: ms(7),
  },
  checkboxSelected: {
    backgroundColor: TEAL,
  },
  checkmark: {
    color: colors.white,
    fontSize: fs(14),
    fontWeight: '800',
    lineHeight: fs(16),
  },
  timeChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: s(10),
  },
  timeChip: {
    width: '22%',
    flexGrow: 1,
    alignItems: 'center',
    backgroundColor: colors.white,
    borderRadius: ms(14),
    borderWidth: 1.5,
    borderColor: '#D6ECEC',
    paddingVertical: vs(12),
  },
  timeChipLabel: {
    fontSize: fs(15),
    color: '#3C5654',
    fontWeight: '600',
  },
  optionLabel: {
    flex: 1,
    fontSize: fs(16),
    color: '#3C5654',
    fontWeight: '600',
  },
  optionLabelSelected: {
    color: TEAL_DARK,
    fontWeight: '700',
  },
  continueButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: TEAL,
    borderRadius: ms(30),
    height: s(60),
    marginTop: vs(16),
    gap: s(12),
    shadowColor: TEAL_DARK,
    shadowOpacity: 0.25,
    shadowRadius: ms(10),
    shadowOffset: { width: s(0), height: vs(4) },
    elevation: 3,
  },
  continueButtonDisabled: {
    backgroundColor: '#A9D2CF',
    shadowOpacity: 0,
  },
  continueText: {
    color: colors.white,
    fontSize: fs(19),
    fontWeight: '800',
  },
  continueArrow: {
    color: colors.white,
    fontSize: fs(20),
    fontWeight: '800',
  },
  finalContent: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: ms(32),
    paddingBottom: vs(190),
  },
  finalEmoji: {
    fontSize: fs(56),
    marginBottom: vs(16),
  },
  finalTitle: {
    fontSize: fs(30),
    fontWeight: '800',
    color: TEAL_DARK,
    marginBottom: vs(16),
  },
  finalBody: {
    fontSize: fs(18),
    lineHeight: fs(26),
    color: '#3C5654',
    textAlign: 'center',
    fontWeight: '500',
  },
  finalName: {
    color: TEAL_DARK,
    fontWeight: '800',
  },
  finalCta: {
    marginTop: vs(20),
    fontSize: fs(20),
    fontWeight: '800',
    color: TEAL,
  },
});
