import { Prisma } from '@prisma/client';
import prisma from '../lib/prisma';
import AppError from '../errors/AppError';
import { hashPassword, verifyPassword } from '../lib/password';
import { signAccessToken } from '../lib/jwt';
import { frontendUrl } from '../lib/config';
import { safeError } from '../lib/logger';
import { hashToken, generateToken, REFRESH_TOKEN_TTL_MS, RESET_TOKEN_TTL_MS } from '../lib/token';
import { sendResetLink } from './mail.service';
import { toFullUser, userSelect } from './user.service';
import type { ChangePasswordInput, LoginInput, ForgotPasswordInput, ResetPasswordInput } from '../schemas/auth.schema';
import type { MicrosoftIdentity } from '../lib/microsoft';


// db: pass the transaction client (tx) to write inside a transaction, defaults to prisma
async function issueRefreshToken(userId: string, db: Prisma.TransactionClient = prisma) {
    const token = generateToken();
    await db.refreshToken.create({
        data: { userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS) },
    });

    return token; 
}

async function revokeAllRefreshTokens(userId: string, db: Prisma.TransactionClient = prisma) {
    await db.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
    });
}

// Taken first: without it, a refresh in progress could leave a live session behind a password reset
async function lockActiveUser(userId: string, tx: Prisma.TransactionClient) {
    const [user] = await tx.$queryRaw<{ passwordHash: string | null }[]>`
        SELECT password_hash AS "passwordHash" FROM users
        WHERE id = ${userId}::uuid AND deleted_at IS NULL FOR UPDATE`;
    return user;
}

async function invalidateResetLinks(userId: string, tx: Prisma.TransactionClient) {
    await tx.passwordResetToken.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: new Date() },
    });
}

//same error for every failure 
const invalidCredentials = () => 
    new AppError(401, 'UNAUTHENTICATED', 'Email ou mot de passe incorrect'); 

// 400, not 401: on a 401 the front refreshes the session and replays, so each attempt would count twice in changePasswordLimiter
const wrongCurrentPassword = () =>
    new AppError(400, 'VALIDATION_ERROR', 'Mot de passe actuel incorrect', [{ field: 'currentPassword', issue: 'incorrect' }]);

const noPasswordSet = () =>
    new AppError(400, 'VALIDATION_ERROR', "Ce compte n'a pas encore de mot de passe : utilisez « Mot de passe oublié » pour en définir un", [ { field: 'currentPassword', issue: 'not_set' }]);

const invalidSession = () => 
    new AppError(401, 'UNAUTHENTICATED', 'Session absente ou expirée');

// Same error for every case: the reason a link is refused is not disclosed
const invalidResetLink = () =>
    new AppError(400, 'VALIDATION_ERROR', 'Lien invalide ou expiré', [{ field: 'token', issue: 'invalid' }]);

//compare against when no usable hash exists
const dummyHash = hashPassword('dummy-password'); 

// POST /auth/login
export async function login({ email, password }: LoginInput) {
    const user = await prisma.user.findUnique({
        where: { email }, 
        select: { ...userSelect, passwordHash: true, deletedAt: true },
    }); 

    const hash = user && !user.deletedAt && user.passwordHash ? user.passwordHash : await dummyHash; //we hash the dummy if anything not going well
    const valid = await verifyPassword(password, hash); 

    if (!user || user.deletedAt || !user.passwordHash || !valid) throw invalidCredentials(); 

    // Taken out only to keep passwordHash out of the response (ignoreRestSiblings)
    const { passwordHash, deletedAt, ...profile } = user;
 
    return { 
        accessToken: signAccessToken({ id: user.id, role: user.role }), 
        refreshToken: await issueRefreshToken(user.id),
        user: toFullUser(profile), 
    }; 
}

const microsoftForbidden = () =>
    new AppError(403, 'FORBIDDEN', 'Aucun compte ne correspond à ce compte Microsoft');

const isMicrosoftIdTaken = (err: unknown) =>
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

// GET /auth/microsoft/callback: the identity was already checked by lib/microsoft.ts
export async function loginWithMicrosoft({ microsoftId, email }: MicrosoftIdentity) {
    const select = { ...userSelect, deletedAt: true, microsoftId: true };

    // Already linked: the Microsoft id decides, the email is not used any more
    let user = await prisma.user.findUnique({ where: { microsoftId }, select });

    if (!user) {
        user = await prisma.user.findUnique({ where: { email }, select });
        // Linked to another Microsoft account: never switch it silently
        if (!user || user.deletedAt || user.microsoftId) throw microsoftForbidden();

        try {
            // microsoftId: null in the filter: of two concurrent first sign-ins, only one links
            const linked = await prisma.user.updateMany({
                where: { id: user.id, microsoftId: null, deletedAt: null },
                data: { microsoftId },
            });
            if (linked.count !== 1) throw microsoftForbidden();
            user = { ...user, microsoftId };
        } catch (err) {
            if (isMicrosoftIdTaken(err)) throw microsoftForbidden();
            throw err;
        }
    }

    const { deletedAt, microsoftId: linkedId, ...profile } = user;
    if (deletedAt || linkedId !== microsoftId) throw microsoftForbidden();

    return {
        accessToken: signAccessToken({ id: user.id, role: user.role }),
        refreshToken: await issueRefreshToken(user.id),
        user: toFullUser(profile),
    };
}

