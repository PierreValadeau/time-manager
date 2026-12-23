import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router';
import { resetFocusOnNavigation, useFocusOnNavigation } from '../../../src/lib/useFocusOnNavigation';

// The hook remembers the last page; tests/setup.ts resets it after each test
async function renderApp(path: string) {
  function Frame({ title }: { title: string }) {
    const ref = useRef<HTMLHeadingElement>(null);
    useFocusOnNavigation(ref);
    return (
      <>
        <h1 ref={ref} tabIndex={-1}>
          {title}
        </h1>
        <input aria-label="Filtre" />
        <Outlet />
      </>
    );
  }
  const router = createMemoryRouter(
    [
      { path: '/connexion', element: <Frame title="Signed out" /> },
      { element: <Frame title="Signed in" />, children: [{ path: '/a' }, { path: '/b' }] },
    ],
    { initialEntries: [path] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

const heading = () => screen.getByRole('heading', { level: 1 });

beforeEach(() => {
  // React Router warns about the routes without element
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useFocusOnNavigation', () => {
  it('treats each test as a first page, whatever the page of the previous test', async () => {
    // Same module for both renders, as in a page test file
    await renderApp('/a');
    cleanup();
    resetFocusOnNavigation();
    await renderApp('/b');
    expect(document.body).toHaveFocus();
  });

  it('leaves the focus alone on the first page', async () => {
    await renderApp('/a');
    expect(document.body).toHaveFocus();
  });

  it('focuses the heading on each new page, back included', async () => {
    const router = await renderApp('/a');
    screen.getByRole('textbox').focus();
    await act(() => router.navigate('/b'));
    expect(heading()).toHaveFocus();

    screen.getByRole('textbox').focus();
    await act(() => router.navigate(-1));
    expect(heading()).toHaveFocus();
  });

  it('focuses the heading when the layout itself changes, as after a sign-in', async () => {
    const router = await renderApp('/connexion');
    await act(() => router.navigate('/a', { replace: true }));
    expect(heading()).toHaveTextContent('Signed in');
    expect(heading()).toHaveFocus();
  });

  it('keeps the focus when only the search params change', async () => {
    const router = await renderApp('/a');
    screen.getByRole('textbox').focus();
    await act(() => router.navigate('/a?periode=last-week'));
    expect(screen.getByRole('textbox')).toHaveFocus();
  });
});
