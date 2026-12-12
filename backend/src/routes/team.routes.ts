import { Router } from 'express';
import {
  addTeamMemberHandler,
  createTeamHandler,
  deleteTeamHandler,
  getTeamHandler,
  listTeamsHandler,
  removeTeamMemberHandler,
  teamClocksHandler,
  teamSummaryHandler,
  updateTeamHandler,
} from '../controllers/team.controller';
import { authenticate, requireRole } from '../middlewares/auth';
import { userLimiter } from '../middlewares/rateLimit';
import validate from '../middlewares/validate';
import { clockHistoryQuerySchema } from '../schemas/clock.schema';
import { idParamSchema } from '../schemas/common.schema';
import {
  createTeamSchema,
  listTeamsQuerySchema,
  teamMemberParamSchema,
  teamSummaryQuerySchema,
  updateTeamSchema,
} from '../schemas/team.schema';

const router = Router();

router.post(
  '/',
  authenticate,
  requireRole('manager', 'admin'),
  validate({ body: createTeamSchema }),
  createTeamHandler
);

router.get('/', authenticate, validate({ query: listTeamsQuerySchema }), listTeamsHandler);

router.get('/:id', authenticate, validate({ params: idParamSchema }), getTeamHandler);

router.get(
  '/:id/summary',
  authenticate,
  userLimiter,
  requireRole('manager', 'admin'),
  validate({ params: idParamSchema, query: teamSummaryQuerySchema }),
  teamSummaryHandler
);

router.get(
  '/:id/clocks',
  authenticate,
  userLimiter,
  requireRole('manager', 'admin'),
  validate({ params: idParamSchema, query: clockHistoryQuerySchema }),
  teamClocksHandler
);

router.put(
  '/:id',
  authenticate,
  requireRole('manager', 'admin'),
  validate({ params: idParamSchema, body: updateTeamSchema }),
  updateTeamHandler
);

router.delete(
  '/:id',
  authenticate,
  requireRole('manager', 'admin'),
  validate({ params: idParamSchema }),
  deleteTeamHandler
);

router.put(
  '/:id/members/:userId',
  authenticate,
  requireRole('manager', 'admin'),
  validate({ params: teamMemberParamSchema }),
  addTeamMemberHandler
);

router.delete(
  '/:id/members/:userId',
  authenticate,
  requireRole('manager', 'admin'),
  validate({ params: teamMemberParamSchema }),
  removeTeamMemberHandler
);

export default router;
