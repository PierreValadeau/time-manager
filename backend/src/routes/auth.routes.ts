import { Router } from 'express';
import {
  changePasswordHandler,
  forgotPasswordHandler,
  loginHandler,
  logoutHandler,
  meHandler,
  microsoftCallbackHandler,
  microsoftStartHandler,
  refreshHandler,
  resetPasswordHandler,
} from '../controllers/auth.controller';
import { authenticate } from '../middlewares/auth';
import { authLimiter, userLimiter, changePasswordLimiter, forgotPasswordLimiter } from '../middlewares/rateLimit';
import validate from '../middlewares/validate';
import { changePasswordSchema, forgotPasswordSchema, loginSchema, resetPasswordSchema } from '../schemas/auth.schema';

const router = Router();

// Contract, section 1: public route, no authenticate.
// Order matters: 429 (too many attempts) before 400 (invalid body) before 401 (wrong credentials)
router.post('/login', authLimiter, validate({ body: loginSchema }), loginHandler);

router.post('/refresh', refreshHandler);

//No authenticate: logging out must work even with an expired access token
router.post('/logout', logoutHandler);

router.get('/me', authenticate, userLimiter, meHandler);

// Limiter after validate: an invalid body cannot test the current password
router.put('/password', authenticate, userLimiter, validate({ body: changePasswordSchema }), changePasswordLimiter, changePasswordHandler);

router.post('/password/forgot', forgotPasswordLimiter, validate({ body: forgotPasswordSchema }), forgotPasswordHandler);

// No dedicated limiter: the contract only limits login and forgot password, and a 256-bit
// token cannot be guessed. The global apiLimiter (app.ts) still applies
router.post('/password/reset', validate({ body: resetPasswordSchema }), resetPasswordHandler);

// Microsoft sign-in : browser navigations, both answer with a redirect
router.get('/microsoft', microsoftStartHandler);
router.get('/microsoft/callback', microsoftCallbackHandler);

export default router;
