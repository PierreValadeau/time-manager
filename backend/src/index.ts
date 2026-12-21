import 'dotenv/config';
import app from './app';
import {
  anomalyThresholdHours,
  appTimezone,
  frontendUrl,
  mailConfig,
  punctualityDeadlineMinutes,
  weeklyReferenceMinutes,
} from './lib/config';

// Fail fast: an invalid setting stops the start instead of failing every request that reads it
anomalyThresholdHours();
appTimezone();
punctualityDeadlineMinutes(); // also validates WORKDAY_START and LATE_TOLERANCE_MINUTES
weeklyReferenceMinutes();
// Setup links and Microsoft sign-in redirects are built from it
frontendUrl();
// Without it, new accounts would silently never receive their setup link
mailConfig();

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`API sur le port ${port}`));
