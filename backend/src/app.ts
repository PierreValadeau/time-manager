import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import errorHandler from './middlewares/errorHandler';
import notFound from './middlewares/notFound';
import { apiLimiter } from './middlewares/rateLimit';
import clockRoutes from './routes/clock.routes';
import userRoutes from './routes/user.routes';
import userClockRoutes from './routes/userClock.routes';
import authRoutes from './routes/auth.routes'; 
import teamRoutes from './routes/team.routes'; 
import reportRoutes from './routes/report.routes';
import leaveRoutes from './routes/leave.routes';
import userLeaveRoutes from './routes/userLeave.routes';

const app = express();

// One proxy in front (Nginx): req.ip is the address it adds, not one the client claims
app.set('trust proxy', 1);

app.use(helmet());
app.use(express.json());
// Fills req.cookies, where authenticate reads the access token
app.use(cookieParser());

app.get('/api/v1/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// CodeQL requires a limiter in front of authenticate
app.use('/api/v1', apiLimiter);

app.use('/api/v1/users', userRoutes);
app.use('/api/v1/clocks', clockRoutes);
app.use('/api/v1/users/:id/clocks', userClockRoutes);
app.use('/api/v1/auth', authRoutes); 
app.use('/api/v1/teams', teamRoutes); 
app.use('/api/v1/reports', reportRoutes);
app.use('/api/v1/leaves', leaveRoutes);
app.use('/api/v1/users/:id/leaves', userLeaveRoutes);

// Toujours en dernier : 404 puis gestionnaire d'erreurs
app.use(notFound);
app.use(errorHandler);

export default app;
