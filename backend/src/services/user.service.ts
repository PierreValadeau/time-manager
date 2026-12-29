import { Prisma, type UserRole } from '@prisma/client';
import AppError from '../errors/AppError';
import { escapeLike } from '../lib/escapeLike';
import { frontendUrl } from '../lib/config';
import { safeError } from '../lib/logger';
import prisma from '../lib/prisma';
import { SETUP_TOKEN_TTL_MS, generateToken, hashToken } from '../lib/token';
import type { CreateUserInput, ListUsersQuery, UpdateUserInput } from '../schemas/user.schema';
import { sendSetupLink } from './mail.service';
import {
  isManagerOfEmployee,
  isSelf,
  managedTeamIds,
  resolveUserId,
  type Caller,
} from './scope.service';

// Roles each caller may assign (contract, section 2); admin is never assignable
const CREATABLE_ROLES: Record<UserRole, UserRole[]> = {
  admin: ['employee', 'manager'],
  manager: ['employee'],
  employee: [],
};

const forbidden = () => new AppError(403, 'FORBIDDEN', 'Droits insuffisants pour cette action');

// P2002 on the email column (tokenHash is unique too)
const isEmailTaken = (err: unknown) => {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') return false;
  const target = err.meta?.target;
  const fields = Array.isArray(target) ? target : [target];
  return fields.some(field => String(field).includes('email'));
};

// P2025: the row to update no longer matches the where (deleted or anonymized meanwhile)
const isRecordNotFound = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025';

export const userSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  phoneNumber: true,
  role: true,
  createdAt: true,
  updatedAt: true,
  memberships: { select: { team: { select: { id: true, name: true } } } },
} satisfies Prisma.UserSelect;

type UserRecord = Prisma.UserGetPayload<{ select: typeof userSelect }>;

// Full profile (contract, section 4)
export const toFullUser = ({ memberships, ...user }: UserRecord) => ({
  ...user,
  teams: memberships.map(membership => membership.team),
});

// Reduced profile, for users outside the manager's teams
export const toReducedUser = ({ id, firstName, lastName, role }: UserRecord) => ({
  id,
  firstName,
  lastName,
  role,
});

export async function createUser(actor: Caller, input: CreateUserInput) {
  if (!CREATABLE_ROLES[actor.role].includes(input.role)) {
    throw new AppError(
      403,
      'FORBIDDEN',
      `Vous ne pouvez pas créer un utilisateur de rôle ${input.role}`
    );
  }

  const baseUrl = frontendUrl();

  // The raw token is only sent in the link; the database keeps its SHA-256 hash.
  // The link is single-use (used_at, see /auth/password/reset)
  const token = generateToken();
  const tokenHash = hashToken(token);

  let user: UserRecord;
  try {
    // Nested write: the user and the token are created in the same transaction
    user = await prisma.user.create({
      data: {
        ...input,
        passwordResetTokens: {
          create: { tokenHash, expiresAt: new Date(Date.now() + SETUP_TOKEN_TTL_MS) },
        },
      },
      select: userSelect,
    });
  } catch (err) {
    if (isEmailTaken(err)) {
      throw new AppError(409, 'CONFLICT', 'Un utilisateur avec cet email existe déjà');
    }
    throw err;
  }

  // The user exists now: a mail failure must not turn into a 500 (a retry would hit a 409).
  // The user can still get a new link through "forgot password"
  try {
    await sendSetupLink(user.email, `${baseUrl}/reset-password?token=${token}`);
  } catch (err) {
    // Never log the link: it carries the token
    console.error(`[mail] Setup link not sent to user ${user.id}`, safeError(err));
  }

  // A new user belongs to no team yet, so a manager only gets the reduced profile
  return actor.role === 'admin' ? toFullUser(user) : toReducedUser(user);
}

