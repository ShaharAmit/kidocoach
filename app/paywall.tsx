import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  ImageBackground,
  Linking,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { PACKAGE_TYPE, PurchasesPackage } from 'react-native-purchases';
import {
  fetchOfferingPackages,
  purchasePackageAndCheckEntitlement,
  restorePurchasesAndCheckEntitlement,
  initPurchases,
} from '../services/purchases';
import { refreshPaidStatusFromRevenueCat, setPaidStatus } from '../services/subscription';
import { scheduleTrialEndingNotification, cancelTrialEndingNotification } from '../services/notifications';
import { PAYWALL_IMAGES } from '../constants/paywallImages';
import { colors, contentColumn, fs, ms, s, vs } from '../theme';
import { requestParentalGate } from '../components/ParentalGate';
import { useT } from '../hooks/useT';
import { t as translateNow, type Translate } from '../i18n';

const LEGAL_BASE_URL = 'https://kidocoach.app';
const TRIAL_NOTIFY_ID_KEY = 'trial_notify_id_v1';

const FALLBACK_YEARLY_PRICE = '$49.99';
const FALLBACK_THREE_MONTH_PRICE = '$24.99';

function monthlyBreakdown(t: Translate, priceString: string, price: number, months: number): string {
  const currencySymbol = priceString.replace(/[\d.,\s]/g, '') || '$';
  return t('paywall.pricePerMonth', { price: `${currencySymbol}${(price / months).toFixed(2)}` });
}

const TRIAL_UNIT_KEYS = {
  day: 'paywall.trialDays',
  week: 'paywall.trialWeeks',
  month: 'paywall.trialMonths',
  year: 'paywall.trialYears',
} as const;

// Free trial length from the store's introductory offer (e.g. "1 week"), or null when the
// product has none. Never advertise a trial the store doesn't actually grant.
function freeTrialLength(t: Translate, pkg?: PurchasesPackage): string | null {
  const intro = pkg?.product.introPrice;
  if (!intro || intro.price !== 0 || intro.periodNumberOfUnits <= 0) return null;
  const count = intro.periodNumberOfUnits * Math.max(intro.cycles, 1);
  const unit = intro.periodUnit.toLowerCase();
  const key = (TRIAL_UNIT_KEYS as Partial<Record<string, (typeof TRIAL_UNIT_KEYS)[keyof typeof TRIAL_UNIT_KEYS]>>)[unit];
  return key ? t(key, { count }) : `${count} ${unit}${count === 1 ? '' : 's'}`;
}

type PlanCardProps = {
  title: string;
  badge?: string;
  monthlyLabel: string;
  billedLabel: string;
  selected: boolean;
  onPress: () => void;
};

