# Time Manager

Time tracking application for Trinity Market: employees clock in and out, managers handle their teams and follow KPIs.

**Stack:** React + Vite, Express + Prisma, PostgreSQL, TypeScript, Vitest, Docker Compose.

## Getting started

```bash
cp backend/.env.example backend/.env
docker compose up --build
```

In `backend/.env`, set `JWT_SECRET` to a random string of at least 32 characters (the API refuses to sign tokens without it):

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

- Frontend: http://localhost:5173
- API: http://localhost:3000/api/v1/health
- Emails (Mailpit): http://localhost:8025. Every email of the dev stack lands there (setup and reset links), none is really sent

To run the API outside Docker, or in production, set the `SMTP_*` and `MAIL_FROM` variables described in `backend/.env.example`: the API does not start without them.

After pulling changes to dependencies or to the Prisma schema, run `docker compose up --build -V`.

## Production images

`backend/Dockerfile` and `frontend/Dockerfile` build the images meant for the server; `Dockerfile.dev` stays for the dev stack above. Both are multi-stage: the build tools never reach the final image, and both run as a non-root user.

```bash
docker build -t time-manager-backend backend                             # API, production dependencies only
docker build --target migrate -t time-manager-migrate backend           # one-off job: migrations, admin seed
docker build -t time-manager-frontend frontend                           # Vite build served by Nginx on port 8080
```

On each deployment, run the `migrate` image once before starting the API (`DATABASE_URL` required). It applies the migrations by default; `prisma db seed` creates the admin account from `ADMIN_EMAIL` and `ADMIN_PASSWORD`:

```bash
docker run --rm -e DATABASE_URL=... time-manager-migrate
docker run --rm -e DATABASE_URL=... -e ADMIN_EMAIL=... -e ADMIN_PASSWORD=... time-manager-migrate prisma db seed
```

The API image takes the variables of `backend/.env.example` and listens on `PORT` (3000 by default). The frontend calls `/api/v1` on its own origin, so in production a reverse proxy has to route `/api` to the API.

| Image    | Dev (`Dockerfile.dev`) | Production |
| -------- | ---------------------- | ---------- |
| backend  | 1.21 GB                | 551 MB     |
| frontend | 935 MB                 | 83 MB      |
| migrate  | -                      | 1.17 GB    |

Uncompressed size on disk (`docker image ls`), measured on 2026-12-26. The CI `docker` job writes the current sizes to its summary on every run. The `migrate` image only runs for a few seconds per deployment.

## Tests

```bash
cd backend && npm test    # or: cd frontend && npm test
```

Outside Docker, run `npm ci` then `npx prisma generate` in `backend/` first.

`npm test` runs the backend tests that mock Prisma. The tests in `backend/tests/db` use a real PostgreSQL database, which they empty before each test, so they only accept a database whose name ends with `_test`:

```bash
docker compose exec db createdb -U tm timemanager_test   # once
cd backend
export DATABASE_URL=postgresql://tm:tm@localhost:5433/timemanager_test
npx prisma migrate deploy
npm run test:db        # DB tests only
npm run test:coverage  # all tests + coverage report in backend/coverage
```

`backend/tests/db/routes` calls every API route over HTTP against that database: the route-by-route coverage (nominal, 401, 403) and the reasons for the cases left out are in [docs/integration-tests.md](docs/integration-tests.md).

The CI runs `npm run test:coverage` against a PostgreSQL service and fails below the thresholds set in `backend/vitest.config.mts`. The HTML report is uploaded as the `backend-coverage` artifact.

Accessibility audit (axe in Chromium, WCAG 2.2 AA, desktop and mobile), also run by the CI on every PR:

```bash
cd frontend && npx playwright install chromium   # once
npm run build && npm run test:a11y               # then: npm run test:a11y:report -> a11y-report/summary.md
```

Each new page must be added to the `PAGES` list in `frontend/e2e/a11y.spec.ts`.

## Contributing

- Branch: Jira key, from `develop` (`KAN-123`)
- Commits: `feat: ...`, `fix: ...`, `chore: ...`
- Pull request to `develop`: `type: description #KAN-123`
