import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import AppError from '../errors/AppError';

// Contract, section 3: 5 attempts per 15 minutes and per IP, counted separately for each route.
// One instance per route: a shared counter would lock out of "forgot password" a user who
// just failed to log in
const createAuthLimiter = ({ skipSuccessfulRequests = false } = {}) =>
  rateLimit({
    skipSuccessfulRequests,
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => {
      next(new AppError(429, 'RATE_LIMITED', 'Trop de tentatives, réessayez plus tard'));
    },
  });

// Only failed logins count: the employees of an office share one IP
export const authLimiter = createAuthLimiter({ skipSuccessfulRequests: true });
export const forgotPasswordLimiter = createAuthLimiter();

// Authenticated API routes: 120 requests per minute and per user. Placed after authenticate,
// so the key is the user, not the IP: employees of the same office share one IP.
export const USER_LIMIT_PER_MINUTE = 120;

export const userLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: USER_LIMIT_PER_MINUTE,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: req => (req.user ? `user:${req.user.id}` : ipKeyGenerator(req.ip ?? '')),
  handler: (_req, _res, next) => {
    next(new AppError(429, 'RATE_LIMITED', 'Trop de requêtes, réessayez dans une minute'));
  },
});

export const CHANGE_PASSWORD_LIMIT = 5;

export const changePasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: CHANGE_PASSWORD_LIMIT,
  // Only failed attempts count
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: req => (req.user ? `change-password:${req.user.id}` : ipKeyGenerator(req.ip ?? '')),
  handler: (_req, _res, next) => {
    next(new AppError(429, 'RATE_LIMITED', 'Trop de tentatives, réessayez plus tard'));
  },
});

// Every /api/v1 route, before authenticate: 1000 requests per minute and per IP. Generous on
// purpose: a whole office can share one IP.
export const API_LIMIT_PER_MINUTE = 1000;

export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: API_LIMIT_PER_MINUTE,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) => {
    next(new AppError(429, 'RATE_LIMITED', 'Trop de requêtes, réessayez dans une minute'));
  },
});
