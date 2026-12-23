import { Router } from 'express';
import {
  cancelLeaveHandler,
  createLeaveHandler,
  decideLeaveHandler,
  listManagedLeavesHandler,
} from '../controllers/leave.controller';
import { authenticate, requireRole } from '../middlewares/auth';
import { userLimiter } from '../middlewares/rateLimit';
import validate from '../middlewares/validate';
import { idParamSchema } from '../schemas/common.schema';
import {
  createLeaveSchema,
  decideLeaveSchema,
  listLeavesQuerySchema,
} from '../schemas/leave.schema';

const router = Router();

// The admin does not clock, so has no leave to declare
router.post(
  '/',
  authenticate,
  userLimiter,
  requireRole('employee', 'manager'),
  validate({ body: createLeaveSchema }),
  createLeaveHandler
);

router.get(
  '/',
  authenticate,
  userLimiter,
  requireRole('manager', 'admin'),
  validate({ query: listLeavesQuerySchema }),
  listManagedLeavesHandler
);

router.put(
  '/:id',
  authenticate,
  userLimiter,
  requireRole('manager', 'admin'),
  validate({ params: idParamSchema, body: decideLeaveSchema }),
  decideLeaveHandler
);

router.delete(
  '/:id',
  authenticate,
  userLimiter,
  validate({ params: idParamSchema }),
  cancelLeaveHandler
);

export default router;
