import type { RequestHandler } from 'express';
import AppError from '../errors/AppError';
import { createUser, listUsers, getUser, updateUser, anonymizeUser } from '../services/user.service';
import { isSelf, resolveUserId } from '../services/scope.service';
import { ACCESS_TOKEN_COOKIE } from '../lib/jwt';
import { REFRESH_TOKEN_COOKIE, clearAccessCookieOptions, clearRefreshCookieOptions } from '../lib/cookie';
import type { ListUsersQuery, UpdateUserInput } from '../schemas/user.schema';

// POST /users
export const createUserHandler: RequestHandler = async (req, res) => {
  // Set by authenticate; checked again so a route mounted without it fails closed
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
  }
  const user = await createUser(req.user, req.body);
  res.status(201).json(user);
};

// GET /users
export const listUsersHandler: RequestHandler = async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
  }

  // Parsed by validate() with listUsersQuerySchema: Express cannot type that itself
  const query = req.query as unknown as ListUsersQuery;
  res.json(await listUsers(req.user, query));
};

// GET /users/:id
export const getUserHandler: RequestHandler<{ id: string }> = async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
  }

  const user = await getUser(req.user, req.params.id);
  res.json(user);
};

// PUT /users/:id
export const updateUserHandler: RequestHandler<{ id: string }> = async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
  }

  const input = req.body as UpdateUserInput;
  res.json(await updateUser(req.user, req.params.id, input));
};

// DELETE /users/:id
export const deleteUserHandler: RequestHandler<{ id: string }> = async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
  }

  await anonymizeUser(req.user, req.params.id);

  // Own account: the session ends here, like a logout
  if (isSelf(req.user, resolveUserId(req.user, req.params.id))) {
    res.clearCookie(ACCESS_TOKEN_COOKIE, clearAccessCookieOptions);
    res.clearCookie(REFRESH_TOKEN_COOKIE, clearRefreshCookieOptions);
  }
  res.sendStatus(204);
};
