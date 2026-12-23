import { z } from 'zod';
import { paginationSchema } from './common.schema';

export const MAX_LEAVE_DAYS = 366;
const DAY_MS = 86_400_000;

// A year typed on two digits (0026-12-28) is a valid ISO date
const leaveDay = z.iso.date().refine(day => day.startsWith('20'), { message: 'year must be from 2000 to 2099' });

// POST /leaves: local days (APP_TIMEZONE), both inclusive
export const createLeaveSchema = z
  .object({
    startDate: leaveDay,
    endDate: leaveDay,
  })
  // YYYY-MM-DD strings compare like dates
  .refine(body => body.startDate <= body.endDate, {
    path: ['endDate'],
    message: 'endDate must not be before startDate',
  })
  .refine(body => (Date.parse(body.endDate) - Date.parse(body.startDate)) / DAY_MS < MAX_LEAVE_DAYS, {
    path: ['endDate'],
    message: `a leave must not exceed ${MAX_LEAVE_DAYS} days`,
  });

export type CreateLeaveBody = z.infer<typeof createLeaveSchema>;

// PUT /leaves/:id: the decision is the only editable field
export const decideLeaveSchema = z.object({
  status: z.enum(['approved', 'rejected']),
});

export type DecideLeaveBody = z.infer<typeof decideLeaveSchema>;

// GET /leaves and GET /users/:id/leaves
export const listLeavesQuerySchema = paginationSchema.extend({
  status: z.enum(['pending', 'approved', 'rejected']).optional(),
});

export type ListLeavesQuery = z.infer<typeof listLeavesQuerySchema>;
