# Integration tests of the API routes

The suite in `backend/tests/db/routes/` calls the real app over HTTP, with a real PostgreSQL
database and nothing mocked except the external services: the SMTP mailer and the token
endpoint of Microsoft. It complements the two other levels:

- `tests/unit/routes`, `tests/integration/routes`: the real app with Prisma mocked (every
  validation error, every branch of the middlewares);
- `tests/db/services`: the services against PostgreSQL (constraints, locks, races).

Run it with the other database tests (a database whose name ends with `_test`):

```bash
cd backend
export DATABASE_URL=postgresql://tm:tm@localhost:5433/timemanager_test
npm run test:db
```

Every test starts from empty tables and builds the same world (`harness.ts`): the admin, two
managers (Nadia manages Support, Marc manages Ventes) and two employees (Camille in Support,
Bruno in Ventes). A session is a signed access cookie for that account.

## Coverage per route

✅ tested. "n/a" means the case cannot happen, for the reason given in the last column.

| Route                               | Nominal                              | 401                        | 403                                                                     | File                                             | Notes                                                                                  |
| ----------------------------------- | ------------------------------------ | -------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `GET /health`                       | ✅                                   | n/a                        | n/a                                                                     | `tests/integration/routes/health.routes.test.ts` | Public liveness probe, no database: tested without one                                 |
| `POST /auth/login`                  | ✅                                   | ✅ wrong password          | n/a                                                                     | `auth.routes.test.ts`                            | Public: the refusal is the 401 of wrong credentials                                    |
| `POST /auth/refresh`                | ✅ rotation                          | ✅ no cookie, reused token | n/a                                                                     | `auth.routes.test.ts`                            | Authenticated by the refresh cookie, not the access one                                |
| `POST /auth/logout`                 | ✅ token revoked                     | n/a                        | n/a                                                                     | `auth.routes.test.ts`                            | Public on purpose: answers 204 even without cookie (tested); contract update in KAN-67 |
| `GET /auth/me`                      | ✅                                   | ✅                         | n/a                                                                     | `auth.routes.test.ts`                            | Always the caller's own profile                                                        |
| `PUT /auth/password`                | ✅                                   | ✅                         | n/a                                                                     | `auth.routes.test.ts`                            | Own password only; wrong current password is a 400 (tested)                            |
| `POST /auth/password/forgot`        | ✅                                   | n/a                        | n/a                                                                     | `auth.routes.test.ts`                            | Public, always 202, unknown email tested                                               |
| `POST /auth/password/reset`         | ✅                                   | n/a                        | n/a                                                                     | `auth.routes.test.ts`                            | Public: the token is the credential, a used token is a 400 (tested)                    |
| `GET /auth/microsoft`               | ✅                                   | n/a                        | n/a                                                                     | `auth.routes.test.ts`                            | Public redirect to Microsoft                                                           |
| `GET /auth/microsoft/callback`      | ✅ account linked                    | n/a                        | n/a                                                                     | `auth.routes.test.ts`                            | Public; an unknown account is redirected to the login page (tested)                    |
| `POST /users`                       | ✅                                   | ✅                         | ✅ employee, manager creating a manager                                 | `users.routes.test.ts`                           | Role admin refused to the admin too, 400 (tested)                                      |
| `GET /users`                        | ✅ full / reduced profiles           | ✅                         | ✅ employee                                                             | `users.routes.test.ts`                           |                                                                                        |
| `GET /users/:id`                    | ✅ self, manager                     | ✅                         | ✅ other employee                                                       | `users.routes.test.ts`                           | Outside their scope a manager gets the reduced profile, 200 (tested)                   |
| `PUT /users/:id`                    | ✅ manager, self (`me`)              | ✅                         | ✅ other manager, outside the teams, employee, role change by a manager | `users.routes.test.ts`                           | Role admin refused to the admin, 400 (tested)                                          |
| `DELETE /users/:id`                 | ✅ anonymization, self (`me`)        | ✅                         | ✅ employee, other manager, admin account                               | `users.routes.test.ts`                           | 409 on a manager who still manages a team (tested)                                     |
| `POST /teams`                       | ✅                                   | ✅                         | ✅ employee                                                             | `teams.routes.test.ts`                           |                                                                                        |
| `GET /teams`                        | ✅                                   | ✅                         | n/a                                                                     | `teams.routes.test.ts`                           | Every role lists teams; an employee only sees their own (tested)                       |
| `GET /teams/:id`                    | ✅ member                            | ✅                         | ✅ non-member employee                                                  | `teams.routes.test.ts`                           | Open to every manager and the admin                                                    |
| `GET /teams/:id/summary`            | ✅                                   | ✅                         | ✅ employee, manager of another team                                    | `teams.routes.test.ts`                           |                                                                                        |
| `GET /teams/:id/clocks`             | ✅                                   | ✅                         | ✅ employee, manager of another team                                    | `teams.routes.test.ts`                           |                                                                                        |
| `PUT /teams/:id`                    | ✅ manager, admin reassigns          | ✅                         | ✅ employee, manager of another team                                    | `teams.routes.test.ts`                           |                                                                                        |
| `DELETE /teams/:id`                 | ✅                                   | ✅                         | ✅ employee, manager of another team                                    | `teams.routes.test.ts`                           |                                                                                        |
| `PUT /teams/:id/members/:userId`    | ✅ idempotent                        | ✅                         | ✅ employee, manager of another team                                    | `teams.routes.test.ts`                           | Admin account refused as a member, 400 (tested)                                        |
| `DELETE /teams/:id/members/:userId` | ✅                                   | ✅                         | ✅ employee, manager of another team                                    | `teams.routes.test.ts`                           |                                                                                        |
| `POST /clocks`                      | ✅ in then out                       | ✅                         | ✅ admin                                                                | `clocks.routes.test.ts`                          | Concurrency test, see below                                                            |
| `PUT /clocks/:id`                   | ✅ traced correction, manager, admin | ✅                         | ✅ employee, manager of another team                                    | `clocks.routes.test.ts`                          | 404 on an anonymized account, even for its former manager (tested)                     |
| `GET /users/:id/clocks`             | ✅ self (`me`), manager, admin       | ✅                         | ✅ other employee, manager of another team                              | `clocks.routes.test.ts`                          |                                                                                        |
| `GET /users/:id/clocks/current`     | ✅ self, manager, admin              | ✅                         | ✅ other employee, manager of another team                              | `clocks.routes.test.ts`                          |                                                                                        |
| `GET /users/:id/clocks/summary`     | ✅ self, manager, admin              | ✅                         | ✅ other employee, manager of another team                              | `clocks.routes.test.ts`                          |                                                                                        |
| `POST /users/:id/clocks`            | ✅ traced, with the team break       | ✅                         | ✅ employee, manager of another team                                    | `clocks.routes.test.ts`                          | 404 anonymized, 409 overlap (tested)                                                   |
| `POST /leaves`                      | ✅                                   | ✅                         | ✅ admin                                                                | `leaves.routes.test.ts`                          |                                                                                        |
| `GET /leaves`                       | ✅ own teams only                    | ✅                         | ✅ employee                                                             | `leaves.routes.test.ts`                          |                                                                                        |
| `GET /users/:id/leaves`             | ✅ self (`me`), manager              | ✅                         | ✅ other employee, manager of another team                              | `leaves.routes.test.ts`                          |                                                                                        |
| `PUT /leaves/:id`                   | ✅ approval, manager, admin          | ✅                         | ✅ the employee, manager of another team                                | `leaves.routes.test.ts`                          |                                                                                        |
| `DELETE /leaves/:id`                | ✅                                   | ✅                         | ✅ other employee, the employee's manager                               | `leaves.routes.test.ts`                          | Only the owner cancels                                                                 |
| `GET /reports`                      | ✅ admin, manager                    | ✅                         | ✅ employee, team not managed                                           | `reports.routes.test.ts`                         | Neither the admin nor the managers count as employees (tested)                         |

