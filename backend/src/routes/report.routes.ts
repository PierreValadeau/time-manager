import { Router } from 'express';
import { reportHandler } from '../controllers/report.controller';
import { authenticate, requireRole } from '../middlewares/auth';
import { userLimiter } from '../middlewares/rateLimit';
import validate from '../middlewares/validate';
import { reportQuerySchema } from '../schemas/report.schema';

const router = Router();

router.get(
  '/',
  authenticate,
  userLimiter,
  requireRole('manager', 'admin'),
  validate({ query: reportQuerySchema }),
  reportHandler
);

export default router;
