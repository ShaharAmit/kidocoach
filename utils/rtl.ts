import { I18nManager } from 'react-native';

// The layout direction only changes with an app restart (services/language.ts), so these are
// constants. React Native mirrors rows, margins and left/right itself; glyphs are not mirrored.
export const IS_RTL = I18nManager.isRTL;
/** "Go deeper" disclosure chevron. */
export const FORWARD_CHEVRON = IS_RTL ? '‹' : '›';
export const BACK_CHEVRON = IS_RTL ? '›' : '‹';
