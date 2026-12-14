import type { RequestHandler } from "express";
import AppError from '../errors/AppError';
import crypto from 'node:crypto';
import {
    login, refresh, logout, getMe, loginWithMicrosoft, changePassword, forgotPassword, resetPassword,
} from '../services/auth.service';
import { ACCESS_TOKEN_COOKIE } from "../lib/jwt";
import {
    MICROSOFT_LOGIN_COOKIE, REFRESH_TOKEN_COOKIE, accessCookieOptions, clearAccessCookieOptions,
    clearMicrosoftLoginCookieOptions, clearRefreshCookieOptions, microsoftLoginCookieOptions, refreshCookieOptions,
} from "../lib/cookie";
import { frontendUrl } from '../lib/config';
import {
    MicrosoftAuthError, authorizeUrl, exchangeCode, microsoftConfig, newLoginAttempt, type MicrosoftLoginAttempt,
} from '../lib/microsoft';

//POST /auth/login
export const loginHandler: RequestHandler = async (req, res) => {
    const { accessToken, refreshToken, user } = await login(req.body); 
    res.cookie(ACCESS_TOKEN_COOKIE, accessToken, accessCookieOptions); 
    res.cookie(REFRESH_TOKEN_COOKIE, refreshToken, refreshCookieOptions); 

    res.status(200).json(user); 
}

// POST /auth/refresh
export const refreshHandler: RequestHandler = async (req, res) => {
    const { accessToken, refreshToken } = await refresh(req.cookies?.[REFRESH_TOKEN_COOKIE]); 
    res.cookie(ACCESS_TOKEN_COOKIE, accessToken, accessCookieOptions); 
    res.cookie(REFRESH_TOKEN_COOKIE, refreshToken, refreshCookieOptions); 

    res.sendStatus(204); 
}

// POST /auth/logout
export const logoutHandler: RequestHandler = async (req, res) => {
    await logout(req.cookies?.[REFRESH_TOKEN_COOKIE]); 
    res.clearCookie(ACCESS_TOKEN_COOKIE, clearAccessCookieOptions); 
    res.clearCookie(REFRESH_TOKEN_COOKIE, clearRefreshCookieOptions);

    res.sendStatus(204);
}

// GET /auth/me
export const meHandler: RequestHandler = async (req, res) => {
    // Mounted after authenticate: fail closed if it is ever missing
    if (!req.user) {
        throw new AppError(401, 'UNAUTHENTICATED', 'Session absente ou expirée');
    }
    res.status(200).json(await getMe(req.user.id));
}

// PUT /auth/password
export const changePasswordHandler: RequestHandler = async (req, res) => {
    if (!req.user) {
        throw new AppError(401, 'UNAUTHENTICATED', 'Session absente ou expirée');
    }
    const { refreshToken } = await changePassword(req.user.id, req.body);
    res.cookie(REFRESH_TOKEN_COOKIE, refreshToken, refreshCookieOptions);

    res.sendStatus(204);
}

// POST /auth/password/forgot
export const forgotPasswordHandler: RequestHandler = (req, res) => {
    // Reply before any work: the response time must not reveal whether the account exists
    res.status(202).end();
    forgotPassword(req.body).catch(err => console.error('[auth] Forgot password failed', err));
}

// POST /auth/password/reset
export const resetPasswordHandler: RequestHandler = async (req, res) => {
    await resetPassword(req.body);
    res.sendStatus(204);
}

// Must match MICROSOFT_ERROR_MESSAGES in frontend/src/auth/microsoft-errors.ts
export const MICROSOFT_LOGIN_ERRORS = {
    unknownAccount: 'microsoft_compte_inconnu',
    cancelled: 'microsoft_annule',
    failed: 'microsoft',
} as const;

type MicrosoftLoginError = (typeof MICROSOFT_LOGIN_ERRORS)[keyof typeof MICROSOFT_LOGIN_ERRORS];

const loginPageUrl = (error: MicrosoftLoginError) =>
    `${frontendUrl()}/connexion?erreur=${encodeURIComponent(error)}`;

// base64url values joined by '.', which base64url never contains
const serializeAttempt = ({ state, nonce, codeVerifier }: MicrosoftLoginAttempt) =>
    [state, nonce, codeVerifier].join('.');

function parseAttempt(value: unknown): MicrosoftLoginAttempt | null {
    if (typeof value !== 'string') return null;
    const [state, nonce, codeVerifier, ...rest] = value.split('.');
    if (!state || !nonce || !codeVerifier || rest.length > 0) return null;
    return { state, nonce, codeVerifier };
}

// Constant time, so the state cannot be guessed byte by byte
function sameState(expected: string, received: unknown): boolean {
    if (typeof received !== 'string') return false;
    const a = Buffer.from(expected);
    const b = Buffer.from(received);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// GET /auth/microsoft
export const microsoftStartHandler: RequestHandler = (_req, res) => {
    let url: string;
    const attempt = newLoginAttempt();
    try {
        url = authorizeUrl(microsoftConfig(), attempt);
    } catch (err) {
        console.error('[auth/microsoft]', (err as Error).message);
        res.redirect(302, loginPageUrl(MICROSOFT_LOGIN_ERRORS.failed));
        return;
    }
    res.cookie(MICROSOFT_LOGIN_COOKIE, serializeAttempt(attempt), microsoftLoginCookieOptions);
    res.redirect(302, url);
};

// GET /auth/microsoft/callback
export const microsoftCallbackHandler: RequestHandler = async (req, res) => {
    const attempt = parseAttempt(req.cookies?.[MICROSOFT_LOGIN_COOKIE]);
    // One attempt per cookie: a replayed callback finds nothing
    res.clearCookie(MICROSOFT_LOGIN_COOKIE, clearMicrosoftLoginCookieOptions);

    const { code, state, error } = req.query;
    if (!attempt || !sameState(attempt.state, state)) {
        res.redirect(302, loginPageUrl(MICROSOFT_LOGIN_ERRORS.failed));
        return;
    }
    // The user closed the consent or account picker on Microsoft's side
    if (error === 'access_denied') {
        res.redirect(302, loginPageUrl(MICROSOFT_LOGIN_ERRORS.cancelled));
        return;
    }
    if (typeof code !== 'string' || code === '') {
        res.redirect(302, loginPageUrl(MICROSOFT_LOGIN_ERRORS.failed));
        return;
    }

    let session: Awaited<ReturnType<typeof loginWithMicrosoft>>;
    try {
        const identity = await exchangeCode(microsoftConfig(), code, attempt);
        session = await loginWithMicrosoft(identity);
    } catch (err) {
        if (err instanceof AppError && err.status === 403) {
            res.redirect(302, loginPageUrl(MICROSOFT_LOGIN_ERRORS.unknownAccount));
            return;
        }
        // Server log only: the browser just gets the generic code, never the cause
        console.error('[auth/microsoft/callback]', err instanceof MicrosoftAuthError ? err.message : err);
        res.redirect(302, loginPageUrl(MICROSOFT_LOGIN_ERRORS.failed));
        return;
    }

    res.cookie(ACCESS_TOKEN_COOKIE, session.accessToken, accessCookieOptions);
    res.cookie(REFRESH_TOKEN_COOKIE, session.refreshToken, refreshCookieOptions);
    res.redirect(302, `${frontendUrl()}/`);
};
