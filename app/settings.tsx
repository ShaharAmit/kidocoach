import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { router, Stack } from 'expo-router';
import { saveChildProfile, saveUserProfileDoc } from '../services/profile';
import { clearLocalFamilySession, removeChild, resetFamily } from '../services/accountSession';
import { useFamily } from '../hooks/useFamily';
import { MAX_CHILDREN, childIdOf } from '../utils/children';
import { clearAllLocalCachedAssets } from '../services/assetCacheService';
import { colors, contentColumn, fs, ms, vs } from '../theme';
import { ChildProfile } from '../types';
import { getDisplayedTotalStars } from '../services/stars';
import { useIsOnline } from '../hooks/useIsOnline';
import PageBackground from '../components/PageBackground';
import { getNativeHeaderOptions } from '../components/ScreenHeader';
import { requestParentalGate } from '../components/ParentalGate';
import ParentLockSetup from '../components/ParentLockSetup';
import ParentLockFirstRun from '../components/ParentLockFirstRun';
import { getParentalLockMethod, parentalLockLabel, type ParentalLockMethod } from '../services/parentalLock';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LANGUAGES, type Language } from '../i18n';
import { useLanguage, useT } from '../hooks/useT';
import { changeLanguage, languageChangeRestartsApp } from '../services/language';
import { FORWARD_CHEVRON } from '../utils/rtl';

const LEGAL_BASE_URL = 'https://kidocoach.app';

