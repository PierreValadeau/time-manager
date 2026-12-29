// A Prisma message quotes the query values (emails, password hashes): only its code is kept
export function safeError(err: unknown): string {
  if (!(err instanceof Error)) return 'Unknown error';
  const { name, message, stack = '' } = err;
  const { code = 'no code' } = err as { code?: string };
  const frames = stack.split('\n').filter(line => /^\s+at /.test(line));
  return [`${name}: ${name.startsWith('PrismaClient') ? code : message}`, ...frames].join('\n');
}
