import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// Layout of the clock card: only a real browser computes positions and contrasts

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const ME = { id: 'me', firstName: 'Camille', lastName: 'Durand', email: 'camille.durand@example.com', role: 'employee' };

type Session = { id: string; userId: string; clockIn: string; clockOut: null; workedMinutes: null; status: 'open' | 'anomaly' };
const session = (status: Session['status']): Session => ({
  id: 's1',
  userId: ME.id,
  clockIn: new Date().toISOString(),
  clockOut: null,
  workedMinutes: null,
  status,
});

// No backend in CI. Clocking always fails, to show the error message
async function openHome(page: Page, current: Session | null = null) {
  await page.route('**/api/v1/**', route => {
    const url = route.request().url();
    if (url.endsWith('/auth/me')) return route.fulfill({ json: ME });
    if (url.endsWith('/clocks/current')) return route.fulfill({ json: current });
    if (url.includes('/users/me/clocks?')) {
      const data = current ? [current] : [];
      return route.fulfill({ json: { data, meta: { page: 1, limit: 100, total: data.length } } });
    }
    return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL_ERROR', message: 'Error' } } });
  });
  await page.goto('/');
  await expect(clockButton(page)).toBeVisible();
}

const clockButton = (page: Page) => page.getByRole('button', { name: /^Pointer mon/ });

async function boxes(page: Page) {
  const button = await clockButton(page).boundingBox();
  const time = await page.locator('.clock-time').boundingBox();
  if (!button || !time) throw new Error('The clock card is not displayed');
  return { button, time };
}

test('shows the button on the left of the time on a computer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openHome(page);
  const { button, time } = await boxes(page);
  expect(button.x + button.width).toBeLessThan(time.x);
  // Side by side, not one under the other
  expect(time.y).toBeGreaterThan(button.y);
  expect(time.y + time.height).toBeLessThan(button.y + button.height);
});

for (const width of [320, 768]) {
  test(`shows the button above the time at ${width} px, without horizontal scroll`, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 });
    await openHome(page);
    const { button, time } = await boxes(page);
    expect(button.y + button.height).toBeLessThan(time.y);
    // Full width of the card on a phone
    if (width === 320) expect(button.width).toBe(time.width);
    // A string: the e2e tsconfig has no DOM types
    expect(
      await page.evaluate<number>("document.querySelector('main').scrollWidth - document.querySelector('main').clientWidth"),
    ).toBe(0);
  });
}

for (const status of ['open', 'anomaly'] as const) {
  test(`has no WCAG AA violation after an error, session ${status}`, async ({ page }) => {
    await openHome(page, session(status));
    await clockButton(page).press('Enter');
    await expect(page.getByRole('alert')).toHaveText(/Pointage impossible pour le moment/);
    await expect(clockButton(page)).toBeFocused();
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(violations.map(({ id }) => id)).toEqual([]);
  });
}
