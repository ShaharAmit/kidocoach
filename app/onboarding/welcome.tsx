import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  Pressable,
  View,
  Image,
  StyleSheet,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  ScrollView,
  useWindowDimensions,
} from 'react-native';
import type { ScrollViewInstance } from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { setAudioModeAsync } from 'expo-audio';
import Animated, { FadeIn } from 'react-native-reanimated';
import * as FileSystem from 'expo-file-system/legacy';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { downloadWelcomeAssets, getWelcomeAssetPaths } from '../../services/assetCacheService';
import { getOrExtractMobilePoster } from '../../services/mobileVideoCache';
import { colors, contentColumn, fs, ms, s, vs } from '../../theme';
import { requestParentalGate } from '../../components/ParentalGate';
import { useIsOnline } from '../../hooks/useIsOnline';
import { useT } from '../../hooks/useT';

type WelcomeVideoPlayerProps = {
  videoPath: string;
  posterUri?: string;
  height: number;
  topInset: number;
  showSkip: boolean;
  onReady: () => void;
  onEnded: () => void;
};

// If the video hasn't started rendering within this many ms, skip it.
const VIDEO_START_TIMEOUT_MS = 8_000;

function WelcomeVideoPlayer({
  videoPath,
  posterUri,
  height,
  topInset,
  showSkip,
  onReady,
  onEnded,
}: WelcomeVideoPlayerProps) {
  const t = useT();
  const [isVideoReady, setIsVideoReady] = useState(false);
  const [paused, setPaused] = useState(false);
  const endedRef = useRef(false);

  const videoPlayer = useVideoPlayer(videoPath, (player) => {
    player.loop = false;
    player.muted = false;
  });

  useEffect(() => {
    let videoSub: { remove: () => void } | null = null;
    let statusSub: { remove: () => void } | null = null;
    // Safety: if video never starts rendering, move on.
    const startTimer = setTimeout(() => {
      console.warn('[Welcome] video start timeout — skipping');
      onEnded();
    }, VIDEO_START_TIMEOUT_MS);

    async function startPlayback() {
      await setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: false });

      videoSub = videoPlayer.addListener('playToEnd', () => {
        clearTimeout(startTimer);
        endedRef.current = true;
        setPaused(true);
        onEnded();
      });

      // Track readiness for poster removal + detect hard player errors.
      statusSub = videoPlayer.addListener('statusChange', (status) => {
        const s = status as any;
        if (s?.status === 'readyToPlay') {
          setIsVideoReady(true);
          clearTimeout(startTimer);
          onReady();
        } else if (s?.error || s?.status === 'error') {
          console.warn('[Welcome] video player error — skipping', status);
          clearTimeout(startTimer);
          onEnded();
        }
      });

      videoPlayer.play();
    }

    startPlayback().catch((err) => {
      console.warn('[Welcome] playback init failed:', err);
      clearTimeout(startTimer);
      onEnded();
    });

    return () => {
      clearTimeout(startTimer);
      if (videoSub) videoSub.remove();
      if (statusSub) statusSub.remove();
      try {
        if (videoPlayer?.playing) {
          videoPlayer.pause();
        }
      } catch {
        // no-op
      }
    };
  }, [onEnded, onReady, videoPlayer]);

  // Leaving the app pauses the video; it stays paused until the user taps play.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') return;
      try {
        if (videoPlayer.playing) videoPlayer.pause();
      } catch {
        // player already released
      }
      setPaused(true);
    });
    return () => sub.remove();
  }, [videoPlayer]);

  const togglePlayback = useCallback(() => {
    if (!paused) {
      videoPlayer.pause();
      setPaused(true);
      return;
    }
    if (endedRef.current) {
      endedRef.current = false;
      videoPlayer.replay();
    } else {
      videoPlayer.play();
    }
    setPaused(false);
  }, [paused, videoPlayer]);

  const skip = useCallback(() => {
    videoPlayer.pause();
    setPaused(true);
    onEnded();
  }, [onEnded, videoPlayer]);

  return (
    <View style={[styles.videoContainer, { height }]}>
      <VideoView
        player={videoPlayer}
        style={styles.video}
        contentFit="contain"
        nativeControls={false}
        allowsVideoFrameAnalysis={false}
      />
      {/* Poster overlay: sits above the video until the native engine has painted its first frame. */}
      {!isVideoReady && posterUri ? (
        <Image
          source={{ uri: posterUri }}
          style={styles.posterOverlay}
          resizeMode="contain"
        />
      ) : null}
      <Pressable
        style={styles.tapLayer}
        onPress={togglePlayback}
        accessibilityRole="button"
        accessibilityLabel={paused ? t('onboarding.playVideoA11y') : t('onboarding.pauseVideoA11y')}
      >
        {paused ? (
          <View style={styles.playButton}>
            <MaterialCommunityIcons name="play" size={ms(44)} color="#FFF" />
          </View>
        ) : null}
      </Pressable>
      {showSkip ? (
        <TouchableOpacity
          style={[styles.skipButton, { top: topInset + vs(12) }]}
          onPress={skip}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel={t('onboarding.skipVideoA11y')}
        >
          <Text style={styles.skipText}>{t('common.skip')}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const DOWNLOAD_TIMEOUT_MS = 8_000;
const MAX_VIDEO_WAIT_MS = 30_000; // outer safety net: 8s download + ~2s setup + 20s max play window
const MIN_VIDEO_BYTES = 16 * 1024; // same threshold as assetCacheService

export default function WelcomeScreen() {
  const t = useT();
  const insets = useSafeAreaInsets();
  const { height: screenHeight } = useWindowDimensions();
  const scrollRef = React.useRef<ScrollViewInstance>(null);
  const [videoDone, setVideoDone] = useState(false);
  const isOnline = useIsOnline();
  const [isPreparing, setIsPreparing] = useState(true);
  const [assetsReady, setAssetsReady] = useState(false);
  const [posterUri, setPosterUri] = useState<string | undefined>(undefined);
  const forceShowContinue = useCallback(() => setVideoDone(true), []);
  const maxWaitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Once the video plays, the safety net is no longer needed (and would skip a paused video).
  const handleVideoReady = useCallback(() => {
    if (maxWaitTimerRef.current) clearTimeout(maxWaitTimerRef.current);
    maxWaitTimerRef.current = null;
  }, []);

  const { videoPath } = useMemo(() => getWelcomeAssetPaths(), []);

  useEffect(() => {
    let mounted = true;
    // Safety net: no matter what happens, show Continue after MAX_VIDEO_WAIT_MS.
    const maxWaitTimer = setTimeout(() => {
      if (mounted) forceShowContinue();
    }, MAX_VIDEO_WAIT_MS);
    maxWaitTimerRef.current = maxWaitTimer;

    async function prepareAssets() {
      setIsPreparing(true);

      try {
        await Promise.race([
          downloadWelcomeAssets(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('download timeout')), DOWNLOAD_TIMEOUT_MS)
          ),
        ]);
      } catch (err) {
        console.warn('[Welcome] failed to sync welcome assets:', err);
      }

      const videoInfo = await FileSystem.getInfoAsync(videoPath);
      if (!mounted) return;

      const videoSize = videoInfo.exists && 'size' in videoInfo ? (videoInfo.size ?? 0) : 0;
      const isPlayable = videoInfo.exists && videoSize >= MIN_VIDEO_BYTES;

      if (!isPlayable) {
        setAssetsReady(false);
        setVideoDone(true);
        setIsPreparing(false);
        return;
      }

      setAssetsReady(true);
      setVideoDone(false);
      setIsPreparing(false);

      // Non-blocking: generate + cache the poster frame natively.
      // On return visits the JPEG is read straight from disk — no generation needed.
      getOrExtractMobilePoster(videoPath).then((uri) => {
        if (mounted && uri) setPosterUri(uri);
      }).catch(() => {});
    }

    prepareAssets().catch((err) => {
      console.warn('[Welcome] prepare failed:', err);
      setVideoDone(true);
      setIsPreparing(false);
    });

    return () => {
      mounted = false;
      clearTimeout(maxWaitTimer);
    };
  }, [videoPath, forceShowContinue]);

  useEffect(() => {
    if (!videoDone) return;

    const timer = setTimeout(() => {
      scrollRef.current?.scrollTo({ y: screenHeight, animated: true });
    }, 50);

    return () => clearTimeout(timer);
  }, [screenHeight, videoDone]);

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.scroll}
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={false}
      bounces={false}
    >
      {isPreparing ? (
        <View style={[styles.fallback, { height: screenHeight }]}>
          <ActivityIndicator size="large" color="#FFFFFF" />
          <Text style={styles.preparingText}>{t('onboarding.preparingVideo')}</Text>
        </View>
      ) : assetsReady ? (
        <WelcomeVideoPlayer
          videoPath={videoPath}
          posterUri={posterUri}
          height={screenHeight}
          topInset={insets.top}
          showSkip={!videoDone}
          onReady={handleVideoReady}
          onEnded={forceShowContinue}
        />
      ) : (
        <View style={[styles.fallback, { height: screenHeight }]}>
          <Text style={styles.fallbackEmoji}>🧑‍🏫</Text>
        </View>
      )}

      {videoDone ? (
        <Animated.View
          entering={FadeIn.duration(300)}
          style={[styles.buttonWrap, { paddingTop: vs(28), paddingBottom: vs(16) + insets.bottom }]}
        >
          <TouchableOpacity
            style={styles.button}
            onPress={() => router.replace('/onboarding/questionnaire' as never)}
            activeOpacity={0.85}
          >
            <Text style={styles.buttonText}>{t('onboarding.continueToQuestionnaire')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            disabled={!isOnline}
            accessibilityState={{ disabled: !isOnline }}
            onPress={() => { void requestParentalGate().then((passed) => { if (passed) router.replace('/profile'); }); }}
            style={{ paddingVertical: vs(18), opacity: isOnline ? 1 : 0.45 }}
          >
            <Text style={[styles.buttonText, { fontSize: fs(16) }]}>{t('onboarding.parentSignIn')}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => router.replace('/paywall')} style={{ paddingVertical: vs(12) }}>
            <Text style={[styles.buttonText, { fontSize: fs(16) }]}>{t('onboarding.restorePurchase')}</Text>
          </TouchableOpacity>
        </Animated.View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    backgroundColor: '#000',
  },
  scrollContent: {
    backgroundColor: '#000',
  },
  container: {
    flex: 1,
    backgroundColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoContainer: {
    width: '100%',
    height: '100%',
  },
  video: {
    ...StyleSheet.absoluteFill,
  },
  posterOverlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 10,
  },
  tapLayer: {
    ...StyleSheet.absoluteFill,
    zIndex: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playButton: {
    width: s(84),
    height: s(84),
    borderRadius: s(42),
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: s(4),
  },
  skipButton: {
    position: 'absolute',
    right: s(16),
    zIndex: 30,
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderRadius: ms(20),
    paddingHorizontal: s(16),
    paddingVertical: vs(8),
  },
  skipText: {
    color: '#FFF',
    fontSize: fs(15),
    fontWeight: '700',
  },
  fallback: {
    width: '100%',
    height: '100%',
    backgroundColor: '#111',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallbackEmoji: {
    fontSize: fs(72),
    color: '#FFF',
  },
  preparingText: {
    marginTop: vs(14),
    fontSize: fs(15),
    fontWeight: '600',
    color: '#FFF',
  },
  waitingSpacer: {
    height: vs(56),
  },
  buttonWrap: {
    ...contentColumn,
    width: '100%',
    paddingHorizontal: s(20),
  },
  button: {
    backgroundColor: colors.primary,
    borderRadius: ms(16),
    paddingVertical: vs(16),
    alignItems: 'center',
  },
  buttonText: {
    color: '#FFF',
    fontSize: fs(17),
    fontWeight: '800',
  },
});
