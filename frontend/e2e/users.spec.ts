import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// Keyboard journeys of the user pages, in a real browser and at 320 px

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const person = (id: string, firstName: string, role = 'employee') => ({
  id,
  firstName,
  lastName: 'Durand',
  email: `${id}@example.com`,
  phoneNumber: null,
  role,
});
const ADMIN = person('admin', 'Camille', 'admin');

// Small in-memory API, no backend in CI: 25 accounts, two pages
async function mockApi(page: Page) {
  let users = [ADMIN, ...Array.from({ length: 24 }, (_, index) => person(`u${index + 1}`, `Employé${index + 1}`))];

  await page.route('**/api/v1/**', route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/v1', '');
    if (path === '/auth/me') return route.fulfill({ json: ADMIN });
    if (path === '/users') {
      const current = Number(url.searchParams.get('page') ?? 1);
      const found = users.filter(user => user.firstName.includes(url.searchParams.get('search') ?? ''));
      return route.fulfill({
        json: { data: found.slice((current - 1) * 20, current * 20), meta: { page: current, limit: 20, total: found.length } },
      });
    }
    const user = users.find(({ id }) => path === `/users/${id}`);
    if (!user) return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not found' } } });
    if (request.method() !== 'DELETE') return route.fulfill({ json: user });
    users = users.filter(item => item !== user);
    return route.fulfill({ status: 204 });
  });
}

// Tab until the element is focused: proves it can be reached without a mouse
async function tabTo(page: Page, role: 'button' | 'link', name: string) {
  const target = page.getByRole(role, { name, exact: true });
  await expect(target).toBeVisible();
  for (let i = 0; i < 60; i++) {
    if (await target.and(page.locator(':focus')).count()) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`${name} cannot be reached with Tab`);
}

async function expectNoViolation(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(violations.map(({ id }) => id)).toEqual([]);
}

test('searches, then deletes an account with the keyboard only', async ({ page }) => {
  await mockApi(page);
  await page.goto('/utilisateurs');
  await tabTo(page, 'button', 'Suivant');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'Page 2 sur 2' })).toBeVisible();

  await page.getByRole('searchbox').focus();
  await page.keyboard.type('Employé24');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: '1 utilisateur trouvé' })).toBeAttached();

  await tabTo(page, 'link', 'Modifier Employé24 Durand');
  await page.keyboard.press('Enter');
  await tabTo(page, 'button', 'Supprimer');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: /Supprimer définitivement/ })).toBeVisible();
  await expectNoViolation(page);
  await tabTo(page, 'button', 'Confirmer la suppression');
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL('/utilisateurs');
  await expect(page.getByRole('status').filter({ hasText: '24 utilisateurs trouvés' })).toBeAttached();
});

test('focuses the first invalid field of the creation form', async ({ page }) => {
  await mockApi(page);
  await page.goto('/utilisateurs/nouveau');
  await tabTo(page, 'button', 'Créer le compte');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Prénom')).toBeFocused();
  await expect(page.getByLabel('Prénom')).toHaveAccessibleDescription('Saisissez le prénom.');
  await expectNoViolation(page);
});

for (const path of ['/utilisateurs', '/utilisateurs/nouveau', '/utilisateurs/u1/modifier']) {
  test(`${path} fits in 320 px, with a single scrollbar`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await mockApi(page);
    await page.goto(path);
    await expect(page.getByRole('main').getByRole('link').first()).toBeVisible();
    // Strings: the e2e tsconfig has no DOM types. Only <main> scrolls, and only down
    expect(await page.evaluate<number>('document.documentElement.scrollHeight - innerHeight')).toBe(0);
    expect(
      await page.evaluate<number>("document.querySelector('main').scrollWidth - document.querySelector('main').clientWidth"),
    ).toBe(0);
  });
}
