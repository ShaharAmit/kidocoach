export const profile = {
  // Header card
  offline: 'Connect to the internet to manage your account.',
  title: 'Parent profile',
  titleForChild: "{name}'s parent profile",
  connectedAccount: 'Connected parent account',
  guestFamily: 'Guest family on this device',
  intro: "Connect an account to keep your children's setup and routines across devices, and to use one subscription on both iPhone/iPad and Android: sign in with the same account on each device. Purchase restoration only confirms paid access; it does not recover your family or identify your account.",

  // Linked account
  backUp: 'Back up current setup',
  backUpDoneTitle: 'Setup saved',
  backUpDoneBody: 'Your complete questionnaire is backed up to this account.',
  signOut: 'Sign out',
  signOutConfirmTitle: 'Sign out?',
  signOutConfirmBody: 'Your linked family stays saved online. Its setup and routine reminders will be removed from this device. Signing out does not cancel your subscription.',

  // Guest: register / sign in
  modeRegister: 'Register / connect',
  signIn: 'Sign in',
  emailPlaceholder: 'Parent email',
  passwordPlaceholder: 'Password',
  registerWithEmail: 'Register with email',
  signInWithEmail: 'Sign in with email',
  continueWithApple: 'Continue with Apple',
  signInWithApple: 'Sign in with Apple',
  connectWithGoogle: 'Connect with Google',
  signInWithGoogle: 'Sign in with Google',
  resetPassword: 'Reset email password',
  resetPasswordSentTitle: 'Check your email',
  resetPasswordSentBody: 'If an account exists for this email, you will receive password reset instructions.',
  connectedTitle: 'Account connected',
  connectedByEmailBody: 'Your current family and routines are now connected to this parent account.',
  connectedByProviderBody: 'Use this sign-in on another device to recover your saved family and routines.',
  switchFamilyTitle: 'Switch family accounts?',
  switchFamilyBody: "Signing in loads that account's saved family instead of this device's setup. To keep the current setup, register or connect this guest account instead. Accounts are not merged.",
  setUpChildTitle: 'Set up your child',
  setUpChildBody: 'This account has no complete saved questionnaire. Your purchase access is unchanged; you will not need to buy an active subscription again.',

  // Errors
  errorPermissionDenied: 'Could not access this family. Deploy the account-scoped Firestore rules and try again.',
  errorUnavailable: 'Could not recover or back up your family. Check your connection and try again.',
  errorDeleteFailed: 'Could not delete your account. Check your connection and try again.',

  // Delete account
  deleteAccount: 'Delete account',
  deleteAccountHint: "Permanently remove your family's data from KidoCoach servers and this device.",
  deleteGate: 'Deleting the account is permanent.',
  subscriptionSettingsGate: 'This opens your store subscription settings.',
  deleteConfirmTitle: 'Delete account permanently?',
  deleteConfirmManyLinked: "This deletes every child's ({names}) setup, routines, stars and your parent account from our servers and this device.",
  deleteConfirmManyGuest: "This deletes every child's ({names}) setup, routines, stars and this guest family from our servers and this device.",
  deleteConfirmOneLinked: "This deletes {name}'s setup, routines, stars and your parent account from our servers and this device.",
  deleteConfirmOneGuest: "This deletes {name}'s setup, routines, stars and this guest family from our servers and this device.",
  deleteConfirmNoneLinked: 'This deletes your setup, routines, stars and your parent account from our servers and this device.',
  deleteConfirmNoneGuest: 'This deletes your setup, routines, stars and this guest family from our servers and this device.',
  deleteConfirmRest: 'It cannot be undone.\n\nDeleting does not cancel an App Store or Google Play subscription — cancel it in your store subscription settings first.',
  manageSubscription: 'Manage subscription',
};
