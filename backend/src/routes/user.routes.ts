import { Router } from 'express';
import {
  createUserHandler,
  deleteUserHandler,
  getUserHandler,
  listUsersHandler,
  updateUserHandler,
} from '../controllers/user.controller';
import { authenticate, requireRole } from '../middlewares/auth';
import { userLimiter } from '../middlewares/rateLimit';
import validate from '../middlewares/validate';
import { userIdParamSchema } from '../schemas/common.schema';
import { createUserSchema, listUsersQuerySchema, updateUserSchema } from '../schemas/user.schema';

const router = Router();

// Managers and the admin create accounts.
// Order matters: 401 (no session) before 403 (wrong role) before 400 (invalid body)
router.post(
  '/',
  authenticate,
  requireRole('manager', 'admin'),
  validate({ body: createUserSchema }),
  createUserHandler
);

// Managers and the admin; employees get 403 before the query is read
router.get(
  '/',
  authenticate,
  requireRole('manager', 'admin'),
  validate({ query: listUsersQuerySchema }),
  listUsersHandler
);

// Self, a manager or the admin; the scope is checked in the service
router.get(
  '/:id',
  authenticate,
  userLimiter,
  validate({ params: userIdParamSchema }),
  getUserHandler
);

// Self, a manager of the user or the admin; role changes are admin-only (checked in the service)
router.put(
  '/:id',
  authenticate,
  userLimiter,
  validate({ params: userIdParamSchema, body: updateUserSchema }),
  updateUserHandler
);

// Self, a manager of the employee or the admin; anonymizes instead of deleting
router.delete(
  '/:id',
  authenticate,
  userLimiter,
  validate({ params: userIdParamSchema }),
  deleteUserHandler
);

export default router;
