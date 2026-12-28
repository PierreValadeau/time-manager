import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// ConfirmDialog in a real browser: jsdom has no showModal(), no inert page and no Escape

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const person = (id: string, firstName: string) => ({ id, firstName, lastName: 'Durand' });
const ME = { ...person('me', 'Camille'), email: 'camille.durand@example.com', role: 'manager' };
const BRUNO = { ...person('u1', 'Bruno'), email: 'bruno.durand@example.com', phoneNumber: null, role: 'employee' };
// Longest name, without a space to wrap on, and a page long enough to scroll
const TEAM = {
  id: 'team-1',
  name: 'N'.repeat(100),
  description: 'Ligne\n'.repeat(60),
  breakMinutes: null,
  manager: person('me', 'Camille'),
  members: [person('u1', 'Bruno')],
};

// No backend in CI. Each deletion waits for release(), then is refused
async function mockApi(page: Page) {
  let release!: () => void;
  const released = new Promise<void>(resolve => (release = resolve));
  let deletions = 0;
  await page.route('**/api/v1/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/v1', '');
    if (request.method() === 'DELETE') {
      deletions++;
      await released;
      return route.fulfill({ status: 409, json: { error: { code: 'CONFLICT', message: 'Suppression refusée' } } });
    }
    if (path === '/auth/me') return route.fulfill({ json: ME });
    if (path === '/users/u1') return route.fulfill({ json: BRUNO });
    if (path === '/teams/team-1') return route.fulfill({ json: TEAM });
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not found' } } });
  });
  return { release, deletions: () => deletions };
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: /^Supprimer définitivement/ });

async function openTeamDialog(page: Page) {
  const api = await mockApi(page);
  await page.goto('/equipes/team-1');
  await button(page, 'Supprimer').click();
  await expect(dialog(page)).toBeVisible();
  return api;
}

for (const [path, trigger] of [
  ['/mon-compte', 'Supprimer mon compte'],
  ['/utilisateurs/u1/modifier', 'Supprimer'],
  ['/equipes/team-1', 'Supprimer'],
]) {
  test(`${path}: focuses Annuler, and gives the focus back on Escape and Annuler`, async ({ page }) => {
    const api = await mockApi(page);
    await page.goto(path);
    for (const close of ['Escape', 'Enter']) {
      await button(page, trigger).focus();
      await page.keyboard.press('Enter');
      await expect(dialog(page)).toBeVisible();
      await expect(button(page, 'Annuler')).toBeFocused();
      await page.keyboard.press(close);
      await expect(dialog(page)).toHaveCount(0);
      await expect(button(page, trigger)).toBeFocused();
    }
    expect(api.deletions()).toBe(0);
  });
}

test('never lets Tab reach the page behind', async ({ page }) => {
  await openTeamDialog(page);
  for (const key of ['Tab', 'Shift+Tab']) {
    const focused = new Set<string>();
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press(key);
      // Between two rounds the focus goes through the browser itself: the document then reports <body>
      focused.add(
        await page.evaluate<string>(
          "document.activeElement === document.body ? 'browser' : document.activeElement.closest('dialog') ? 'dialog' : 'page'",
        ),
      );
    }
    expect(focused).toContain('dialog');
    expect(focused).not.toContain('page');
  }
});

test('cannot be closed while the deletion runs, then announces its failure inside', async ({ page }) => {
  const { release, deletions } = await openTeamDialog(page);
  await button(page, 'Confirmer la suppression').click();
  await expect(button(page, 'Confirmer la suppression')).toHaveAttribute('aria-busy', 'true');
  // Several times: Chrome ends up closing a dialog that only prevents the cancel event
  for (let i = 0; i < 4; i++) await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeVisible();

  release();
  await expect(dialog(page).getByRole('alert')).toHaveText('Suppression refusée');
  await expect(button(page, 'Confirmer la suppression')).toBeFocused();
  expect(deletions()).toBe(1);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(button(page, 'Supprimer')).toBeFocused();
});

test('ignores a click on the backdrop and keeps the page still', async ({ page }) => {
  await openTeamDialog(page);
  const scroll = () =>
    page.evaluate<number>("document.querySelector('main').scrollTop + document.documentElement.scrollTop");
  const before = await scroll();
  await page.mouse.click(5, 5);
  await page.keyboard.press('PageUp');
  await page.keyboard.press('PageDown');
  await expect(dialog(page)).toBeVisible();
  expect(await scroll()).toBe(before);
  expect(await page.evaluate<number>('document.documentElement.scrollHeight - innerHeight')).toBe(0);
});

// 320 x 256: a 1280 x 1024 screen zoomed at 400 % (WCAG 1.4.10)
for (const height of [640, 256]) {
  test(`fits in 320 x ${height} with a long name, an error and a wider text spacing`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height });
    const { release } = await openTeamDialog(page);
    release();
    await button(page, 'Confirmer la suppression').click();
    await expect(dialog(page).getByRole('alert')).toHaveText('Suppression refusée');
    // Values of WCAG 1.4.12
    await page.addStyleTag({
      content: '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }',
    });
    const box = await dialog(page).boundingBox();
    if (!box) throw new Error('The dialog is not displayed');
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    expect(await page.evaluate<number>("(d => d.scrollWidth - d.clientWidth)(document.querySelector('dialog'))")).toBe(0);
    // Scrolls to the button too, and lets axe check its hover color
    await button(page, 'Confirmer la suppression').hover();
    await expect(button(page, 'Confirmer la suppression')).toBeInViewport({ ratio: 1 });
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(violations.map(({ id }) => id)).toEqual([]);
  });
}