## Authorization rules

| Rule                                              | Where it is checked                                                                                                                      |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Soi (self, `me` alias)                            | `GET`, `PUT` and `DELETE /users/me`, `GET /users/me/clocks…`, `GET /users/me/leaves`, `DELETE /leaves/:id`, `/auth/me`, `/auth/password` |
| Manager de l'équipe                               | Every `/teams/:id` write, `/summary` and `/clocks`: the manager of another team gets 403                                                 |
| Manager du salarié                                | Clocks, corrections, missed days, leaves: Nadia on Camille passes, Marc on Camille gets 403. Profiles (edit): Nadia on Bruno gets 403    |
| Admin                                             | Reads and corrects anyone, decides a leave, reassigns a team, creates a manager, never clocks nor declares a leave (403)                 |
| No free sign-up, a manager only creates employees | `POST /users`: 401 without session, 403 for an employee and for a manager asking for `manager`                                           |
| A manager never edits or removes another manager  | `PUT` and `DELETE /users/:id` on Marc by Nadia: 403                                                                                      |
| Only the admin changes a role                     | `PUT /users/:id` with another role by Nadia: 403, nothing stored                                                                         |
| The admin role is never assigned                  | `POST /users` and `PUT /users/:id` with `admin`, even by the admin: 400                                                                  |
| The admin account cannot be removed               | `DELETE /users/:id` on the admin, even by the admin: 403                                                                                 |
| The admin is in no team                           | `PUT /teams/:id/members/:adminId`: 400; not counted in `GET /reports`                                                                    |

## Concurrency of `POST /clocks`

`clocks.routes.test.ts` sends 10 `POST /clocks` of the same employee at once. Whatever the
order PostgreSQL gives them, the test checks that:

- every answer is a 201, a 200 or a 409 `CONFLICT`, never a 500;
- at least one request wins and at least one gets 409;
- the database holds one session per 201, at most one of them still open, and none starts
  before the previous one ended.

A request that arrives after another one has finished toggles normally (clock-out then a new
clock-in), which is why some runs show a 200 and a second 201.

The last check found a real race: each request reads the time before its transaction, so a
delayed request could open a session a few milliseconds before the end of the one a newer
request had just closed. `toggleClock` now answers 409 in that case, and
`tests/db/services/clock.service.test.ts` replays it deterministically.
