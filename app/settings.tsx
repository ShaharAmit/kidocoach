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
        'Questionnaire reset',
        'Profile, routines, and star counting were reset. You will now set up again from the questionnaire.',
        [{ text: 'OK', onPress: () => router.replace('/onboarding/questionnaire' as never) }]
      );
    } catch (err) {
      console.warn('[Settings] reset questionnaire failed:', err);
      Alert.alert('Reset failed', 'Could not reset right now. Check your connection and try again.');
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
      Alert.alert('Could not remove', `${child.childName} was not removed. Check your connection and try again.`);
    } finally {
      setRemovingChildId(null);
    }
  };

  const confirmRemoveChild = (child: ChildProfile) => {
    Alert.alert(
      `Remove ${child.childName}?`,
      `This permanently deletes ${child.childName}'s routines, stars and trophies from every device. It cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => { void handleRemoveChild(child); } },
      ]
    );
  };

  const confirmResetQuestionnaire = () => {
    Alert.alert(
      'Reset questionnaire?',
      familyChildren.length > 1
        ? 'This removes all children with their routines and stars, and takes you back to setup.'
        : 'This will reset app counting and routines, clear the profile, and take you back to setup.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset questionnaire',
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
      Alert.alert(
        'Cache cleared',
        'All locally cached videos, merged videos, audio, and captions were removed. They will be re-downloaded and rebuilt next time you open a routine.'
      );
    } catch (err) {
      console.warn('[Settings] failed to clear cached assets:', err);
      Alert.alert('Clear failed', 'Could not clear cached assets right now. Please try again.');
    } finally {
      setIsClearingCache(false);
    }
  };

  const openLegalPage = async (path: 'privacy' | 'terms') => {
    if (!(await requestParentalGate('This opens a web page outside the app.'))) return;
    // `app=1` shows the page without the website's menu and sign-up links (ADR-016).
    Linking.openURL(`${LEGAL_BASE_URL}/${path}?app=1`).catch(() => {});
  };

  const confirmClearCache = () => {
    Alert.alert(
      'Clear cached media?',
      'This removes downloaded videos, merged videos, audio, and captions from this device (your profile and routines are kept). They will be re-downloaded and rebuilt automatically.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Clear cache', style: 'destructive', onPress: handleClearCache },
      ]
    );
  };

  const openParentLockEditor = async () => {
    if (!(await requestParentalGate('Confirm it is you before changing the parent lock.'))) return;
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
      Alert.alert('Save failed', 'Could not save the caption preference on this device.');
      return;
    } finally {
      setIsSavingCaptions(false);
    }
    try {
      await saveUserProfileDoc(updatedProfile);
    } catch (err) {
      console.warn('[Settings] caption backup failed:', err);
      Alert.alert('Saved on this device', 'The caption preference could not be backed up. Use Profile to back up your setup when connected.');
    }
  };

  return (
    <PageBackground variant="clouds">
      <Stack.Screen options={getNativeHeaderOptions('Settings', 'Parent controls')} />
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <View style={[styles.card, styles.profileCard]}>
          <View style={styles.cardHeader}>
            <View style={styles.cardHeaderTextWrap}>
              <Text style={styles.cardTitle}>{profile?.childName ?? 'Your child'}</Text>
            </View>
          </View>

          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Name</Text>
            <Text style={styles.infoValue}>{profile?.childName ?? 'Not set'}</Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Age</Text>
            <Text style={styles.infoValue}>{profile?.age ?? '—'}</Text>
          </View>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Stars</Text>
            <Text style={styles.infoValue}>⭐ {starsCount}</Text>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Children ({familyChildren.length} of {MAX_CHILDREN})</Text>
          <Text style={styles.actionSubtitle}>
            One subscription covers every child. Each child has their own routines, stars and reminders.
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
                  accessibilityLabel={viewing ? `${child.childName}, viewing` : `View ${child.childName}`}
                  onPress={() => { void switchChild(id); }}
                >
                  <Text style={styles.childName} numberOfLines={1}>{child.childName}</Text>
                  <Text style={styles.childMeta}>
                    Age {child.age} · {viewing ? 'Viewing now' : 'Tap to view'}
                  </Text>
                </TouchableOpacity>
                {familyChildren.length > 1 ? (
                  removingChildId === id ? (
                    <ActivityIndicator color={colors.textMuted} />
                  ) : (
                    <TouchableOpacity
                      disabled={!isOnline || removingChildId !== null}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${child.childName}`}
                      accessibilityState={{ disabled: !isOnline || removingChildId !== null }}
                      style={(!isOnline || removingChildId !== null) && styles.actionCardDisabled}
                      onPress={() => confirmRemoveChild(child)}
                    >
                      <Text style={styles.childRemove}>Remove</Text>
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
                {isOnline ? '＋ Add a child' : 'Connect to the internet to add a child'}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={[styles.card, styles.avatarCard]}>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Show Subtitles</Text>
            <Switch
              value={profile?.showCaptions ?? true}
              onValueChange={handleToggleCaptions}
              disabled={!profile || isSavingCaptions}
              trackColor={{ true: colors.textInk }}
            />
          </View>
        </View>

        <TouchableOpacity style={[styles.card, styles.actionCard]} onPress={() => void openParentLockEditor()}>
          <View style={styles.rowBetween}>
            <View style={styles.actionTextWrap}>
              <Text style={styles.actionTitle}>Parent lock</Text>
              <Text style={styles.actionSubtitle}>
                {lockMethod ? parentalLockLabel(lockMethod) : 'Loading…'}
              </Text>
            </View>
            <Text style={styles.chevron}>›</Text>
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
              <Text style={styles.actionTitle}>Activity Manager</Text>
              <Text style={styles.actionSubtitle}>
                {isOnline ? 'Manage child activities and routines.' : 'Connect to the internet to change activities.'}
              </Text>
            </View>
            <Text style={styles.chevron}>›</Text>
          </View>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.card, styles.actionCard, isClearingCache && styles.disabledCard]}
          onPress={confirmClearCache}
          disabled={isClearingCache}
        >
          <View style={styles.rowBetween}>
            <View style={styles.actionTextWrap}>
              <Text style={styles.actionTitle}>Clear cached media</Text>
              <Text style={styles.actionSubtitle}>
                Redownload videos, audio, and captions (keeps your profile and routines).
              </Text>
            </View>
            {isClearingCache ? (
              <ActivityIndicator color={colors.textMuted} />
            ) : (
              <Text style={styles.chevron}>›</Text>
            )}
          </View>
        </TouchableOpacity>

        <View style={[styles.card, styles.actionCard]}>
          <Text style={styles.actionTitle}>Privacy & terms</Text>
          <Text style={styles.actionSubtitle}>What we store about your family and how to delete it.</Text>
          <View style={styles.legalRow}>
            <TouchableOpacity onPress={() => { void openLegalPage('privacy'); }} accessibilityRole="link">
              <Text style={styles.legalLink}>Privacy Policy</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => { void openLegalPage('terms'); }} accessibilityRole="link">
              <Text style={styles.legalLink}>Terms</Text>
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
              <Text style={styles.resetTitle}>Reset questionnaire</Text>
              <Text style={styles.resetSubtitle}>
                Resets app counting and routines, then takes you back to setup.
              </Text>
            </View>
            <Text style={styles.resetChevron}>›</Text>
          </View>
        </TouchableOpacity>
      </ScrollView>
      <Modal visible={isEditingLock} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setIsEditingLock(false)}>
        <SafeAreaView style={styles.lockModal}>
          {lockMethod ? (
            <ParentLockSetup
              initialMethod={lockMethod}
              doneLabel="Save"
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
    paddingRight: ms(10),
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
    paddingLeft: ms(8),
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
    paddingRight: ms(8),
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
