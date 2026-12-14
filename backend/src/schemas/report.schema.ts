import { z } from 'zod';
import { refineSummaryPeriod, summaryPeriodShape } from './clock.schema';

// GET /reports?from=2026-10-01&to=2026-10-31&teamId=...: same period rules as the clock summary
export const reportQuerySchema = refineSummaryPeriod(
  z.object({
    ...summaryPeriodShape,
    teamId: z.uuidv4().optional(),
  })
);

export type ReportQuery = z.infer<typeof reportQuerySchema>;