function PlanCard({ title, badge, monthlyLabel, billedLabel, selected, onPress }: PlanCardProps) {
  return (
    <TouchableOpacity
      style={[styles.planCard, selected && styles.planCardSelected]}
      onPress={onPress}
      activeOpacity={0.85}
    >
      <View style={styles.planCardLeft}>
        <View style={styles.planTitleRow}>
          <Text style={styles.planTitle}>{title}</Text>
          {badge ? (
            <View style={styles.planBadge}>
              <Text style={styles.planBadgeText}>{badge}</Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.planMonthly}>{monthlyLabel}</Text>
        <Text style={styles.planBilled}>{billedLabel}</Text>
      </View>
      <View style={[styles.radioOuter, selected && styles.radioOuterSelected]}>
        {selected ? <MaterialCommunityIcons name="check" size={ms(16)} color="#FFF" /> : null}
      </View>
    </TouchableOpacity>
  );
}

export default function PaywallScreen() {
  const t = useT();
  const [packages, setPackages] = useState<PurchasesPackage[]>([]);
  const [loadingOfferings, setLoadingOfferings] = useState(true);
  const [selectedPlan, setSelectedPlan] = useState<'annual' | 'three_month'>('annual');
  const [purchasing, setPurchasing] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [notifyBeforeTrialEnds, setNotifyBeforeTrialEnds] = useState(false);

  useEffect(() => {
    let mounted = true;
    initPurchases()
      .then(async () => {
        const isPaid = await refreshPaidStatusFromRevenueCat();
        if (isPaid && mounted) {
          router.replace({ pathname: '/loading', params: { mode: 'generating_experience' } });
          return [];
        }
        return fetchOfferingPackages();
      })
      .then((pkgs) => {
        if (mounted) setPackages(pkgs);
      })
      .catch((err: unknown) => {
        console.warn('[Paywall] Failed to load purchase access:', err);
        if (mounted) Alert.alert(translateNow('paywall.plansUnavailableTitle'), translateNow('paywall.plansUnavailableOnOpen'));
      })
      .finally(() => {
        if (mounted) setLoadingOfferings(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const annualPackage = useMemo(
    () => packages.find((pkg) => pkg.packageType === PACKAGE_TYPE.ANNUAL),
    [packages]
  );
  const threeMonthPackage = useMemo(
    () => packages.find((pkg) => pkg.packageType === PACKAGE_TYPE.THREE_MONTH),
    [packages]
  );

  const selectedPackage = selectedPlan === 'annual' ? annualPackage : threeMonthPackage;

  const yearlyMonthly = annualPackage
    ? monthlyBreakdown(t, annualPackage.product.priceString, annualPackage.product.price, 12)
    : t('paywall.pricePerMonth', { price: '$4.17' });
  const yearlyBilled = t('paywall.billedYearly', { price: annualPackage?.product.priceString ?? FALLBACK_YEARLY_PRICE });
  const threeMonthMonthly = threeMonthPackage
    ? monthlyBreakdown(t, threeMonthPackage.product.priceString, threeMonthPackage.product.price, 3)
    : t('paywall.pricePerMonth', { price: '$8.33' });
  const threeMonthBilled = t('paywall.billedEveryThreeMonths', {
    price: threeMonthPackage?.product.priceString ?? FALLBACK_THREE_MONTH_PRICE,
  });

  const annualTrial = freeTrialLength(t, annualPackage);
  const selectedTrial = freeTrialLength(t, selectedPackage);
  const yearlyPriceString = annualPackage?.product.priceString ?? FALLBACK_YEARLY_PRICE;
  const trialSubtitle = annualTrial
    ? t('paywall.subtitleWithTrial', { trial: annualTrial, price: yearlyPriceString })
    : t('paywall.subtitleNoTrial', { price: yearlyPriceString });

  const ctaPriceLabel = selectedPackage
    ? selectedPackage.product.priceString
    : selectedPlan === 'annual'
    ? t('paywall.pricePerYear', { price: FALLBACK_YEARLY_PRICE })
    : t('paywall.pricePerThreeMonths', { price: FALLBACK_THREE_MONTH_PRICE });

  const unlockAndContinue = useCallback(async () => {
    await setPaidStatus(true);
    router.replace({ pathname: '/loading', params: { mode: 'generating_experience' } } as never);
  }, []);

  const handleToggleNotify = useCallback(async (value: boolean) => {
    setNotifyBeforeTrialEnds(value);
    try {
      if (value) {
        const id = await scheduleTrialEndingNotification();
        await AsyncStorage.setItem(TRIAL_NOTIFY_ID_KEY, id);
      } else {
        const existingId = await AsyncStorage.getItem(TRIAL_NOTIFY_ID_KEY);
        if (existingId) {
          await cancelTrialEndingNotification(existingId);
          await AsyncStorage.removeItem(TRIAL_NOTIFY_ID_KEY);
        }
      }
    } catch (err) {
      console.warn('[Paywall] failed to update trial-ending notification:', err);
    }
  }, []);

  const handleStartTrial = useCallback(async () => {
    if (purchasing || restoring) return;

    if (!selectedPackage) {
      Alert.alert(
        t('paywall.plansUnavailableTitle'),
        t('paywall.plansUnavailableOnPurchase')
      );
      return;
    }

    if (!(await requestParentalGate(t('paywall.gatePurchase')))) return;

    setPurchasing(true);
    try {
      const isEntitled = await purchasePackageAndCheckEntitlement(selectedPackage);
      if (isEntitled) {
        await unlockAndContinue();
      } else {
        Alert.alert(t('paywall.purchaseIncompleteTitle'), t('paywall.purchaseIncompleteBody'));
      }
    } catch (err: any) {
      if (!err?.userCancelled) {
        console.error('[Paywall] Purchase failed:', {
          code: err?.code,
          readableErrorCode: err?.readableErrorCode,
          message: err?.message,
          underlyingErrorMessage: err?.underlyingErrorMessage,
        });

        const isDev = typeof __DEV__ !== 'undefined' && __DEV__;
        const message = isDev && (err?.readableErrorCode || err?.underlyingErrorMessage)
          ? `${err?.message ?? t('paywall.purchaseFailedShort')}\n\n[Debug: ${[err?.readableErrorCode, err?.underlyingErrorMessage].filter(Boolean).join(' - ')}]`
          : (err?.message ?? t('paywall.purchaseFailedBody'));

        Alert.alert(t('paywall.purchaseFailedTitle'), message);
      }
    } finally {
      setPurchasing(false);
    }
  }, [purchasing, restoring, selectedPackage, unlockAndContinue, t]);

  const handleRestore = useCallback(async () => {
    if (purchasing || restoring) return;
    if (!(await requestParentalGate(t('paywall.gateRestore')))) return;

    setRestoring(true);
    try {
      const isEntitled = await restorePurchasesAndCheckEntitlement();
      if (isEntitled) {
        await unlockAndContinue();
      } else {
        Alert.alert(
          t('paywall.noSubscriptionTitle'),
          t('paywall.noSubscriptionBody')
        );
      }
    } catch (err: any) {
      console.error('[Paywall] Restore failed:', {
        code: err?.code,
        readableErrorCode: err?.readableErrorCode,
        message: err?.message,
        underlyingErrorMessage: err?.underlyingErrorMessage,
      });

      const isDev = typeof __DEV__ !== 'undefined' && __DEV__;
      const message = isDev && (err?.readableErrorCode || err?.underlyingErrorMessage)
        ? `${err?.message ?? t('paywall.restoreFailedShort')}\n\n[Debug: ${[err?.readableErrorCode, err?.underlyingErrorMessage].filter(Boolean).join(' - ')}]`
        : (err?.message ?? t('paywall.restoreFailedBody'));

      Alert.alert(t('paywall.restoreFailedTitle'), message);
    } finally {
      setRestoring(false);
    }
  }, [purchasing, restoring, unlockAndContinue, t]);

  const openLegalLink = async (path: string) => {
    if (!(await requestParentalGate(t('paywall.gateLegal')))) return;
    // `app=1` shows the page without the website's menu and sign-up links (ADR-016).
    Linking.openURL(`${LEGAL_BASE_URL}/${path}?app=1`).catch(() => {});
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={styles.brandRow}>
          <Image source={require('../assets/icon.png')} style={styles.brandIcon} resizeMode="contain" />
          <Text style={styles.brandName}>KidoCoach</Text>
        </View>

        <View style={styles.carouselRow}>
          <ImageBackground source={PAYWALL_IMAGES.sahara} style={[styles.imageBox, styles.imageBoxTall]} resizeMode="stretch">
            <Image source={PAYWALL_IMAGES.boy} style={styles.tileImage} resizeMode="contain" />
            {/* <View style={styles.captionPill}>
              <Text style={styles.captionText}>Track progress{'\n'}and build habits</Text>
            </View> */}
          </ImageBackground>

          <View style={styles.carouselMiddleColumn}>
            <ImageBackground source={PAYWALL_IMAGES.sahara} style={[styles.logoBox, styles.characterTile]} resizeMode="stretch">
              <Image source={PAYWALL_IMAGES.boyAndGirl} style={styles.tileImage} resizeMode="contain" />
            </ImageBackground>
            <ImageBackground source={PAYWALL_IMAGES.backdrop} style={[styles.imageBox, styles.imageBoxShort]} resizeMode="stretch">
              <Image
                source={PAYWALL_IMAGES.coach}
                style={styles.tileImage}
                resizeMode="contain"
              />
              {/* <View style={styles.captionPill}>
                <Text style={styles.captionText}>Loved by{'\n'}parents and kids</Text>
              </View> */}
            </ImageBackground>
          </View>

          <ImageBackground source={PAYWALL_IMAGES.sahara} style={[styles.imageBox, styles.imageBoxTall]} resizeMode="stretch">
            <Image source={PAYWALL_IMAGES.girl} style={styles.tileImage} resizeMode="contain" />
            {/* <View style={styles.captionPill}>
              <Text style={styles.captionText}>Fun routines{'\n'}kids enjoy</Text>
            </View> */}
          </ImageBackground>
        </View>

        <Text style={styles.headline}>
          {t('paywall.headlineLead')}
          {' '}
          <Text style={styles.headlineAccent}>{t('paywall.headlineAccent')}</Text>
        </Text>

        <Text style={styles.trialSubtitle}>{loadingOfferings ? ' ' : trialSubtitle}</Text>

        <View style={styles.plansWrap}>
          <PlanCard
            title={t('paywall.planYearly')}
            badge={t('paywall.bestValue')}
            monthlyLabel={yearlyMonthly}
            billedLabel={yearlyBilled}
            selected={selectedPlan === 'annual'}
            onPress={() => setSelectedPlan('annual')}
          />
          <PlanCard
            title={t('paywall.planThreeMonths')}
            monthlyLabel={threeMonthMonthly}
            billedLabel={threeMonthBilled}
            selected={selectedPlan === 'three_month'}
            onPress={() => setSelectedPlan('three_month')}
          />
        </View>

        {selectedTrial ? (
          <View style={styles.notifyRow}>
            <Text style={styles.notifyLabel}>{t('paywall.notifyBeforeTrialEnds')}</Text>
            <Switch
              value={notifyBeforeTrialEnds}
              onValueChange={handleToggleNotify}
              trackColor={{ false: '#D9DEE5', true: colors.teal }}
              thumbColor="#FFF"
            />
          </View>
        ) : null}

        <TouchableOpacity
          style={[styles.ctaButton, (purchasing || restoring || loadingOfferings) && styles.ctaButtonDisabled]}
          onPress={handleStartTrial}
          disabled={purchasing || restoring || loadingOfferings}
          activeOpacity={0.85}
        >
          {purchasing ? (
            <ActivityIndicator color={colors.teal} />
          ) : (
            <Text style={styles.ctaText}>
              {selectedTrial
                ? t('paywall.startTrial', { trial: selectedTrial })
                : t('paywall.subscribeFor', { price: ctaPriceLabel })}
            </Text>
          )}
        </TouchableOpacity>

        <Text style={[styles.planBilled, { textAlign: 'center', marginBottom: vs(8) }]}>
          {t('paywall.crossPlatformHint')}
        </Text>
        <TouchableOpacity
          style={{ alignSelf: 'center', marginBottom: vs(12) }}
          accessibilityRole="button"
          disabled={purchasing || restoring}
          onPress={() => {
            void requestParentalGate(t('paywall.gateSignIn')).then((passed) => {
              if (passed) router.replace('/profile');
            });
          }}
        >
          <Text style={styles.footerLink}>{t('paywall.signInToAccount')}</Text>
        </TouchableOpacity>
        <Text style={[styles.planBilled, { textAlign: 'center', marginBottom: vs(12) }]}>
          {t('paywall.restoreHint')}
        </Text>
        <View style={styles.footerRow}>
          <TouchableOpacity onPress={handleRestore} disabled={restoring || purchasing}>
            <Text style={styles.footerLink}>{restoring ? t('paywall.restoring') : t('paywall.restore')}</Text>
          </TouchableOpacity>
          <Text style={styles.footerDot}>•</Text>
          <TouchableOpacity onPress={() => { void openLegalLink('terms'); }}>
            <Text style={styles.footerLink}>{t('paywall.terms')}</Text>
          </TouchableOpacity>
          <Text style={styles.footerDot}>•</Text>
          <TouchableOpacity onPress={() => { void openLegalLink('privacy'); }}>
            <Text style={styles.footerLink}>{t('paywall.privacy')}</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F5F8FC',
  },
  scrollContent: {
    ...contentColumn,
    paddingHorizontal: s(20),
    paddingTop: vs(12),
    paddingBottom: vs(28),
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: vs(16),
    position: 'relative',
  },
  brandIcon: {
    width: s(28),
    height: s(28),
    borderRadius: ms(8),
    marginRight: s(8),
  },
  brandName: {
    fontSize: fs(16),
    fontWeight: '800',
    color: colors.textInk,
  },
  carouselRow: {
    flexDirection: 'row',
    gap: s(10),
    marginBottom: vs(20),
  },
  imageBox: {
    flex: 1,
    borderRadius: ms(18),
    overflow: 'hidden',
    backgroundColor: colors.placeholderBg,
  },
  imageBoxTall: {
    height: vs(160),
  },
  imageBoxShort: {
    height: vs(96),
    marginTop: vs(8),
  },
  carouselMiddleColumn: {
    flex: 1,
  },
  logoBox: {
    height: vs(96),
    borderRadius: ms(18),
    backgroundColor: colors.placeholderBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  characterTile: {
    overflow: 'hidden',
  },
  tileImage: {
    width: '100%',
    height: '100%',
  },
  captionPill: {
    position: 'absolute',
    top: vs(8),
    left: s(8),
    right: s(8),
    backgroundColor: 'rgba(255,255,255,0.92)',
    borderRadius: ms(10),
    paddingVertical: vs(4),
    paddingHorizontal: s(6),
  },
  captionText: {
    fontSize: fs(10),
    fontWeight: '700',
    color: colors.textInk,
    textAlign: 'center',
    lineHeight: fs(13),
  },
  headline: {
    fontSize: fs(24),
    fontWeight: '800',
    color: colors.textInk,
    textAlign: 'center',
    lineHeight: fs(30),
  },
  headlineAccent: {
    color: colors.primary,
  },
  trialSubtitle: {
    marginTop: vs(10),
    marginBottom: vs(18),
    fontSize: fs(15),
    color: colors.textSlate,
    textAlign: 'center',
  },
  plansWrap: {
    gap: vs(12),
    marginBottom: vs(16),
  },
  planCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 2,
    borderColor: colors.border,
    borderRadius: ms(16),
    paddingVertical: vs(14),
    paddingHorizontal: s(16),
    backgroundColor: '#FFF',
  },
  planCardSelected: {
    borderColor: colors.teal,
    backgroundColor: '#EAF6F5',
  },
  planCardLeft: {
    flex: 1,
  },
  planTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: vs(4),
  },
  planTitle: {
    fontSize: fs(17),
    fontWeight: '800',
    color: colors.textInk,
    marginRight: s(8),
  },
  planBadge: {
    backgroundColor: colors.teal,
    borderRadius: ms(20),
    paddingHorizontal: s(8),
    paddingVertical: vs(2),
  },
  planBadgeText: {
    fontSize: fs(10),
    fontWeight: '800',
    color: '#FFF',
  },
  planMonthly: {
    fontSize: fs(15),
    fontWeight: '700',
    color: colors.textInk,
  },
  planBilled: {
    fontSize: fs(12),
    color: colors.textMuted,
    marginTop: vs(2),
  },
  radioOuter: {
    width: s(28),
    height: s(28),
    borderRadius: s(14),
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOuterSelected: {
    borderColor: colors.teal,
    backgroundColor: colors.teal,
  },
  notifyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFF',
    borderRadius: ms(12),
    paddingVertical: vs(10),
    paddingHorizontal: s(12),
    marginBottom: vs(12),
  },
  notifyLabel: {
    fontSize: fs(15),
    fontWeight: '600',
    color: colors.textInk,
  },
  ctaButton: {
    backgroundColor: '#FFF',
    borderWidth: 2,
    borderColor: colors.teal,
    borderRadius: ms(16),
    paddingVertical: vs(16),
    alignItems: 'center',
    marginBottom: vs(14),
  },
  ctaButtonDisabled: {
    opacity: 0.6,
  },
  ctaText: {
    fontSize: fs(17),
    fontWeight: '800',
    color: colors.teal,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
  },
  footerLink: {
    fontSize: fs(12),
    color: colors.textMuted,
    fontWeight: '600',
  },
  footerDot: {
    marginHorizontal: s(6),
    color: colors.textFaint,
  },
});
