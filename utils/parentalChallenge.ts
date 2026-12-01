/**
 * Parental-gate questions, spelled out in words so pre-readers can't pattern-match digits.
 * The everyday gate asks a times-table question; PIN recovery asks harder ones, so "Forgot PIN?"
 * never makes the PIN weaker than the plain math gate.
 */

import { getLanguage, t, type Language } from '../i18n';

export interface ParentalChallenge {
  question: string;
  answer: number;
}

const ONES_EN = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS_EN = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

// 0–29 are single words in Spanish.
const ONES_ES = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve',
  'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve',
  'veinte', 'veintiuno', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete',
  'veintiocho', 'veintinueve'];
const TENS_ES = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];

// Feminine forms: the ones used for counting and arithmetic.
const ONES_HE = ['אפס', 'אחת', 'שתיים', 'שלוש', 'ארבע', 'חמש', 'שש', 'שבע', 'שמונה', 'תשע',
  'עשר', 'אחת עשרה', 'שתים עשרה', 'שלוש עשרה', 'ארבע עשרה', 'חמש עשרה', 'שש עשרה', 'שבע עשרה', 'שמונה עשרה',
  'תשע עשרה'];
const TENS_HE = ['', '', 'עשרים', 'שלושים', 'ארבעים', 'חמישים', 'שישים', 'שבעים', 'שמונים', 'תשעים'];

/** Words for 0–99 in the given language (English by default). */
export function numberToWords(value: number, language: Language = 'en'): string {
  if (!Number.isInteger(value) || value < 0 || value > 99) throw new RangeError(`Unsupported number: ${value}`);
  const tens = Math.floor(value / 10);
  const ones = value % 10;
  switch (language) {
    case 'es':
      if (value < 30) return ONES_ES[value];
      return ones === 0 ? TENS_ES[tens] : `${TENS_ES[tens]} y ${ONES_ES[ones]}`;
    case 'he':
      if (value < 20) return ONES_HE[value];
      return ones === 0 ? TENS_HE[tens] : `${TENS_HE[tens]} ו${ONES_HE[ones]}`;
    default:
      if (value < 20) return ONES_EN[value];
      return ones === 0 ? TENS_EN[tens] : `${TENS_EN[tens]}-${ONES_EN[ones]}`;
  }
}

function question(a: number, b: number): string {
  const language = getLanguage();
  return t('services.challengeQuestion', { a: numberToWords(a, language), b: numberToWords(b, language) });
}

function randomInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

/** Everyday gate: single-digit times table (answers 18–81). */
export function newGateChallenge(): ParentalChallenge {
  const a = randomInt(3, 9);
  const b = randomInt(6, 9);
  return { question: question(a, b), answer: a * b };
}

/** PIN recovery: two-digit (not a round ten) times a single digit (answers 126–441). */
export function newRecoveryChallenge(): ParentalChallenge {
  let a = randomInt(21, 49);
  if (a % 10 === 0) a += 1;
  const b = randomInt(6, 9);
  return { question: question(a, b), answer: a * b };
}
