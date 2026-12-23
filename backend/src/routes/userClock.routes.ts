import { Router } from 'express';
import {
  clockSummaryHandler,
  createClockHandler,
  getCurrentClockHandler,
  listClocksHandler,
} from '../controllers/clock.controller';
import { authenticate, requireRole } from '../middlewares/auth';
import { userLimiter } from '../middlewares/rateLimit';
import validate from '../middlewares/validate';
import {
  clockHistoryQuerySchema,
  clockSummaryQuerySchema,
  createClockSchema,
} from '../schemas/clock.schema';
import { userIdParamSchema } from '../schemas/common.schema';

// Mounted on /users/:id/clocks: mergeParams exposes the parent :id here
const router = Router({ mergeParams: true });

// Self, manager of the employee or admin
router.get(
  '/current',
  authenticate,
  userLimiter,
  validate({ params: userIdParamSchema }),
  getCurrentClockHandler
);

router.get(
  '/summary',
  authenticate,
  userLimiter,
  validate({ params: userIdParamSchema, query: clockSummaryQuerySchema }),
  clockSummaryHandler
);

router.get(
  '/',
  authenticate,
  userLimiter,
  validate({ params: userIdParamSchema, query: clockHistoryQuerySchema }),
  listClocksHandler
);

// Manager of the employee or admin, for a day without any clock
router.post(
  '/',
  authenticate,
  userLimiter,
  requireRole('manager', 'admin'),
  validate({ params: userIdParamSchema, body: createClockSchema }),
  createClockHandler
);

export default router;
