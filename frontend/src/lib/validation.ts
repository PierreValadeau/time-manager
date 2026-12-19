// Loose check, the backend has the final word
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Same bounds as the backend (contract, section 3)
const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_LENGTH = 128;

// Exported to show the same text when the backend refuses the value (400)
export const INVALID_EMAIL_MESSAGE = 'Saisissez un email valide, par exemple prenom.nom@trinity.market.';
export const INVALID_PASSWORD_MESSAGE = `Saisissez entre ${PASSWORD_MIN_LENGTH} et ${PASSWORD_MAX_LENGTH} caractères.`;

// Error message for an email field, undefined when the email looks valid
export function emailError(email: string): string | undefined {
  if (!email) return 'Saisissez votre email.';
  if (!EMAIL_PATTERN.test(email)) return INVALID_EMAIL_MESSAGE;
  return undefined;
}

// Error message for a new password, undefined when its length is accepted
export function newPasswordError(password: string): string | undefined {
  const valid = password.length >= PASSWORD_MIN_LENGTH && password.length <= PASSWORD_MAX_LENGTH;
  return valid ? undefined : INVALID_PASSWORD_MESSAGE;
}
