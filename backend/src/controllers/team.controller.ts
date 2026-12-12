import type { RequestHandler } from 'express';
import type { ClockHistoryQuery } from '../schemas/clock.schema';
import type { ListTeamsQuery, TeamSummaryQuery } from '../schemas/team.schema';
import AppError from '../errors/AppError';
import { anomalyThresholdHours, appTimezone } from '../lib/config';
import { createTeam, listTeams, getTeam, updateTeam, deleteTeam, addTeamMember, removeTeamMember, getTeamSummary, listTeamSessions } from '../services/team.service';

// POST /teams
export const createTeamHandler: RequestHandler = async (req, res) => {
  // Set by authenticate; checked again so a route mounted without it fails closed
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
  }

  const team = await createTeam(req.user, req.body);
  res.status(201).json(team);
};

// GET /teams
export const listTeamsHandler: RequestHandler = async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
  }

  // Parsed by validate() with listTeamsQuerySchema: Express cannot type that itself
  const query = req.query as unknown as ListTeamsQuery;
  res.json(await listTeams(req.user, query));
};

// GET /teams/:id
export const getTeamHandler: RequestHandler<{ id: string }> = async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
  }

  res.json(await getTeam(req.user, req.params.id));
};

// PUT /teams/:id
export const updateTeamHandler: RequestHandler<{ id: string }> = async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
  }

  res.json(await updateTeam(req.user, req.params.id, req.body));
};

// DELETE /teams/:id
export const deleteTeamHandler: RequestHandler<{ id: string }> = async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
  }

  await deleteTeam(req.user, req.params.id);
  res.sendStatus(204);
};

// PUT /teams/:id/members/:userId
export const addTeamMemberHandler: RequestHandler<{ id: string, userId: string }> = async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
  }

  await addTeamMember(req.user, req.params.id, req.params.userId);
  res.sendStatus(204);
};

// DELETE /teams/:id/members/:userId
export const removeTeamMemberHandler: RequestHandler<{ id: string, userId: string }> = async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
  }

  await removeTeamMember(req.user, req.params.id, req.params.userId);
  res.sendStatus(204);
};

// GET /teams/:id/summary
export const teamSummaryHandler: RequestHandler<{ id: string }> = async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
  }

  // Parsed by validate() with teamSummaryQuerySchema: Express cannot type that itself
  const query = req.query as unknown as TeamSummaryQuery;
  const summary = await getTeamSummary(req.user, req.params.id, query, {
    now: new Date(),
    anomalyThresholdHours: anomalyThresholdHours(),
    timezone: appTimezone(),
  });
  res.json(summary);
};

// GET /teams/:id/clocks
export const teamClocksHandler: RequestHandler<{ id: string }> = async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
  }

  // Parsed by validate() with clockHistoryQuerySchema: Express cannot type that itself
  const filters = req.query as unknown as ClockHistoryQuery;
  const result = await listTeamSessions(req.user, req.params.id, filters, {
    now: new Date(),
    anomalyThresholdHours: anomalyThresholdHours(),
    timezone: appTimezone(),
  });
  res.json(result);
};