// GET /users filters
function userListWhere(
  actor: Caller,
  { search, role, teamId }: ListUsersQuery
): Prisma.UserWhereInput {
  const where: Prisma.UserWhereInput = { deletedAt: null };

  if (role) {
    where.role = role;
  }

  if (teamId) {
    where.memberships = { some: { teamId } };
  }

  if (search) {
    const pattern = escapeLike(search);
    const searchFields: Prisma.UserWhereInput[] = [
      { firstName: { contains: pattern, mode: 'insensitive' } },
      { lastName: { contains: pattern, mode: 'insensitive' } },
    ];

    // Email is hidden from managers outside their teams: searching it would leak it
    if (actor.role === 'admin')
      searchFields.push({ email: { contains: pattern, mode: 'insensitive' } });

    where.OR = searchFields;
  }

  return where;
}

// GET /users
export async function listUsers(actor: Caller, query: ListUsersQuery) {
  const { page, limit } = query;
  const where = userListWhere(actor, query);
  const skip = (page - 1) * limit;

  const [rows, total, teamIds] = await Promise.all([
    prisma.user.findMany({
      where,
      select: userSelect,
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
      skip,
      take: limit,
    }),
    prisma.user.count({ where }),
    managedTeamIds(actor),
  ]);

  // Full profile for the admin, self and members of the caller's teams (KAN-21)
  const isInScope = (user: UserRecord) =>
    actor.role === 'admin' ||
    isSelf(actor, user.id) ||
    user.memberships.some(membership => teamIds.has(membership.team.id));

  return {
    data: rows.map(user => (isInScope(user) ? toFullUser(user) : toReducedUser(user))),
    meta: { page, limit, total },
  };
}

// GET /users/:id: the full profile for self, a manager of the user and the admin
// the reduced one for any other manager (contract, section 4)
export async function getUser(actor: Caller, id: string) {
  const userId = resolveUserId(actor, id);
  const self = isSelf(actor, userId);

  // An employee only reads their own account; refused before the lookup, so the answer never reveals whether it exists
  if (!self && actor.role === 'employee') throw forbidden();

  // Anonymized accounts no longer exist for the API (contract, section 4)
  const user = await prisma.user.findUnique({
    where: { id: userId, deletedAt: null },
    select: userSelect,
  });
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Utilisateur introuvable');

  // isManagerOfEmployee is also true for the admin
  const fullProfile = self || (await isManagerOfEmployee(actor, userId));
  return fullProfile ? toFullUser(user) : toReducedUser(user);
}

