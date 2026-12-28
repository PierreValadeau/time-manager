import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { Role } from '../src/auth/auth-context.ts';

// Keyboard journeys and announcements: what axe cannot check on a still page

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const ME = '00000000-0000-4000-8000-000000000001';
const person = (id: string, firstName: string) => ({ id, firstName, lastName: 'Durand' });
const user = (role: Role) => ({ ...person(ME, 'Camille'), email: 'camille.durand@example.com', role });
const TEAM = { id: 'team-1', name: 'Support N1', description: null, manager: person(ME, 'Camille') };
const page1 = (data: unknown[]) => ({ data, meta: { page: 1, limit: 100, total: data.length } });
const error = (status: number) => ({ status, json: { error: { code: 'ERROR', message: 'Error' } } });

// Small in-memory API, no backend in CI. role null: signed out until the login form is sent
async function mockApi(page: Page, role: Role | null) {
  let signedIn = role !== null;
  let session: Record<string, unknown> | null = null;
  const me = user(role ?? 'employee');

  await page.route('**/api/v1/**', route => {
    const request = route.request();
    const url = new URL(request.url());
    const key = `${request.method()} ${url.pathname.replace('/api/v1', '')}`;
    switch (key) {
      case 'GET /auth/me':
        return route.fulfill(signedIn ? { json: me } : error(401));
      case 'POST /auth/login':
        signedIn = true;
        return route.fulfill({ json: me });
      case 'POST /auth/logout':
        signedIn = false;
        return route.fulfill({ status: 204 });
      case 'GET /users/me/clocks/current':
        return route.fulfill({ json: session });
      case 'GET /users/me/clocks':
        return route.fulfill({ json: page1(session && !url.searchParams.has('status') ? [session] : []) });
      case 'GET /users/me/clocks/summary':
        return route.fulfill({
          json: { from: url.searchParams.get('from'), to: url.searchParams.get('to'), totalMinutes: 0, periods: [] },
        });
      case 'POST /clocks':
        session = { id: 's1', userId: ME, clockIn: new Date().toISOString(), clockOut: null, workedMinutes: null, status: 'open' };
        return route.fulfill({ status: 201, json: session });
      case 'GET /teams':
        return route.fulfill({ json: page1(url.searchParams.get('search') === 'zzz' ? [] : [{ ...TEAM, memberCount: 1 }]) });
      case 'GET /teams/team-1':
        return route.fulfill({ json: { ...TEAM, members: [person('u1', 'Bruno')] } });
      case 'DELETE /teams/team-1':
        return route.fulfill({ status: 204 });
      case 'GET /teams/team-1/summary':
        return route.fulfill({ json: { teamId: 'team-1', averageDailyMinutes: null, averageWeeklyMinutes: null, members: [] } });
      case 'GET /reports':
        return route.fulfill({
          json: { kpis: { punctualityRate: { value: null, unit: 'percent' }, overtimeMinutes: { value: null, unit: 'minutes' } } },
        });
      case 'GET /teams/team-1/clocks': {
        const clockIn = new Date(Date.now() - 3 * 86_400_000).toISOString();
        return route.fulfill({
          json: page1([{ id: 'c1', userId: 'u1', clockIn, clockOut: null, workedMinutes: null, status: 'anomaly', user: person('u1', 'Bruno') }]),
        });
      }
      default:
        return route.fulfill(error(key === 'POST /auth/refresh' ? 401 : 404));
    }
  });
}

const title = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });

// Tab until the element is focused: proves it can be reached without a mouse
async function tabTo(page: Page, role: 'button' | 'link', name: string | RegExp) {
  const target = page.getByRole(role, { name });
  await expect(target).toBeVisible();
  for (let i = 0; i < 40; i++) {
    if (await target.and(page.locator(':focus')).count()) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`${name} cannot be reached with Tab`);
}

async function expectNoViolation(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(violations.map(({ id }) => id)).toEqual([]);
}

test('signs in, clocks in and signs out with the keyboard only', async ({ page }) => {
  await mockApi(page, null);
  await page.goto('/');
  await expect(title(page, 'Connexion')).toBeVisible();

  // Empty form: the focus goes to the first error
  await tabTo(page, 'button', 'Se connecter');
  await page.keyboard.press('Enter');
  const email = page.getByLabel('Email professionnel');
  await expect(email).toBeFocused();
  await expect(email).toHaveAccessibleDescription(/email/i);
  await expectNoViolation(page);

  await page.keyboard.type('camille.durand@example.com');
  await page.keyboard.press('Tab');
  await page.keyboard.type('correct horse battery');
  await page.keyboard.press('Enter');
  await expect(title(page, 'Accueil')).toBeFocused();

  await tabTo(page, 'button', 'Pointer mon arrivée');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'Arrivée enregistrée' })).toBeVisible();
  // The button keeps the focus and changes its name
  await expect(page.getByRole('button', { name: 'Pointer mon départ' })).toBeFocused();
  await expectNoViolation(page);

  await tabTo(page, 'button', 'Se déconnecter');
  await page.keyboard.press('Enter');
  await expect(title(page, 'Connexion')).toBeFocused();
});

test('moves the focus to the title of each new page, but not on the first one', async ({ page }) => {
  await mockApi(page, 'employee');
  await page.goto('/');
  await expect(title(page, 'Accueil')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Aller au contenu' })).toBeFocused();

  await tabTo(page, 'link', 'Équipes');
  await page.keyboard.press('Enter');
  await expect(title(page, 'Équipes')).toBeFocused();
  await page.goBack();
  await expect(title(page, 'Accueil')).toBeFocused();
});

test('keeps the focus after a team is deleted', async ({ page }) => {
  await mockApi(page, 'manager');
  await page.goto('/equipes/team-1');
  await tabTo(page, 'button', 'Supprimer');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: /Supprimer définitivement/ })).toBeVisible();
  await expectNoViolation(page);
  await tabTo(page, 'button', 'Confirmer la suppression');
  await page.keyboard.press('Enter');
  await expect(title(page, 'Équipes')).toBeFocused();
  await expect(page.getByRole('status').filter({ hasText: 'Équipe Support N1 supprimée' })).toBeVisible();
});

test('announces the result of a team search', async ({ page }) => {
  await mockApi(page, 'manager');
  await page.goto('/equipes');
  await expect(page.getByRole('status').filter({ hasText: '1 équipe trouvée' })).toBeAttached();
  await page.getByRole('searchbox').focus();
  await page.keyboard.type('zzz');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'Aucune équipe trouvée' })).toBeAttached();
  await expect(page.getByRole('searchbox')).toBeFocused();
});

test('focuses the first error of a session correction', async ({ page }) => {
  await mockApi(page, 'manager');
  await page.goto('/equipe');
  await tabTo(page, 'button', /^Corriger/);
  await page.keyboard.press('Enter');
  await tabTo(page, 'button', 'Enregistrer la correction');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Départ')).toBeFocused();
  await expect(page.getByLabel('Départ')).toHaveAccessibleDescription('Renseignez le départ.');
  await expectNoViolation(page);
});

test('fits in 320 px with a wider text spacing', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await mockApi(page, 'employee');
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Pointer mon arrivée' })).toBeVisible();
  // Values of WCAG 1.4.12
  await page.addStyleTag({
    content: '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }',
  });
  // A string: the e2e tsconfig has no DOM types
  const overflow = await page.evaluate<number>(
    "document.querySelector('main').scrollWidth - document.querySelector('main').clientWidth",
  );
  expect(overflow).toBe(0);
});
