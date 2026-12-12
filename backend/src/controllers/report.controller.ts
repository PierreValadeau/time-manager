import type { RequestHandler } from 'express';
import AppError from '../errors/AppError';
import {
  anomalyThresholdHours,
  appTimezone,
  lateToleranceMinutes,
  weeklyReferenceMinutes,
  workdayStartMinutes,
} from '../lib/config';
import type { ReportQuery } from '../schemas/report.schema';
import { getReport } from '../services/report.service';

// GET /reports
export const reportHandler: RequestHandler = async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
  }

  // Parsed by validate() with reportQuerySchema: Express cannot type that itself
  const query = req.query as unknown as ReportQuery;
  const report = await getReport(req.user, query, {
    now: new Date(),
    timezone: appTimezone(),
    anomalyThresholdHours: anomalyThresholdHours(),
    workdayStartMinutes: workdayStartMinutes(),
    lateToleranceMinutes: lateToleranceMinutes(),
    weeklyReferenceMinutes: weeklyReferenceMinutes(),
  });
  res.json(report);
};
