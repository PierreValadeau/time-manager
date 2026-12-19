import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { LOGIN_PATH } from '../../../src/auth/guards';
import { INVALID_EMAIL_MESSAGE } from '../../../src/lib/validation';
import ForgotPasswordPage from '../../../src/pages/ForgotPasswordPage';
import { FORGOT_PASSWORD_PATH } from '../../../src/pages/LoginPage';
import { expectNoA11yViolations } from '../components/ui/axe';

const NEUTRAL_MESSAGE = 'Si un compte existe pour cet email, un lien vient d’être envoyé. Il est valable 15 minutes.';

const accepted = () => new Response(null, { status: 202 });
const apiError = (status: number, code: string) =>
  new Response(JSON.stringify({ error: { code, message: code } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async () => accepted());
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderPage() {
  const router = createMemoryRouter(
    [{ path: FORGOT_PASSWORD_PATH, element: <ForgotPasswordPage />, handle: { title: 'Mot de passe oublié' } }],
    { initialEntries: [FORGOT_PASSWORD_PATH] },
  );
  render(<RouterProvider router={router} />);
}

const heading = () => screen.getByRole('heading', { level: 1, name: 'Mot de passe oublié' });
const emailInput = () => screen.getByLabelText(/Email professionnel/);
const submitButton = () => screen.getByRole('button', { name: 'Envoyer le lien' });
const backLink = () => screen.getByRole('link', { name: 'Retour à la connexion' });

async function fillAndSubmit(email: string) {
  await userEvent.type(emailInput(), email);
  await userEvent.click(submitButton());
}

describe('ForgotPasswordPage: content', () => {
  it('shows the form and the way back to the login page', async () => {
    renderPage();

    expect(heading()).toBeInTheDocument();
    expect(emailInput()).toBeRequired();
    expect(backLink()).toHaveAttribute('href', LOGIN_PATH);
    await expectNoA11yViolations(document.body);
  });
});

describe('ForgotPasswordPage: validation', () => {
  it.each([
    ['lea.martin', INVALID_EMAIL_MESSAGE],
    ['   ', 'Saisissez votre email.'],
  ])('flags "%s" without calling the backend', async (email, message) => {
    renderPage();

    await fillAndSubmit(email);

    expect(emailInput()).toHaveAccessibleDescription(message);
    expect(emailInput()).toHaveFocus();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows a 400 under the field', async () => {
    fetchMock.mockImplementation(async () => apiError(400, 'VALIDATION_ERROR'));
    renderPage();

    await fillAndSubmit('lea@trinity.market');

    expect(emailInput()).toHaveAccessibleDescription(INVALID_EMAIL_MESSAGE);
    expect(emailInput()).toHaveFocus();
    expect(screen.getByRole('alert')).toBeEmptyDOMElement();
  });
});

describe('ForgotPasswordPage: submission', () => {
  it('sends the trimmed email, then replaces the form with the neutral message', async () => {
    renderPage();
    // Mounted empty beforehand, so that screen readers announce the message
    const status = screen.getByRole('status');
    expect(status).toBeEmptyDOMElement();

    await fillAndSubmit('  lea@trinity.market ');

    expect(await screen.findByText(NEUTRAL_MESSAGE)).toBeInTheDocument();
    expect(status).toHaveTextContent(NEUTRAL_MESSAGE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/auth/password/forgot');
    expect(init).toMatchObject({ method: 'POST', body: JSON.stringify({ email: 'lea@trinity.market' }) });
    expect(screen.queryByLabelText(/Email professionnel/)).not.toBeInTheDocument();
    expect(heading()).toHaveFocus();
    expect(backLink()).toHaveAttribute('href', LOGIN_PATH);
    await expectNoA11yViolations(document.body);
  });

  it('sends a single request when the button is clicked twice', async () => {
    let resolveRequest!: (response: Response) => void;
    fetchMock.mockImplementation(() => new Promise((resolve) => (resolveRequest = resolve)));
    renderPage();

    await fillAndSubmit('lea@trinity.market');
    expect(submitButton()).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(submitButton());
    // Enter in the field submits too, without going through the button
    await userEvent.type(emailInput(), '{Enter}');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolveRequest(accepted());
    expect(await screen.findByText(NEUTRAL_MESSAGE)).toBeInTheDocument();
  });

  it.each([
    ['a 429', () => apiError(429, 'TOO_MANY_REQUESTS'), 'Trop de demandes. Réessayez dans quelques minutes.'],
    ['a 500', () => apiError(500, 'INTERNAL_ERROR'), 'Envoi impossible pour le moment. Réessayez dans quelques instants.'],
    [
      'a network failure',
      () => Promise.reject(new TypeError('Failed to fetch')),
      'Envoi impossible pour le moment. Réessayez dans quelques instants.',
    ],
  ])('explains %s, keeps the email and lets the user try again', async (_case, response, message) => {
    fetchMock.mockImplementationOnce(response);
    renderPage();

    await fillAndSubmit('lea@trinity.market');

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(emailInput()).toHaveValue('lea@trinity.market');

    await userEvent.click(submitButton());
    expect(await screen.findByText(NEUTRAL_MESSAGE)).toBeInTheDocument();
  });
});
