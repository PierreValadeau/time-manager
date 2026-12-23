// Must match WEEKLY_REFERENCE_HOURS of the backend until a route exposes it
export const WEEKLY_GOAL_MINUTES = 35 * 60;
// Five working days
export const DAILY_GOAL_MINUTES = WEEKLY_GOAL_MINUTES / 5;

// Public holidays and approved leave (Monday to Friday) lower the goal of their week
export const weeklyGoal = (daysOff: number) => Math.max(0, WEEKLY_GOAL_MINUTES - daysOff * DAILY_GOAL_MINUTES);