// POST /auth/refresh
export async function refresh(refreshToken: unknown) {
    if (typeof refreshToken !== 'string') throw invalidSession(); 

    const row = await prisma.refreshToken.findUnique({
        where: { tokenHash: hashToken(refreshToken) }, 
        include: {
            user: {
                select: {
                    id: true, 
                    role: true, 
                    deletedAt: true
                }
            }
        }
    });

    if (!row || row.revokedAt || row.expiresAt < new Date() || row.user.deletedAt) throw invalidSession();

    // Revoke the old token and issue the new one as a single unit:
    // if the insert fails, PostgreSQL rolls the revocation back and the old token stays valid
    const newRefreshToken = await prisma.$transaction(async tx => {
        if (!(await lockActiveUser(row.user.id, tx))) throw invalidSession();

        // revokedAt: null in the filter: of two concurrent refreshes, only one gets count === 1
        const revoked = await tx.refreshToken.updateMany({
            where: { id: row.id, revokedAt: null },
            data: { revokedAt: new Date() }
        });

        if (revoked.count !== 1) throw invalidSession();

        return issueRefreshToken(row.user.id, tx);
    });

    return {
        accessToken: signAccessToken({ id: row.user.id, role: row.user.role }),
        refreshToken: newRefreshToken,
    };
}

// POST /auth/logout: never fails
export async function logout(refreshToken: unknown) {
    if (typeof refreshToken !== 'string') return; 

    await prisma.refreshToken.updateMany({
        where: { tokenHash: hashToken(refreshToken), revokedAt: null }, 
        data: { revokedAt: new Date() },
    }); 
} 

// GET /auth/me
export async function getMe(userId: string) {
    const user = await prisma.user.findUnique({
        where: { id: userId }, 
        select: { ...userSelect, deletedAt: true },
    }); 

    if (!user) throw invalidSession(); 

    const { deletedAt, ...profile } = user;

    if (deletedAt) throw invalidSession(); 

    return toFullUser(profile); 
}

// PUT /auth/password
export async function changePassword(userId: string, { currentPassword, newPassword }: ChangePasswordInput) {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { 
            passwordHash: true,
            deletedAt: true,
        }
    });

    if (!user || user.deletedAt) throw invalidSession();

    // Accounts without password hash (Microsoft-only) and creation link that has never been used
    if (!user.passwordHash) throw noPasswordSet();

    if (!(await verifyPassword(currentPassword, user.passwordHash))) throw wrongCurrentPassword();

    const passwordHash = await hashPassword(newPassword);

    return prisma.$transaction(async tx => {
        const locked = await lockActiveUser(userId, tx);
        if (!locked) throw invalidSession();
        // Changed since the check above: the password given is no longer the current one
        if (locked.passwordHash !== user.passwordHash) throw wrongCurrentPassword();

        await tx.user.update({
            where: { id: userId },
            data: { passwordHash }
        });

        // A link sent before the change must not set another password afterwards
        await invalidateResetLinks(userId, tx);

        await revokeAllRefreshTokens(userId, tx);

        const refreshToken = await issueRefreshToken(userId, tx);
        return { refreshToken };
    });
}

// POST /auth/password/forgot
export async function forgotPassword({ email }: ForgotPasswordInput) {
    const baseUrl = frontendUrl();

    const user = await prisma.user.findUnique({
        where: { email },
        select: {
            id: true,
            email: true,
            deletedAt: true,
        },
    });

    // Always 202, we do not disclose whether an account exists
    if (!user || user.deletedAt) return;

    const token = generateToken();

    const created = await prisma.$transaction(async tx => {
        // Without it, two concurrent requests would each leave a working link
        if (!(await lockActiveUser(user.id, tx))) return false;

        // Only the latest link works: any link still unused is invalidated
        await invalidateResetLinks(user.id, tx);

        await tx.passwordResetToken.create({
            data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS) },
        });
        return true;
    });
    if (!created) return;

    // The 202 is already sent: a mail failure must not throw, nobody would receive the error.
    // The user can request a new link through "forgot password"
    try {
        await sendResetLink(user.email, `${baseUrl}/reset-password?token=${token}`);
    } catch (err) {
        // Never log the link: it carries the token
        console.error(`[mail] Reset link not sent to user ${user.id}`, safeError(err));
    }
}

// POST /auth/password/reset
export async function resetPassword({ token, newPassword }: ResetPasswordInput) {
    const row = await prisma.passwordResetToken.findUnique({
        where: { tokenHash: hashToken(token) },
        include: {
            user: {
                select: {
                    deletedAt: true,
                }
            }
        }
    });

    if (!row || row.usedAt || row.expiresAt < new Date() || row.user.deletedAt) throw invalidResetLink();

    const passwordHash = await hashPassword(newPassword);

    await prisma.$transaction(async tx => {
        if (!(await lockActiveUser(row.userId, tx))) throw invalidResetLink();

        // usedAt: null in the filter: of two concurrent resets with the same link, only one gets count === 1
        const consumed = await tx.passwordResetToken.updateMany({
            // expiresAt again: the link may have expired during the hash
            where: { id: row.id, usedAt: null, expiresAt: { gt: new Date() } },
            data: { usedAt: new Date() },
        });

        if (consumed.count !== 1) throw invalidResetLink();

        // Any other link still open must not work once the password is changed
        await invalidateResetLinks(row.userId, tx);

        await tx.user.update({
            where: { id: row.userId },
            data: { passwordHash },
        });

        // Contract, section 3: a password reset closes every session
        await revokeAllRefreshTokens(row.userId, tx);
    });
}
