import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Result } from 'axe-core';
import { mkdir, writeFile } from 'node:fs/promises';
import { REPORT_DIR, type PageReport, type Violation } from './a11y-report.ts';
import type { Role, User } from '../src/auth/auth-context.ts';

// Who is signed in when the page is audited: 'anonymous' for the public pages
type Session = Role | 'anonymous';

// Main pages of the app: add each new page here, with the session it needs
const PAGES: { name: string; path: string; session: Session; ready?: (page: Page) => Locator }[] = [
  { name: 'Connexion', path: '/connexion', session: 'anonymous' },
  { name: 'Mot de passe oublié', path: '/mot-de-passe-oublie', session: 'anonymous' },
  // Without a token: the page removes it from the URL, which must not change here
  { name: 'Nouveau mot de passe (lien invalide)', path: '/reset-password', session: 'anonymous' },
  { name: 'Accueil', path: '/', session: 'employee' },
  { name: 'Mes heures', path: '/mes-heures', session: 'employee', ready: page => page.getByRole('table') },
  {
    name: 'Mon compte',
    path: '/mon-compte',
    session: 'employee',
    ready: page => page.getByRole('button', { name: 'Supprimer mon compte' }),
  },
  // A manager gets both parts of the page
  { name: 'Congés', path: '/conges', session: 'manager', ready: page => page.getByRole('table', { name: 'Congés des salariés' }) },
  { name: 'Mon équipe', path: '/equipe', session: 'manager', ready: page => page.getByRole('table') },
  { name: 'Équipes', path: '/equipes', session: 'manager', ready: page => page.getByRole('table') },
  { name: 'Détail de l’équipe', path: '/equipes/team-1', session: 'manager', ready: page => page.getByRole('table') },
  { name: 'Nouvelle équipe', path: '/equipes/nouvelle', session: 'manager', ready: page => page.getByLabel('Nom') },
  { name: 'Modifier l’équipe', path: '/equipes/team-1/modifier', session: 'manager', ready: page => page.getByLabel('Nom') },
  { name: 'Utilisateurs', path: '/utilisateurs', session: 'manager', ready: page => page.getByRole('table') },
  { name: 'Nouvel utilisateur', path: '/utilisateurs/nouveau', session: 'admin', ready: page => page.getByLabel('Prénom') },
  { name: 'Modifier l’utilisateur', path: '/utilisateurs/u1/modifier', session: 'admin', ready: page => page.getByLabel('Prénom') },
  { name: 'Page introuvable', path: '/page-inexistante', session: 'employee' },
];

// WCAG 2.2 level AA, the target chosen by the team
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

function toViolation({ id, impact, help, helpUrl, nodes }: Result): Violation {
  return {
    id,
    impact: impact ?? null,
    help,
    helpUrl,
    targets: nodes.map(node => node.target.join(' ')),
  };
}

const UNAUTHORIZED = { status: 401, json: { error: { code: 'UNAUTHORIZED', message: 'Authentication required' } } };

function fakeUser(role: Role): User {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    firstName: 'Camille',
    lastName: 'Martin',
    email: 'camille.martin@example.com',
    role,
  };
}

const localDay = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

// Weekdays of the range up to today, today still open
function fakeSummary(url: string) {
  const params = new URL(url).searchParams;
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const today = localDay(new Date());
  const periods = [];
  const [year, month, day] = from.split('-').map(Number);
  for (let date = new Date(year, month - 1, day); localDay(date) <= to && localDay(date) <= today; date.setDate(date.getDate() + 1)) {
    if (date.getDay() === 0 || date.getDay() === 6) continue;
    const at = (hours: number, minutes: number) =>
      new Date(date.getFullYear(), date.getMonth(), date.getDate(), hours, minutes).toISOString();
    const open = localDay(date) === today;
    const workedMinutes = open ? 192 : 380 + (date.getDate() % 5) * 15;
    periods.push({
      period: localDay(date),
      workedMinutes,
      autoBreakMinutes: 0,
      breakSkipped: false,
      firstClockIn: at(8, 45),
      lastClockOut: open ? at(12, 30) : at(17, 30),
      sessions: 2,
      status: open ? 'open' : 'closed',
    });
  }
  const totalMinutes = periods.reduce((sum, period) => sum + period.workedMinutes, 0);
  // A holiday and an automatic break, so both show
  if (periods.length > 0) Object.assign(periods[0], { sessions: 1, autoBreakMinutes: 60 });
  return { from, to, totalMinutes, daysOff: [{ day: to, reason: 'holiday' }], periods };
}