export default function SettingsScreen() {
  const { children: familyChildren, activeChild: profile, switchChild } = useFamily();
  const activeChildId = profile ? childIdOf(profile) : null;
  const [starsCount, setStarsCount] = useState(0);
  const isOnline = useIsOnline();
  const [isResetting, setIsResetting] = useState(false);
  const [isSavingCaptions, setIsSavingCaptions] = useState(false);
  const [isClearingCache, setIsClearingCache] = useState(false);
  const [removingChildId, setRemovingChildId] = useState<string | null>(null);
  const [lockMethod, setLockMethod] = useState<ParentalLockMethod | null>(null);
  const [isEditingLock, setIsEditingLock] = useState(false);
  const [changingLanguage, setChangingLanguage] = useState<Language | null>(null);
  const t = useT();
  const language = useLanguage();

  useEffect(() => {
    let mounted = true;
    getParentalLockMethod().then((method) => {
      if (mounted) setLockMethod(method);
    }).catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, []);

  // Stars belong to the child being viewed.
  const cachedStars = profile?.totalStarsEarned ?? 0;
  const profileUserId = profile?.userId;
  useEffect(() => {
    let mounted = true;
    setStarsCount(cachedStars);
    if (!profileUserId || !activeChildId) return;
    getDisplayedTotalStars(profileUserId, cachedStars, activeChildId)
      .then((stars) => {
        if (mounted) setStarsCount(stars);
      })
      .catch((err) => console.warn('[Settings] failed to load stars:', err));
    return () => {
      mounted = false;
    };
  }, [profileUserId, activeChildId, cachedStars]);

  const handleResetQuestionnaire = async () => {
    if (isResetting) return;

    if (!profile) {
      await clearLocalFamilySession();
      await clearAllLocalCachedAssets();
      router.replace('/onboarding/questionnaire' as never);
      return;
    }

    setIsResetting(true);
    try {
      // Every child's routines, stars and trophies are deleted on the server, then on this device.
      await resetFamily();
      await clearAllLocalCachedAssets();

      Alert.alert(
        t('settings.resetDoneTitle'),
        t('settings.resetDoneBody'),
        [{ text: t('common.ok'), onPress: () => router.replace('/onboarding/questionnaire' as never) }]
      );
    } catch (err) {
      console.warn('[Settings] reset questionnaire failed:', err);
      Alert.alert(t('settings.resetFailedTitle'), t('settings.resetFailedBody'));
    } finally {
      setIsResetting(false);
    }
  };

  const handleRemoveChild = async (child: ChildProfile) => {
    if (removingChildId) return;
    setRemovingChildId(childIdOf(child));
    try {
      await removeChild(childIdOf(child));
    } catch (err) {
      console.warn('[Settings] remove child failed:', err);
      Alert.alert(t('settings.removeFailedTitle'), t('settings.removeFailedBody', { name: child.childName }));
    } finally {
      setRemovingChildId(null);
    }
  };

  const confirmRemoveChild = (child: ChildProfile) => {
    Alert.alert(
      t('settings.removeConfirmTitle', { name: child.childName }),
      t('settings.removeConfirmBody', { name: child.childName }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('common.remove'), style: 'destructive', onPress: () => { void handleRemoveChild(child); } },
      ]
    );
  };

  const confirmResetQuestionnaire = () => {
    Alert.alert(
      t('settings.resetConfirmTitle'),
      t(familyChildren.length > 1 ? 'settings.resetConfirmBodyMany' : 'settings.resetConfirmBodyOne'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('settings.reset'),
          style: 'destructive',
          onPress: handleResetQuestionnaire,
        },
      ]
    );
  };

  const handleClearCache = async () => {
    if (isClearingCache) return;
    setIsClearingCache(true);
    try {
      await clearAllLocalCachedAssets();
      Alert.alert(t('settings.cacheClearedTitle'), t('settings.cacheClearedBody'));
    } catch (err) {
      console.warn('[Settings] failed to clear cached assets:', err);
      Alert.alert(t('settings.clearFailedTitle'), t('settings.clearFailedBody'));
    } finally {
      setIsClearingCache(false);
    }
  };

  const openLegalPage = async (path: 'privacy' | 'terms') => {
    if (!(await requestParentalGate(t('settings.legalGate')))) return;
    // `app=1` shows the page without the website's menu and sign-up links (ADR-016).
    Linking.openURL(`${LEGAL_BASE_URL}/${path}?app=1`).catch(() => {});
  };

  const confirmClearCache = () => {
    Alert.alert(
      t('settings.clearCacheConfirmTitle'),
      t('settings.clearCacheConfirmBody'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('settings.clearCacheConfirmAction'), style: 'destructive', onPress: handleClearCache },
      ]
    );
  };

  const openParentLockEditor = async () => {
    if (!(await requestParentalGate(t('settings.parentLockGate')))) return;
    setIsEditingLock(true);
  };

  const handleToggleCaptions = async (value: boolean) => {
    if (!profile || isSavingCaptions) return;

    setIsSavingCaptions(true);
    const updatedProfile: ChildProfile = { ...profile, showCaptions: value, updatedAt: Date.now() };

    try {
      await saveChildProfile(updatedProfile);
    } catch (err) {
      console.warn('[Settings] failed to save caption preference:', err);
      Alert.alert(t('settings.saveFailedTitle'), t('settings.captionsSaveFailed'));
      return;
    } finally {
      setIsSavingCaptions(false);
    }
    try {
      await saveUserProfileDoc(updatedProfile);
    } catch (err) {
      console.warn('[Settings] caption backup failed:', err);
      Alert.alert(t('settings.savedOnDeviceTitle'), t('settings.captionsBackupFailed'));
    }
  };

  const applyLanguage = async (next: Language) => {
    setChangingLanguage(next);
    try {
      await changeLanguage(next);
    } catch (err) {
      console.warn('[Settings] failed to change language:', err);
      Alert.alert(t('settings.languageFailedTitle'), t('settings.languageFailedBody'));
    } finally {
      setChangingLanguage(null);
    }
  };

  const handleSelectLanguage = (next: Language, nativeName: string) => {
    if (next === language || changingLanguage) return;
    if (!languageChangeRestartsApp(next)) {
      void applyLanguage(next);
      return;
    }
    Alert.alert(
      t('settings.languageRestartTitle', { language: nativeName }),
      t('settings.languageRestartBody'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('settings.languageSwitch'), onPress: () => { void applyLanguage(next); } },
      ]
    );
  };

  return (
    <PageBackground variant="clouds">
      <Stack.Screen options={getNativeHeaderOptions(t('settings.title'), t('settings.subtitle'))} />
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <View style={[styles.card, styles.profileCard]}>
          <View style={styles.cardHeader}>
            <View style={styles.cardHeaderTextWrap}>
              <Text style={styles.cardTitle}>{profile?.childName ?? t('common.yourChild')}</Text>
            </View>
          </View>

          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>{t('settings.name')}</Text>
            <Text style={styles.infoValue}>{profile?.childName ?? t('common.notSet')}</Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>{t('settings.age')}</Text>
            <Text style={styles.infoValue}>{profile?.age ?? '—'}</Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>{t('settings.stars')}</Text>
            <Text style={styles.infoValue}>⭐ {starsCount}</Text>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('settings.childrenTitle', { count: familyChildren.length, max: MAX_CHILDREN })}</Text>
          <Text style={styles.actionSubtitle}>
            {t('settings.childrenHint')}
          </Text>
          {familyChildren.map((child) => {
            const id = childIdOf(child);
            const viewing = id === activeChildId;
            return (
              <View key={id} style={styles.childRow}>
                <TouchableOpacity
                  style={styles.childInfo}
                  disabled={viewing}
                  accessibilityRole="button"
                  accessibilityLabel={t(viewing ? 'settings.childViewingA11y' : 'settings.childViewA11y', { name: child.childName })}
                  onPress={() => { void switchChild(id); }}
                >
                  <Text style={styles.childName} numberOfLines={1}>{child.childName}</Text>
                  <Text style={styles.childMeta}>
                    {t(viewing ? 'settings.childMetaViewing' : 'settings.childMetaTap', { age: child.age })}
                  </Text>
                </TouchableOpacity>
                {familyChildren.length > 1 ? (
                  removingChildId === id ? (
                    <ActivityIndicator color={colors.textMuted} />
                  ) : (
                    <TouchableOpacity
                      disabled={!isOnline || removingChildId !== null}
                      accessibilityRole="button"
                      accessibilityLabel={t('settings.removeChildA11y', { name: child.childName })}
                      accessibilityState={{ disabled: !isOnline || removingChildId !== null }}
                      style={(!isOnline || removingChildId !== null) && styles.actionCardDisabled}
                      onPress={() => confirmRemoveChild(child)}
                    >
                      <Text style={styles.childRemove}>{t('common.remove')}</Text>
                    </TouchableOpacity>
                  )
                ) : null}
              </View>
            );
          })}
          {familyChildren.length < MAX_CHILDREN ? (
            <TouchableOpacity
              style={[styles.addChildButton, !isOnline && styles.actionCardDisabled]}
              disabled={!isOnline}
              accessibilityRole="button"
              accessibilityState={{ disabled: !isOnline }}
              onPress={() => router.push('/onboarding/questionnaire?child=new' as never)}
            >
              <Text style={styles.addChildText}>
                {t(isOnline ? 'settings.addChild' : 'settings.addChildOffline')}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={[styles.card, styles.avatarCard]}>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>{t('settings.showSubtitles')}</Text>
            <Switch
              value={profile?.showCaptions ?? true}
              onValueChange={handleToggleCaptions}
              disabled={!profile || isSavingCaptions}
              trackColor={{ true: colors.textInk }}
            />
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('settings.languageTitle')}</Text>
          <Text style={styles.actionSubtitle}>
            {t(isOnline ? 'settings.languageHint' : 'settings.languageOffline')}
          </Text>
          <View style={styles.languageRow} accessibilityRole="radiogroup">
            {LANGUAGES.map(({ code, nativeName }) => {
              const selected = code === language;
              // Only the chosen language's media is on the device (ADR-029), so switching needs a connection.
              const chipDisabled = changingLanguage !== null || (!isOnline && !selected);
              return (
                <TouchableOpacity
                  key={code}
                  style={[
                    styles.languageChip,
                    selected && styles.languageChipSelected,
                    !isOnline && !selected && styles.actionCardDisabled,
                  ]}
                  disabled={chipDisabled}
                  accessibilityRole="radio"
                  accessibilityState={{ selected, disabled: chipDisabled }}
                  accessibilityLabel={nativeName}
                  onPress={() => handleSelectLanguage(code, nativeName)}
                >
                  {changingLanguage === code ? (
                    <ActivityIndicator color={colors.textInk} />
                  ) : (
                    <Text style={[styles.languageChipText, selected && styles.languageChipTextSelected]}>
                      {nativeName}
                    </Text>
                  )}
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        <TouchableOpacity style={[styles.card, styles.actionCard]} onPress={() => void openParentLockEditor()}>
          <View style={styles.rowBetween}>
            <View style={styles.actionTextWrap}>
              <Text style={styles.actionTitle}>{t('settings.parentLock')}</Text>
              <Text style={styles.actionSubtitle}>
                {lockMethod ? parentalLockLabel(lockMethod) : t('common.loading')}
              </Text>
            </View>
            <Text style={styles.chevron}>{FORWARD_CHEVRON}</Text>
          </View>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.card, styles.actionCard, !isOnline && styles.actionCardDisabled]}
          onPress={() => router.push('/parent/create' as never)}
          disabled={!isOnline}
          accessibilityState={{ disabled: !isOnline }}
        >
          <View style={styles.rowBetween}>
            <View style={styles.actionTextWrap}>
              <Text style={styles.actionTitle}>{t('common.activityManager')}</Text>
              <Text style={styles.actionSubtitle}>
                {t(isOnline ? 'settings.activityManagerHint' : 'settings.activityManagerOffline')}
              </Text>
            </View>
            <Text style={styles.chevron}>{FORWARD_CHEVRON}</Text>
          </View>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.card, styles.actionCard, isClearingCache && styles.disabledCard]}
          onPress={confirmClearCache}
          disabled={isClearingCache}
        >
          <View style={styles.rowBetween}>
            <View style={styles.actionTextWrap}>
              <Text style={styles.actionTitle}>{t('settings.clearCache')}</Text>
              <Text style={styles.actionSubtitle}>
                {t('settings.clearCacheHint')}
              </Text>
            </View>
            {isClearingCache ? (
              <ActivityIndicator color={colors.textMuted} />
            ) : (
              <Text style={styles.chevron}>{FORWARD_CHEVRON}</Text>
            )}
          </View>
        </TouchableOpacity>

        <View style={[styles.card, styles.actionCard]}>
          <Text style={styles.actionTitle}>{t('settings.legalTitle')}</Text>
          <Text style={styles.actionSubtitle}>{t('settings.legalHint')}</Text>
          <View style={styles.legalRow}>
            <TouchableOpacity onPress={() => { void openLegalPage('privacy'); }} accessibilityRole="link">
              <Text style={styles.legalLink}>{t('settings.privacyPolicy')}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => { void openLegalPage('terms'); }} accessibilityRole="link">
              <Text style={styles.legalLink}>{t('settings.terms')}</Text>
            </TouchableOpacity>
          </View>
        </View>

        <TouchableOpacity
          style={[styles.card, styles.resetCard, isResetting && styles.disabledCard]}
          onPress={confirmResetQuestionnaire}
          disabled={isResetting}
        >
          <View style={styles.rowBetween}>
            <View style={styles.actionTextWrap}>
              <Text style={styles.resetTitle}>{t('settings.reset')}</Text>
              <Text style={styles.resetSubtitle}>
                {t('settings.resetHint')}
              </Text>
            </View>
            <Text style={styles.resetChevron}>{FORWARD_CHEVRON}</Text>
          </View>
        </TouchableOpacity>
      </ScrollView>
      <Modal visible={isEditingLock} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setIsEditingLock(false)}>
        <SafeAreaView style={styles.lockModal}>
          {lockMethod ? (
            <ParentLockSetup
              initialMethod={lockMethod}
              doneLabel={t('common.save')}
              onCancel={() => setIsEditingLock(false)}
              onDone={(method) => {
                setLockMethod(method);
                setIsEditingLock(false);
              }}
            />
          ) : null}
        </SafeAreaView>
      </Modal>
      <ParentLockFirstRun onChosen={setLockMethod} />
    </PageBackground>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  content: {
    ...contentColumn,
    padding: ms(18),
    paddingBottom: vs(80),
    paddingTop: vs(8),
  },
  card: {
    backgroundColor: colors.white,
    borderRadius: ms(16),
    padding: ms(14),
    marginBottom: vs(12),
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  profileCard: {
    borderColor: '#C9D8EA',
    shadowColor: colors.shadow,
    shadowOpacity: 0.08,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  avatarCard: {
    backgroundColor: '#EFF6FF',
    borderColor: '#DBEAFE',
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: vs(10),
  },
  cardHeaderTextWrap: {
    flex: 1,
  },
  cardTitle: {
    fontSize: fs(16),
    fontWeight: '800',
    color: colors.textInk,
    marginBottom: vs(2),
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: vs(4),
  },
  infoLabel: {
    fontSize: fs(13),
    color: colors.textMuted,
    fontWeight: '700',
  },
  infoValue: {
    fontSize: fs(14),
    color: colors.textDark,
    fontWeight: '700',
  },
  childRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: vs(10),
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    marginTop: vs(8),
  },
  childInfo: {
    flex: 1,
    paddingEnd: ms(10),
  },
  childName: {
    fontSize: fs(16),
    fontWeight: '800',
    color: colors.textInk,
  },
  childMeta: {
    fontSize: fs(13),
    color: colors.textSlate,
    marginTop: vs(2),
  },
  childRemove: {
    fontSize: fs(14),
    fontWeight: '700',
    color: colors.dangerStrong,
    paddingVertical: vs(6),
    paddingStart: ms(8),
  },
  addChildButton: {
    marginTop: vs(8),
    paddingVertical: vs(12),
    borderRadius: ms(12),
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
  },
  addChildText: {
    fontSize: fs(15),
    fontWeight: '800',
    color: colors.textInk,
  },
  languageRow: {
    flexDirection: 'row',
    gap: ms(8),
    marginTop: vs(10),
  },
  languageChip: {
    flex: 1,
    minHeight: vs(44),
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: ms(12),
    borderWidth: 1,
    borderColor: colors.borderLight,
    backgroundColor: '#F8FAFC',
    paddingHorizontal: ms(6),
  },
  languageChipSelected: {
    backgroundColor: colors.textInk,
    borderColor: colors.textInk,
  },
  languageChipText: {
    fontSize: fs(15),
    fontWeight: '800',
    color: colors.textInk,
  },
  languageChipTextSelected: {
    color: colors.white,
  },
  actionCard: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
  },
  actionCardDisabled: {
    opacity: 0.45,
  },
  resetCard: {
    backgroundColor: '#FFF1F2',
    borderColor: '#FFD8DD',
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  actionTextWrap: {
    flex: 1,
    paddingEnd: ms(8),
  },
  actionTitle: {
    fontSize: fs(17),
    fontWeight: '800',
    color: colors.textInk,
    marginBottom: vs(3),
  },
  actionSubtitle: {
    fontSize: fs(13),
    color: colors.textSlate,
    lineHeight: fs(18),
  },
  legalRow: {
    flexDirection: 'row',
    gap: ms(20),
    marginTop: vs(10),
  },
  legalLink: {
    fontSize: fs(14),
    fontWeight: '700',
    color: colors.textSlate,
    textDecorationLine: 'underline',
    paddingVertical: vs(4),
  },
  chevron: {
    fontSize: fs(24),
    color: colors.textMuted,
    fontWeight: '700',
  },
  resetTitle: {
    fontSize: fs(17),
    fontWeight: '800',
    color: colors.dangerStrong,
    marginBottom: vs(3),
  },
  resetSubtitle: {
    fontSize: fs(13),
    color: '#9F1239',
    lineHeight: fs(18),
  },
  resetChevron: {
    fontSize: fs(24),
    color: colors.dangerStrong,
    fontWeight: '800',
  },
  lockModal: {
    flex: 1,
    padding: ms(18),
    backgroundColor: colors.white,
  },
  disabledCard: {
    opacity: 0.6,
  },
});
