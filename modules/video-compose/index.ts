import { Platform } from 'react-native';
import { requireNativeModule } from 'expo';

export type ComposeActivityVideoOptions = {
  part1Uri: string;
  part2Uri: string;
  greetingUri: string;
  /** Freeze-frame of Part 1's last frame, appended when the greeting outlasts the clip. */
  holdMs: number;
};

export type ComposeActivityVideoResult = {
  outputPath: string;
  /** Milliseconds. */
  duration: number;
  /** Part 1 span (clip + hold) in the output, in milliseconds. */
  part1DurationMs: number;
};

type VideoComposeNative = {
  composeActivityVideo(options: ComposeActivityVideoOptions): Promise<ComposeActivityVideoResult>;
  probe(uri: string): Promise<{ durationMs: number; width: number; height: number }>;
  verifyFrames(uri: string, timesMs: number[]): Promise<void>;
};

let native: VideoComposeNative | null = null;

/** Android-only Media3 Transformer bridge (ADR-030). Throws on other platforms. */
export function getVideoCompose(): VideoComposeNative {
  if (Platform.OS !== 'android') throw new Error('VideoCompose is Android-only');
  native ??= requireNativeModule<VideoComposeNative>('VideoCompose');
  return native;
}