// PUT /users/:id: self, manager of the employee or the admin
export async function updateUser(actor: Caller, id: string, input: UpdateUserInput) {
  const userId = resolveUserId(actor, id);
  const self = isSelf(actor, userId);

  // An employee only edits their own account; refused before the lookup, so the answer never reveals whether it exists
  if (!self && actor.role === 'employee') throw forbidden();

  // Anonymized accounts no longer exist for the API (contract, section 4)
  const user = await prisma.user.findUnique({
    where: { id: userId, deletedAt: null },
    select: { role: true },
  });
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Utilisateur introuvable');

  if (!self && actor.role !== 'admin') {
    // A manager only edits employees: whitelist, so any other role is refused by default
    if (user.role !== 'employee') throw forbidden();
    if (!(await isManagerOfEmployee(actor, userId))) throw forbidden();
  }

  // An unchanged role is accepted from anyone, so a client can send back the whole profile
  const roleChanges = input.role !== undefined && input.role !== user.role;
  if (roleChanges && actor.role !== 'admin') throw forbidden();
  // Nobody becomes admin through the API (KAN-22): same answer as POST /users with role admin
  if (roleChanges && input.role === 'admin') {
    throw new AppError(400, 'VALIDATION_ERROR', 'Le rôle admin ne peut pas être attribué', [
      { field: 'role', issue: 'invalid' },
    ]);
  }
  // The admin account keeps its role, even when the admin asks: it is the only account that manages roles
  if (roleChanges && user.role === 'admin') throw forbidden();

  const write = (client: Prisma.TransactionClient) =>
    client.user.update({
      // deletedAt repeated here: an account anonymized since the lookup must not get its data back
      where: { id: userId, deletedAt: null },
      data: input,
      select: userSelect,
    });

  let updatedUser: UserRecord;
  try {
    // A demoted manager would leave their teams with a manager isTeamManager refuses: same rule as DELETE
    updatedUser =
      roleChanges && user.role === 'manager'
        ? await prisma.$transaction(async tx => {
            // FOR UPDATE waits for a team write in progress on this account (FK lock), so the count sees it
            const [locked] = await tx.$queryRaw<{ id: string }[]>`
              SELECT id FROM users WHERE id = ${userId}::uuid AND deleted_at IS NULL FOR UPDATE`;
            if (!locked) throw new AppError(404, 'NOT_FOUND', 'Utilisateur introuvable');
            if ((await tx.team.count({ where: { managerId: userId } })) > 0) {
              throw new AppError(
                409,
                'CONFLICT',
                "Ce compte gère encore une équipe : elle doit d'abord être réattribuée",
                [{ field: 'role', issue: 'manages_team' }],
              );
            }
            return write(tx);
          })
        : await write(prisma);
  } catch (err) {
    if (isEmailTaken(err)) {
      throw new AppError(409, 'CONFLICT', 'Un utilisateur avec cet email existe déjà');
    }
    if (isRecordNotFound(err)) {
      throw new AppError(404, 'NOT_FOUND', 'Utilisateur introuvable');
    }
    throw err;
  }

  return toFullUser(updatedUser);
}

// .invalid is reserved (RFC 2606): no mail can ever reach it, and the id keeps it unique
const anonymizedEmail = (userId: string) => `deleted-${userId}@anonymized.invalid`;

// DELETE /users/:id: anonymization, the clock sessions are kept
export async function anonymizeUser(actor: Caller, id: string): Promise<void> {
  const userId = resolveUserId(actor, id);
  const self = isSelf(actor, userId);

  if (!self && actor.role === 'employee') throw forbidden();

  const user = await prisma.user.findUnique({
    where: { id: userId, deletedAt: null },
    select: { role: true },
  });
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Utilisateur introuvable');

  // The admin account is the only one that manages roles: it can never be removed, not even by itself
  if (user.role === 'admin') throw forbidden();

  if (!self && actor.role !== 'admin') {
    // Only the admin anonymizes a manager
    if (user.role !== 'employee') throw forbidden();
    if (!(await isManagerOfEmployee(actor, userId))) throw forbidden();
  }

  const now = new Date();
  // All or nothing: a half-done anonymization must not leave a membership or a live token
  await prisma.$transaction(async tx => {
    // FOR UPDATE waits for a team write in progress on this account (FK lock), so the count sees it
    const [locked] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM users WHERE id = ${userId}::uuid AND deleted_at IS NULL FOR UPDATE`;
    if (!locked) throw new AppError(404, 'NOT_FOUND', 'Utilisateur introuvable');

    // Checked before any write, so a refusal changes nothing
    const managedTeams = await tx.team.count({ where: { managerId: userId } });
    if (managedTeams > 0) {
      throw new AppError(409, 'CONFLICT', "Ce compte gère encore une équipe : elle doit d'abord être réattribuée");
    }

    await tx.user.update({
      where: { id: userId },
      data: {
        firstName: 'Utilisateur',
        lastName: 'supprimé',
        email: anonymizedEmail(userId),
        phoneNumber: null,
        passwordHash: null,
        microsoftId: null,
        deletedAt: now,
      },
      select: { id: true },
    });
    await tx.teamMember.deleteMany({ where: { userId } });
    // Nobody could decide on them any more; decided leave stays, like the clocks
    await tx.leave.deleteMany({ where: { userId, status: 'pending' } });
    await tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
    await tx.passwordResetToken.deleteMany({ where: { userId } });
  });
}
