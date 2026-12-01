export const parentGate = {
  // Gate
  title: 'Parents only',
  defaultReason: 'Ask a grown-up to continue.',
  enterPin: 'Enter your parent PIN',
  lockedOut_one: 'Too many wrong tries. Try again in {seconds}s.',
  lockedOut_other: 'Too many wrong tries. Try again in {seconds}s.',
  wrongPin_one: 'Wrong PIN. {count} try left.',
  wrongPin_other: 'Wrong PIN. {count} tries left.',
  wrongAnswer: 'That is not right. Please try the new question.',
  answerA11y: 'Answer',

  // "Forgot PIN?" recovery
  forgotPin: 'Forgot PIN?',
  resetTitle: 'Reset parent PIN',
  recoverIntro_one: 'To keep kids out, a PIN reset takes a moment. Next you will answer {count} harder question, then choose a new PIN.',
  recoverIntro_other: 'To keep kids out, a PIN reset takes a moment. Next you will answer {count} harder questions in a row, then choose a new PIN.',
  recoverWait_one: 'Reset unlocks in {seconds}s',
  recoverWait_other: 'Reset unlocks in {seconds}s',
  recoverReady: 'Ready when you are.',
  recoverProgress: 'Question {current} of {total}',
  recoverWrongAnswer: 'That is not right. Please start again with the new question.',
  newPinSaveFailed: 'Could not save the new PIN. Please try again.',
  newPinNotBackedUp: 'We could not back up the new PIN to your account. It still works on this device.',

  // Lock setup
  setupTitle: 'Parent lock',
  setupSubtitle: 'Choose how grown-ups unlock settings, purchases, and routine changes. You can change this later in Settings.',
  optionPinBody: 'Quick and private. Saved on this device and backed up to your account.',
  optionMathBody: 'A multiplication question written in words. No setup needed.',
  choosePin: 'Choose a {length}-digit PIN',
  confirmPin: 'Enter the PIN again',
  pinAdvice: 'Avoid a PIN your child might guess, like a birthday.',
  pinMismatch: 'The PINs did not match. Please choose a PIN again.',
  savedOnDeviceTitle: 'Saved on this device',
  lockNotBackedUp: 'We could not back up the parent lock to your account. It still works on this device.',
  saveFailedTitle: 'Save failed',
  saveFailedBody: 'Could not save the parent lock. Please try again.',

  // PIN pad
  pinProgressA11y: '{entered} of {total} digits entered',
};
