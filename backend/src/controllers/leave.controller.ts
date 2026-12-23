import type { RequestHandler } from 'express';
import AppError from '../errors/AppError';
import { appTimezone } from '../lib/config';
import type { CreateLeaveBody, DecideLeaveBody, ListLeavesQuery } from '../schemas/leave.schema';
import { authorizeClockRead } from '../services/clock.service';
import {
  cancelLeave,
  createLeave,
  decideLeave,
  listManagedLeaves,
  listUserLeaves,
} from '../services/leave.service';

const unauthenticated = () =>
  new AppError(401, 'UNAUTHENTICATED', 'Session absente ou expirée');

// POST /leaves
export const createLeaveHandler: RequestHandler = async (req, res) => {
  if (!req.user) throw unauthenticated();
  res.status(201).json(await createLeave(req.user.id, req.body as CreateLeaveBody));
};

// GET /leaves
export const listManagedLeavesHandler: RequestHandler = async (req, res) => {
  if (!req.user) throw unauthenticated();
  // Parsed by validate() with listLeavesQuerySchema: Express cannot type that itself
  const query = req.query as unknown as ListLeavesQuery;
  res.json(await listManagedLeaves(req.user, query));
};

// GET /users/:id/leaves: same readers as the clocks
export const listUserLeavesHandler: RequestHandler<{ id: string }> = async (req, res) => {
  if (!req.user) throw unauthenticated();
  const userId = await authorizeClockRead(req.user, req.params.id);
  const query = req.query as unknown as ListLeavesQuery;
  res.json(await listUserLeaves(userId, query));
};

// PUT /leaves/:id
export const decideLeaveHandler: RequestHandler<{ id: string }> = async (req, res) => {
  if (!req.user) throw unauthenticated();
  res.json(await decideLeave(req.user, req.params.id, req.body as DecideLeaveBody));
};

// DELETE /leaves/:id
export const cancelLeaveHandler: RequestHandler<{ id: string }> = async (req, res) => {
  if (!req.user) throw unauthenticated();
  await cancelLeave(req.user, req.params.id, new Date(), appTimezone());
  res.status(204).end();
};
