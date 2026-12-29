import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { safeError } from '../../../src/lib/logger';

const clientVersion = Prisma.prismaVersion.client;
const LEAK = 'leak@example.com';

describe('safeError', () => {
  it('keeps the message and the stack of an ordinary error, not its cause', () => {
    const text = safeError(new TypeError('x is not a function', { cause: new Error(LEAK) }));
    expect(text).toContain('TypeError: x is not a function');
    expect(text).toContain('logger.test.ts');
    expect(text).not.toContain(LEAK);
  });

  it.each([
    ['PrismaClientValidationError: no code', new Prisma.PrismaClientValidationError(`email: "${LEAK}"`, { clientVersion })],
    ['PrismaClientKnownRequestError: P2002', new Prisma.PrismaClientKnownRequestError(`\nKey (email)=(${LEAK})`, { code: 'P2002', clientVersion })],
  ])('keeps the name, code and stack of a %s, not its message', (title, err) => {
    const text = safeError(err);
    expect(text).toContain(title);
    expect(text).toContain('logger.test.ts');
    expect(text).not.toContain(LEAK);
  });

  it('never prints a thrown value that is not an error', () => {
    expect(safeError({ email: LEAK })).toBe('Unknown error');
  });
});
