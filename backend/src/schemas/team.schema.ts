import { z } from 'zod';
import { refineSummaryPeriod, summaryPeriodShape } from './clock.schema';
import { paginationSchema } from './common.schema';

export const MAX_BREAK_MINUTES = 240;

// Lunch break taken off a day when nobody clocked one; null: nothing is taken off
const breakMinutes = z.number().int().min(1).max(MAX_BREAK_MINUTES).nullable();

export const createTeamSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).nullable().optional(),
  managerId: z.uuidv4().optional(),
  breakMinutes: breakMinutes.optional(),
});

export const listTeamsQuerySchema = paginationSchema
  .extend({
    search: z.string().trim().min(1).max(100).optional(),
  });

export const updateTeamSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).nullable(),
  managerId: z.uuidv4(),
  breakMinutes,
});

// PUT and DELETE /teams/:id/members/:userId
export const teamMemberParamSchema = z.object({
  id: z.uuidv4(),
  userId: z.uuidv4(),
});

// GET /teams/:id/summary?from=2026-10-01&to=2026-10-31: same period rules as the clock summary
export const teamSummaryQuerySchema = refineSummaryPeriod(z.object(summaryPeriodShape));

export type CreateTeamInput = z.infer<typeof createTeamSchema>;
export type ListTeamsQuery = z.infer<typeof listTeamsQuerySchema>;
export type UpdateTeamInput = z.infer<typeof updateTeamSchema>;
export type TeamSummaryQuery = z.infer<typeof teamSummaryQuerySchema>;
