import { Router } from 'express';
import { listUserLeavesHandler } from '../controllers/leave.controller';
import { authenticate } from '../middlewares/auth';
import { userLimiter } from '../middlewares/rateLimit';
import validate from '../middlewares/validate';
import { userIdParamSchema } from '../schemas/common.schema';
import { listLeavesQuerySchema } from '../schemas/leave.schema';

// Mounted on /users/:id/leaves: mergeParams exposes the parent :id here
const router = Router({ mergeParams: true });

router.get(
  '/',
  authenticate,
  userLimiter,
  validate({ params: userIdParamSchema, query: listLeavesQuerySchema }),
  listUserLeavesHandler
);

export default router;
