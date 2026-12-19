import { describe, expect, it } from 'vitest';
import {
  emailError,
  INVALID_EMAIL_MESSAGE,
  INVALID_PASSWORD_MESSAGE,
  newPasswordError,
} from '../../../src/lib/validation';

describe('emailError', () => {
  it('asks for the email when it is empty', () => {
    expect(emailError('')).toBe('Saisissez votre email.');
  });

  it.each(['lea.martin', 'lea@trinity', '@trinity.market', 'lea@@trinity.market', 'lea martin@trinity.market'])(
    'rejects %s',
    (email) => {
      expect(emailError(email)).toBe(INVALID_EMAIL_MESSAGE);
    },
  );

  it.each(['lea.martin@trinity.market', 'lea+test@mail.trinity.market'])('accepts %s', (email) => {
    expect(emailError(email)).toBeUndefined();
  });
});

describe('newPasswordError', () => {
  it.each([0, 11, 129])('rejects %i characters', (length) => {
    expect(newPasswordError('a'.repeat(length))).toBe(INVALID_PASSWORD_MESSAGE);
  });

  it.each([12, 128])('accepts %i characters', (length) => {
    expect(newPasswordError('a'.repeat(length))).toBeUndefined();
  });

  it('tells the accepted length', () => {
    expect(INVALID_PASSWORD_MESSAGE).toBe('Saisissez entre 12 et 128 caractères.');
  });
});
