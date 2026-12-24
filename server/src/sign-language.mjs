// Sign language in the room, off unless SIGN_LANGUAGE is set. A 3D avatar joins as one more participant and signs what
// people say in English. Guide: https://mediasfu.com/docs/usage/sign-assist/
//
//   asl        the avatar signs in American Sign Language
//   bsl        the avatar signs in British Sign Language
const CHOICES = ['asl', 'bsl'];

export function signLanguageSetting(value = '') {
  const choice = value.trim().toLowerCase();
  if (!choice) return null;
  if (!CHOICES.includes(choice)) throw new Error(`SIGN_LANGUAGE must be ${CHOICES.join(', ')} or empty.`);
  return choice;
}

/** The signAssist field for the room request. */
export function signAssist(choice) {
  return { signLanguage: choice === 'bsl' ? 'bfi' : 'ase', signers: [], avatar: true };
}

/** Why MediaSFU refused the avatar, in plain words. Null when the refusal is about something else. */
export function signLanguageProblem(code) {
  switch (code) {
    case 'SIGN_ASSIST_NOT_ENABLED':
      return 'Sign language is not turned on for your MediaSFU account yet. Ask support@mediasfu.com to turn it on.';
    case 'SIGN_ASSIST_PRODUCTION_ONLY':
    case 'SIGN_ASSIST_KEY_NOT_ALLOWED':
      return 'Sign language needs the production API key of your account. A sandbox key cannot use it.';
    case 'SIGN_ASSIST_SUBSCRIPTION_REQUIRED':
      return 'Sign language needs a paid MediaSFU plan.';
    case 'SIGN_CREDITS_REQUIRED':
      return 'Sign language needs sign credit. Add it in the MediaSFU dashboard under Balance, Sign assist.';
    default:
      return String(code ?? '').startsWith('SIGN_') ? 'The signing avatar is not available right now. Try again, or go on without it.' : null;
  }
}
