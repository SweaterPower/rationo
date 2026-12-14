// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * R-7.2: the login form and the shell guard, rendered for real.
 *
 * These pin the behaviour a user sees: a wrong password keeps you on the page
 * with a message and a cleared password field, a right one leaves for the
 * planner, an expired session is explained, and no page inside the shell renders
 * before the session is known.
 */

const loginMock = vi.fn();
const fetchSessionMock = vi.fn();
const replaceMock = vi.fn();
const assignMock = vi.fn();

vi.mock('@/lib/auth-api', () => ({
  login: (...args: unknown[]) => loginMock(...args),
  fetchSession: (...args: unknown[]) => fetchSessionMock(...args),
  logout: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock, push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/planner',
}));

describe('login page (R-7.2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // jsdom refuses to navigate; capture it instead.
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { assign: assignMock, replace: assignMock, href: 'http://localhost:3000/login' },
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('submits the credentials and leaves for the planner on success', async () => {
    const { default: LoginForm } = await import('@/app/login/LoginForm');
    loginMock.mockResolvedValue({ ok: true, session: { user: { id: 'u1' }, expiresAt: 1 } });
    const user = userEvent.setup();

    render(<LoginForm />);

    await user.type(screen.getByLabelText('Email'), 'owner@example.com');
    await user.type(screen.getByLabelText('Пароль'), 'correct horse');
    await user.click(screen.getByRole('button', { name: /Войти/ }));

    await waitFor(() =>
      expect(loginMock).toHaveBeenCalledWith('owner@example.com', 'correct horse'),
    );
    await waitFor(() => expect(assignMock).toHaveBeenCalledWith('/planner'));
  });

  it('shows a generic error and clears the password on a wrong password', async () => {
    const { default: LoginForm } = await import('@/app/login/LoginForm');
    loginMock.mockResolvedValue({ ok: false, error: 'Неверный email или пароль.' });
    const user = userEvent.setup();

    render(<LoginForm />);
    const email = screen.getByLabelText('Email') as HTMLInputElement;
    const password = screen.getByLabelText('Пароль') as HTMLInputElement;
    await user.type(email, 'owner@example.com');
    await user.type(password, 'wrong');
    await user.click(screen.getByRole('button', { name: /Войти/ }));

    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'Неверный email или пароль.',
    );
    // The password must not linger in the field after a failed try.
    expect(password.value).toBe('');
    // The email stays so the user can fix the typo.
    expect(email.value).toBe('owner@example.com');
    expect(assignMock).not.toHaveBeenCalled();
  });

  it('explains an expired session when sent back by the guard', async () => {
    const { default: LoginForm } = await import('@/app/login/LoginForm');
    render(<LoginForm reason="expired" />);
    expect(screen.getByText(/Сессия истекла/)).toBeTruthy();
  });

  it('refuses an absolute next= so the form cannot be an open redirect', async () => {
    const { default: LoginForm } = await import('@/app/login/LoginForm');
    loginMock.mockResolvedValue({ ok: true, session: { user: { id: 'u1' }, expiresAt: 1 } });
    const user = userEvent.setup();

    render(<LoginForm next="https://evil.example" />);
    await user.type(screen.getByLabelText('Email'), 'owner@example.com');
    await user.type(screen.getByLabelText('Пароль'), 'correct horse');
    await user.click(screen.getByRole('button', { name: /Войти/ }));

    await waitFor(() => expect(assignMock).toHaveBeenCalledWith('/planner'));
  });
});

describe('AuthGuard (R-7.2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does not render the page before the session is known', async () => {
    const { AuthGuard } = await import('@/components/AuthGuard');
    fetchSessionMock.mockResolvedValue({ status: 'anonymous', expired: false });

    render(
      <AuthGuard>
        <p>planner contents</p>
      </AuthGuard>,
    );

    // First paint: checking. The protected page is not mounted yet.
    expect(screen.queryByText('planner contents')).toBeNull();
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/login'));
    expect(screen.queryByText('planner contents')).toBeNull();
  });

  it('asks for a login again when the session expired', async () => {
    const { AuthGuard } = await import('@/components/AuthGuard');
    fetchSessionMock.mockResolvedValue({ status: 'anonymous', expired: true });

    render(
      <AuthGuard>
        <p>planner contents</p>
      </AuthGuard>,
    );

    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/login?reason=expired'));
  });

  it('renders the page once the session is confirmed', async () => {
    const { AuthGuard } = await import('@/components/AuthGuard');
    fetchSessionMock.mockResolvedValue({
      status: 'authenticated',
      session: { user: { id: 'u1' }, expiresAt: 1 },
    });

    render(
      <AuthGuard>
        <p>planner contents</p>
      </AuthGuard>,
    );

    expect(await screen.findByText('planner contents')).toBeTruthy();
    expect(replaceMock).not.toHaveBeenCalled();
  });
});
