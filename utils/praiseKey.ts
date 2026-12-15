/**
 * Cache keys of the personalized praise clips. MUST stay identical to PRAISE_VERSION,
 * PRAISE_CLIP_COUNT and buildPraiseAudioKey in functions/src/praiseModel.ts.
 */
export const PRAISE_VERSION = 1;
export const PRAISE_CLIP_COUNT = 4;

/** `nameToken` is `normalizeNameToken(name)` (utils/nameToken.ts). */
export function buildPraiseAudioKey(
  index: number,
  nameToken: string,
  tone: string,
  voice: string,
  lang?: string
): string {
  const versionSuffix = PRAISE_VERSION > 1 ? `_v${PRAISE_VERSION}` : '';
  const languageSuffix = lang && lang !== 'en' ? `_${lang}` : '';
  return `praise${index}_${nameToken}_${tone}_${voice}${versionSuffix}${languageSuffix}`;
}
