import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from '../App';
import * as authService from '../services/authService';
import type { AuthUser } from '../types/auth';

vi.mock('../services/authService', () => ({
  register: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
  getMe: vi.fn(),
}));

vi.mock('../services/socketClient', () => ({
  resetSocket: vi.fn(),
}));

const mocked = vi.mocked(authService);

const patientUser: AuthUser = {
  id: 'user-patient',
  name: 'Asha Rao',
  email: 'asha@example.com',
  role: 'PATIENT',
  profile: { id: 'patient-1', name: 'Asha Rao', contact: '+91 98765 43210' },
};

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

function apiError(status: number, message: string, errors?: Array<{ field?: string; message: string }>) {
  return Object.assign(new Error(message), {
    isAxiosError: true,
    response: {
      status,
      data: { success: false, message, ...(errors ? { errors } : {}) },
    },
  });
}

async function renderLogin() {
  renderAt('/login');
  return screen.findByRole('heading', { name: /welcome back/i });
}

beforeEach(() => {
  mocked.getMe.mockRejectedValue(apiError(401, 'Authentication is required'));
  mocked.login.mockReset();
  mocked.register.mockReset();
  mocked.logout.mockReset();
});

describe('LoginPage', () => {
  it('shows a loading state first and does not flash the form', async () => {
    let finish!: (error: unknown) => void;
    mocked.getMe.mockReturnValue(
      new Promise((_resolve, reject) => {
        finish = reject;
      }),
    );

    renderAt('/login');

    expect(screen.getByText(/checking your session/i)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /welcome back/i })).not.toBeInTheDocument();

    finish(apiError(401, 'Authentication is required'));

    expect(await screen.findByRole('heading', { name: /welcome back/i })).toBeInTheDocument();
  });

  it('shows validation errors for empty and invalid input without calling the API', async () => {
    const user = userEvent.setup();
    await renderLogin();

    await user.click(screen.getByRole('button', { name: /^log in$/i }));
    expect(screen.getByText('Enter your email address')).toBeInTheDocument();
    expect(screen.getByText('Enter your password')).toBeInTheDocument();

    const emailInput = screen.getByLabelText(/email address/i);
    await user.type(emailInput, 'not-an-email');
    await user.click(screen.getByRole('button', { name: /^log in$/i }));

    expect(await screen.findByText(/enter a valid email address/i)).toBeInTheDocument();
    expect(emailInput).toHaveAttribute('aria-invalid', 'true');
    expect(mocked.login).not.toHaveBeenCalled();
  });

  it('shows the API error message for wrong credentials and keeps the form usable', async () => {
    const user = userEvent.setup();
    mocked.login.mockRejectedValue(apiError(401, 'Invalid email or password'));
    await renderLogin();

    await user.type(screen.getByLabelText(/email address/i), 'asha@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'WrongPass123');
    await user.click(screen.getByRole('button', { name: /^log in$/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
    expect(screen.getByRole('button', { name: /^log in$/i })).toBeEnabled();
    expect(mocked.login).toHaveBeenCalledWith({ email: 'asha@example.com', password: 'WrongPass123' });
  });

  it('shows a loading button state while the login request is pending', async () => {
    const user = userEvent.setup();
    mocked.login.mockReturnValue(new Promise(() => {}));
    await renderLogin();

    await user.type(screen.getByLabelText(/email address/i), 'asha@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'Secret123');
    await user.click(screen.getByRole('button', { name: /^log in$/i }));

    expect(await screen.findByRole('button', { name: /logging in/i })).toBeDisabled();
  });

  it('toggles password visibility with an accessible button', async () => {
    const user = userEvent.setup();
    await renderLogin();

    const passwordInput = screen.getByLabelText(/^password/i);
    expect(passwordInput).toHaveAttribute('type', 'password');

    const toggle = screen.getByRole('button', { name: /show password/i });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(toggle);

    expect(passwordInput).toHaveAttribute('type', 'text');
    expect(toggle).toHaveAccessibleName(/hide password/i);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');

    await user.click(toggle);
    expect(passwordInput).toHaveAttribute('type', 'password');
  });

  it('redirects to the role dashboard after a successful login', async () => {
    const user = userEvent.setup();
    mocked.login.mockResolvedValue({ user: patientUser, profile: patientUser.profile });
    await renderLogin();

    await user.type(screen.getByLabelText(/email address/i), 'asha@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'Secret123');
    await user.click(screen.getByRole('button', { name: /^log in$/i }));

    expect(await screen.findByRole('heading', { name: /welcome, asha rao/i })).toBeInTheDocument();
    expect(screen.getByText('Patient dashboard')).toBeInTheDocument();
  });
});

describe('RegisterPage', () => {
  async function renderRegister() {
    const user = userEvent.setup();
    renderAt('/register');
    await screen.findByRole('heading', { name: /create your account/i });
    return user;
  }

  it('shows doctor fields only when Doctor is selected', async () => {
    const user = await renderRegister();

    expect(screen.queryByLabelText(/medical specialty/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/years of experience/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/consultation fees/i)).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /patient/i })).toBeChecked();
    expect(screen.queryByRole('radio', { name: /admin/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: /doctor/i }));

    expect(await screen.findByLabelText(/medical specialty/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/years of experience/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/consultation fees/i)).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: /patient/i }));
    expect(screen.queryByLabelText(/medical specialty/i)).not.toBeInTheDocument();
  });

  it('validates required fields for a patient and for a doctor', async () => {
    const user = await renderRegister();

    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(screen.getByText('Enter your full name')).toBeInTheDocument();
    expect(screen.getByText('Enter your email address')).toBeInTheDocument();
    expect(screen.getByText('Enter your phone number')).toBeInTheDocument();
    expect(screen.getByText('Enter a password')).toBeInTheDocument();
    expect(screen.getByText('Enter your password again')).toBeInTheDocument();
    expect(screen.getByText(/must accept the terms/i)).toBeInTheDocument();
    expect(screen.queryByText('Enter your medical specialty')).not.toBeInTheDocument();
    expect(mocked.register).not.toHaveBeenCalled();

    await user.click(screen.getByRole('radio', { name: /doctor/i }));
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByText('Enter your medical specialty')).toBeInTheDocument();
    expect(screen.getByText('Enter your years of experience')).toBeInTheDocument();
    expect(screen.getByText('Enter your consultation fees')).toBeInTheDocument();
    expect(mocked.register).not.toHaveBeenCalled();
  });

  it('shows password strength and required-policy feedback', async () => {
    const user = await renderRegister();
    const passwordInput = screen.getByLabelText(/^password/i);

    await user.type(passwordInput, 'abc');
    expect(screen.getByText(/password strength:/i)).toHaveTextContent('Weak');

    await user.clear(passwordInput);
    await user.type(passwordInput, 'StrongPass123!');
    expect(await screen.findByText(/password strength:/i)).toHaveTextContent('Strong');
  });

  it('toggles visibility for both password fields', async () => {
    await renderRegister();

    const password = screen.getByLabelText(/^password/i);
    const confirm = screen.getByLabelText(/confirm password/i);
    const toggles = screen.getAllByRole('button', { name: /show password/i });
    expect(toggles).toHaveLength(2);

    await userEvent.click(toggles[0]!);
    expect(password).toHaveAttribute('type', 'text');
    expect(confirm).toHaveAttribute('type', 'password');
  });

  it('validates mismatched passwords, terms and required doctor fields', async () => {
    const user = await renderRegister();

    await user.type(screen.getByLabelText(/full name/i), 'Dr. Vikram Shah');
    await user.type(screen.getByLabelText(/email address/i), 'vikram@example.com');
    await user.type(screen.getByLabelText(/contact number/i), '+91 98765 43210');
    await user.click(screen.getByRole('radio', { name: /doctor/i }));
    await user.type(screen.getByLabelText(/medical specialty/i), 'Cardiology');
    await user.type(screen.getByLabelText(/years of experience/i), '12');
    await user.type(screen.getByLabelText(/consultation fees/i), '800');
    await user.type(screen.getByLabelText(/^password/i), 'Secret123');
    await user.type(screen.getByLabelText(/confirm password/i), 'Secret124');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument();
    expect(screen.getByText(/must accept the terms/i)).toBeInTheDocument();
    expect(mocked.register).not.toHaveBeenCalled();
  });

  it('submits doctor data with professional fields and redirects to login with a notice', async () => {
    const user = await renderRegister();
    mocked.register.mockResolvedValue(undefined as never);

    await user.type(screen.getByLabelText(/full name/i), 'Dr. Vikram Shah');
    await user.type(screen.getByLabelText(/email address/i), 'vikram@example.com');
    await user.type(screen.getByLabelText(/contact number/i), '+91 98765 43210');
    await user.click(screen.getByRole('radio', { name: /doctor/i }));
    await user.type(screen.getByLabelText(/medical specialty/i), 'Cardiology');
    await user.type(screen.getByLabelText(/years of experience/i), '12');
    await user.type(screen.getByLabelText(/consultation fees/i), '800');
    await user.type(screen.getByLabelText(/^password/i), 'Secret123');
    await user.type(screen.getByLabelText(/confirm password/i), 'Secret123');
    await user.click(screen.getByLabelText(/i agree to the mediconnect terms/i));
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByRole('heading', { name: /welcome back/i })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/account created successfully/i);
    expect(mocked.register).toHaveBeenCalledWith({
      name: 'Dr. Vikram Shah',
      email: 'vikram@example.com',
      contact: '+91 98765 43210',
      password: 'Secret123',
      confirmPassword: 'Secret123',
      role: 'DOCTOR',
      termsAccepted: true,
      specialty: 'Cardiology',
      experience: 12,
      fees: 800,
    });
  });

  it('shows server field errors, for example a duplicate email', async () => {
    const user = await renderRegister();
    mocked.register.mockRejectedValue(
      apiError(409, 'An account with this email already exists', [
        { field: 'email', message: 'This email is already registered' },
      ]),
    );

    await user.type(screen.getByLabelText(/full name/i), 'Asha Rao');
    await user.type(screen.getByLabelText(/email address/i), 'asha@example.com');
    await user.type(screen.getByLabelText(/contact number/i), '+91 98765 43210');
    await user.type(screen.getByLabelText(/^password/i), 'Secret123');
    await user.type(screen.getByLabelText(/confirm password/i), 'Secret123');
    await user.click(screen.getByLabelText(/i agree to the mediconnect terms/i));
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByText('This email is already registered')).toBeInTheDocument();
    expect(screen.getByText('An account with this email already exists')).toBeInTheDocument();
    expect(screen.getByLabelText(/email address/i)).toHaveAttribute('aria-invalid', 'true');
  });

  it('shows the pending state while registration is running', async () => {
    const user = await renderRegister();
    mocked.register.mockReturnValue(new Promise(() => {}));

    await user.type(screen.getByLabelText(/full name/i), 'Asha Rao');
    await user.type(screen.getByLabelText(/email address/i), 'asha@example.com');
    await user.type(screen.getByLabelText(/contact number/i), '+91 98765 43210');
    await user.type(screen.getByLabelText(/^password/i), 'Secret123');
    await user.type(screen.getByLabelText(/confirm password/i), 'Secret123');
    await user.click(screen.getByLabelText(/i agree to the mediconnect terms/i));
    await user.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /creating your account/i })).toBeDisabled(),
    );
  });
});
