import { z } from 'zod';
import { paginationSchema } from './common.schema';

// GET /users/:id/clocks?from=2026-10-05&to=2026-10-11&status=anomaly&page=1&limit=20
// from and to are local days (APP_TIMEZONE), both inclusive
export const clockHistoryQuerySchema = paginationSchema
  .extend({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    status: z.enum(['open', 'closed', 'anomaly']).optional(),
  })
  // YYYY-MM-DD strings compare like dates
  .refine(query => !query.from || !query.to || query.from <= query.to, {
    path: ['to'],
    message: 'to must not be before from',
  });

export type ClockHistoryQuery = z.infer<typeof clockHistoryQuerySchema>;

// Contract, section 6: at most 366 days, both bounds included (a full leap year)
export const MAX_SUMMARY_DAYS = 366;
const DAY_MS = 86_400_000;

// Required local days (APP_TIMEZONE), both inclusive: shared by every summary query
export const summaryPeriodShape = {
  from: z.iso.date(),
  to: z.iso.date(),
};

// Refinements on a built object: Zod 4 forbids extend/omit once a schema is refined
export function refineSummaryPeriod<T extends z.ZodType<{ from: string; to: string }>>(schema: T): T {
  return schema
    .refine(query => query.from <= query.to, {
      path: ['to'],
      message: 'to must not be before from',
    })
    // Calendar days: Date.parse reads YYYY-MM-DD as UTC midnight, so no DST hour is lost
    .refine(query => (Date.parse(query.to) - Date.parse(query.from)) / DAY_MS < MAX_SUMMARY_DAYS, {
      path: ['to'],
      message: `the period must not exceed ${MAX_SUMMARY_DAYS} days`,
    });
}

// GET /users/:id/clocks/summary?from=2026-10-05&to=2026-10-11&groupBy=week
export const clockSummaryQuerySchema = refineSummaryPeriod(
  z.object({
    ...summaryPeriodShape,
    groupBy: z.enum(['day', 'week']).default('day'),
  })
);

export type ClockSummaryQuery = z.infer<typeof clockSummaryQuerySchema>;

// Free text, but bounded: it is stored with the session
export const MAX_REASON_LENGTH = 500;

// ISO 8601 instant with Z or an offset (2026-10-05T07:00:00Z), parsed into a Date
const instant = z.iso.datetime({ offset: true }).transform(value => new Date(value));

// PUT /clocks/:id: every editable field (contract, section 1), the reason is mandatory.
// A correction always closes the session: clockOut cannot be null
export const correctClockSchema = z
  .object({
    clockIn: instant,
    clockOut: instant,
    reason: z.string().trim().min(1).max(MAX_REASON_LENGTH),
    // false: the day was worked without a break, nothing is taken off
    breakTaken: z.boolean().optional(),
  })
  // Same rule as the CHECK clocks_out_after_in, answered as a 400 instead of a 500.
  .refine(
    body =>
      !(body.clockIn instanceof Date && body.clockOut instanceof Date) ||
      body.clockOut > body.clockIn,
    {
      path: ['clockOut'],
      message: 'clockOut must be after clockIn',
    }
  );

export type CorrectClockBody = z.infer<typeof correctClockSchema>;

// POST /users/:id/clocks: a whole past session, same fields and rules as a correction
export const createClockSchema = correctClockSchema;

export type CreateClockBody = z.infer<typeof createClockSchema>;

// POST /clocks: no time ever comes from the client, unknown fields are dropped
export const toggleClockSchema = z
  .object({
    // Asked at clock-out after more than 6 h without a clocked break
    breakTaken: z.boolean().optional(),
  })
  .optional();

export type ToggleClockBody = z.infer<typeof toggleClockSchema>;