// No backend in CI: each endpoint the pages call gets a realistic answer.
// Routes registered last are matched first, so the catch-all comes before the specific ones
async function mockApi(page: Page, session: Session) {
  await page.route('**/api/v1/**', route =>
    route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not mocked in e2e/a11y.spec.ts' } } }),
  );
  // Off duty, nothing clocked today: the home page shows the clock-in button and an empty history
  await page.route('**/api/v1/users/me/clocks/current', route => route.fulfill({ json: null }));
  await page.route('**/api/v1/users/me/clocks?*', route =>
    route.fulfill({ json: { data: [], meta: { page: 1, limit: 100, total: 0 } } }),
  );
  // One anomaly, so the warning shows
  await page.route('**/api/v1/users/me/clocks?status=anomaly&from=*', route =>
    route.fulfill({ json: { data: [], meta: { page: 1, limit: 1, total: 1 } } }),
  );
  await page.route('**/api/v1/users/me/clocks/summary?*', route => route.fulfill({ json: fakeSummary(route.request().url()) }));
  // Manager dashboard: one managed team, one session to correct, a "-" to explain
  const managerId = fakeUser('manager').id;
  const person = (id: string, firstName: string) => ({ id, firstName, lastName: 'Durand' });
  await page.route('**/api/v1/teams?*', route =>
    route.fulfill({
      json: {
        data: [{ id: 'team-1', name: 'Support N1', description: null, manager: person(managerId, 'Camille'), memberCount: 2 }],
        meta: { page: 1, limit: 100, total: 1 },
      },
    }),
  );
  await page.route('**/api/v1/teams/team-1', route =>
    route.fulfill({
      json: {
        id: 'team-1',
        name: 'Support N1',
        description: 'Premier niveau',
        breakMinutes: 60,
        manager: person(managerId, 'Camille'),
        members: [person('u1', 'Bruno'), person('u2', 'Lina')],
      },
    }),
  );
  await page.route('**/api/v1/users?*', route =>
    route.fulfill({
      json: { data: [{ ...person('u9', 'Nadia'), role: 'manager' }], meta: { page: 1, limit: 100, total: 1 } },
    }),
  );
  await page.route('**/api/v1/users/u1', route =>
    route.fulfill({
      json: { ...person('u1', 'Bruno'), email: 'bruno.durand@example.com', phoneNumber: null, role: 'employee' },
    }),
  );
  await page.route('**/api/v1/teams/team-1/summary?*', route =>
    route.fulfill({
      json: {
        teamId: 'team-1',
        averageDailyMinutes: 438,
        averageWeeklyMinutes: null,
        members: [
          { userId: 'u1', firstName: 'Bruno', lastName: 'Durand', averageDailyMinutes: 431, averageWeeklyMinutes: 2110, daysWithoutBreak: 1 },
          { userId: 'u2', firstName: 'Lina', lastName: 'Durand', averageDailyMinutes: null, averageWeeklyMinutes: null, daysWithoutBreak: 0 },
        ],
      },
    }),
  );
  await page.route('**/api/v1/reports?*', route =>
    route.fulfill({
      json: {
        scope: { teamId: 'team-1', employees: 2 },
        kpis: { punctualityRate: { value: 91.4, unit: 'percent' }, overtimeMinutes: { value: 75, unit: 'minutes' } },
      },
    }),
  );
  await page.route('**/api/v1/teams/team-1/clocks?*', route => {
    const clockIn = new Date(Date.now() - 3 * 86_400_000).toISOString();
    route.fulfill({
      json: {
        data: [{ id: 'c1', userId: 'u1', clockIn, clockOut: null, workedMinutes: null, status: 'anomaly', user: person('u1', 'Bruno') }],
        meta: { page: 1, limit: 100, total: 1 },
      },
    });
  });
  const leave = (id: string, status: string) => ({
    id,
    userId: 'u1',
    startDate: '2099-12-28',
    endDate: '2099-12-31',
    status,
    approvedBy: null,
    createdAt: new Date().toISOString(),
  });
  await page.route('**/api/v1/users/me/leaves?*', route =>
    route.fulfill({
      json: { data: [leave('l1', 'pending'), leave('l2', 'rejected')], meta: { page: 1, limit: 20, total: 2 } },
    }),
  );
  await page.route('**/api/v1/leaves?*', route =>
    route.fulfill({
      json: { data: [{ ...leave('l3', 'pending'), user: person('u1', 'Bruno') }], meta: { page: 1, limit: 20, total: 1 } },
    }),
  );
  // A visitor gets 401 on both: the app then shows the login page
  await page.route('**/api/v1/auth/refresh', route => route.fulfill(UNAUTHORIZED));
  await page.route('**/api/v1/auth/me', route =>
    route.fulfill(session === 'anonymous' ? UNAUTHORIZED : { json: fakeUser(session) }),
  );
}

for (const { name, path, session, ready } of PAGES) {
  test(`${name} (${path}) has no WCAG AA violation`, async ({ page }, testInfo) => {
    const blocked: string[] = [];
    page.on('console', message => {
      if (message.text().includes('Content Security Policy')) blocked.push(message.text());
    });
    await mockApi(page, session);
    await page.goto(path);
    // A guard redirect would audit another page than the one listed
    await expect(page).toHaveURL(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    if (ready) await expect(ready(page)).toBeVisible();

    const { violations, incomplete } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();

    // One file per page and viewport, merged into the PR summary by a11y-report.ts
    const report: PageReport = {
      page: name,
      path,
      project: testInfo.project.name,
      violations: violations.map(toViolation),
      incomplete: incomplete.map(toViolation),
    };
    await mkdir(REPORT_DIR, { recursive: true });
    const slug = `${testInfo.project.name}-${path.replace(/\W+/g, '-')}`;
    await writeFile(`${REPORT_DIR}/${slug}.json`, JSON.stringify(report, null, 2));

    expect(blocked).toEqual([]);
    expect(report.violations.map(({ id, targets }) => `${id}: ${targets.join(', ')}`)).toEqual([]);
  });
}
