import type { RequestHandler } from 'express';
import AppError from '../errors/AppError';
import { anomalyThresholdHours, appTimezone } from '../lib/config';
import type {
  ClockHistoryQuery,
  ClockSummaryQuery,
  CorrectClockBody,
  CreateClockBody,
  ToggleClockBody,
} from '../schemas/clock.schema';
import {
  authorizeClockRead,
  correctClock,
  createClock,
  getClockSummary,
  getCurrentSession,
  listSessions,
  toggleClock,
} from '../services/clock.service';

// POST /clocks
export const toggleClockHandler: RequestHandler = async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Session absente ou expirée');
  }
  // The time is the server's, never the client's; only the break answer is read
  const body = req.body as ToggleClockBody;
  const { action, session } = await toggleClock(
    req.user.id,
    new Date(),
    anomalyThresholdHours(),
    body?.breakTaken
  );
  res.status(action === 'clockIn' ? 201 : 200).json(session);
};

// PUT /clocks/:id
export const correctClockHandler: RequestHandler<{ id: string }> = async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Session absente ou expirée');
  }
  // Parsed by validate() with correctClockSchema: dates are already Date objects
  const body = req.body as CorrectClockBody;
  const session = await correctClock(
    req.user,
    req.params.id,
    body,
    new Date(),
    anomalyThresholdHours()
  );
  res.json(session);
};

// POST /users/:id/clocks
export const createClockHandler: RequestHandler<{ id: string }> = async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Session absente ou expirée');
  }
  // Parsed by validate() with createClockSchema: dates are already Date objects
  const body = req.body as CreateClockBody;
  const session = await createClock(
    req.user,
    req.params.id,
    body,
    new Date(),
    anomalyThresholdHours()
  );
  res.status(201).json(session);
};

// GET /users/:id/clocks/current
export const getCurrentClockHandler: RequestHandler<{ id: string }> = async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Session absente ou expirée');
  }
  const userId = await authorizeClockRead(req.user, req.params.id);
  const session = await getCurrentSession(userId, new Date(), anomalyThresholdHours());
  res.json(session);
};

// GET /users/:id/clocks
export const listClocksHandler: RequestHandler<{ id: string }> = async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Session absente ou expirée');
  }
  const userId = await authorizeClockRead(req.user, req.params.id);
  // Parsed by validate() with clockHistoryQuerySchema: Express cannot type that itself
  const filters = req.query as unknown as ClockHistoryQuery;
  const result = await listSessions(userId, filters, {
    now: new Date(),
    anomalyThresholdHours: anomalyThresholdHours(),
    timezone: appTimezone(),
  });
  res.json(result);
};

// GET /users/:id/clocks/summary
export const clockSummaryHandler: RequestHandler<{ id: string }> = async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Session absente ou expirée');
  }
  const userId = await authorizeClockRead(req.user, req.params.id);
  // Parsed by validate() with clockSummaryQuerySchema: Express cannot type that itself
  const query = req.query as unknown as ClockSummaryQuery;
  const summary = await getClockSummary(userId, query, {
    now: new Date(),
    anomalyThresholdHours: anomalyThresholdHours(),
    timezone: appTimezone(),
  });
  res.json(summary);
};
