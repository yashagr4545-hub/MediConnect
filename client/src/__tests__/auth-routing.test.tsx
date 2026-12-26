import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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

const doctorUser: AuthUser = {
  id: 'user-doctor',
  name: 'Dr. Vikram Shah',
  email: 'vikram@example.com',
  role: 'DOCTOR',
  profile: { id: 'doctor-1', specialty: 'Cardiology', experience: 12, fees: 800, availability: [] },
};

const adminUser: AuthUser = {
  id: 'user-admin',
  name: 'Hospital Admin',
  email: 'admin@example.com',
  role: 'ADMIN',
  profile: null,
};

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

function apiError(status: number, message: string) {
  return Object.assign(new Error(message), {
    isAxiosError: true,
    response: { status, data: { success: false, message } },
  });
}

beforeEach(() => {
  mocked.getMe.mockRejectedValue(apiError(401, 'Authentication is required'));
  mocked.login.mockReset();
  mocked.logout.mockReset();
});

describe('Session restore and protected routes', () => {
  it('shows a loading state and no dashboard content while the session is checked', async () => {
    mocked.getMe.mockReturnValue(new Promise(() => {}));

    renderAt('/patient/dashboard');

    expect(screen.getByText(/checking your session/i)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /welcome, asha rao/i })).not.toBeInTheDocument();
  });

  it('restores an existing session from the server cookie', async () => {
    mocked.getMe.mockResolvedValue({ user: patientUser, profile: patientUser.profile });

    renderAt('/patient/dashboard');

    expect(await screen.findByRole('heading', { name: /welcome, asha rao/i })).toBeInTheDocument();
    expect(screen.getByText('Patient dashboard')).toBeInTheDocument();
    expect(mocked.getMe).toHaveBeenCalledTimes(1);
  });

  it('opens the doctor and admin dashboards for their roles', async () => {
    mocked.getMe.mockResolvedValueOnce({ user: doctorUser, profile: doctorUser.profile });
    const doctorView = renderAt('/doctor/dashboard');
    expect(await screen.findByRole('heading', { name: /welcome, dr\. vikram shah/i })).toBeInTheDocument();
    expect(screen.getByText('Doctor dashboard')).toBeInTheDocument();
    doctorView.unmount();

    mocked.getMe.mockResolvedValueOnce({ user: adminUser, profile: null });
    renderAt('/admin/dashboard');
    expect(await screen.findByRole('heading', { name: /welcome, hospital admin/i })).toBeInTheDocument();
    expect(screen.getByText('Admin dashboard')).toBeInTheDocument();
  });

  it('redirects a signed-out visitor to /login and returns to the requested page after login', async () => {
    const user = userEvent.setup();
    mocked.login.mockResolvedValue({ user: patientUser, profile: patientUser.profile });

    renderAt('/patient/dashboard');

    expect(await screen.findByRole('heading', { name: /welcome back/i })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /welcome, asha rao/i })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText(/email address/i), 'asha@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'Secret123');
    await user.click(screen.getByRole('button', { name: /^log in$/i }));

    expect(await screen.findByRole('heading', { name: /welcome, asha rao/i })).toBeInTheDocument();
  });

  it('redirects a user to their own dashboard when they open another role dashboard', async () => {
    mocked.getMe.mockResolvedValue({ user: doctorUser, profile: doctorUser.profile });

    renderAt('/patient/dashboard');

    expect(await screen.findByRole('heading', { name: /welcome, dr\. vikram shah/i })).toBeInTheDocument();
    expect(screen.getByText('Doctor dashboard')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /welcome, asha rao/i })).not.toBeInTheDocument();
  });

  it('redirects a signed-in user away from /login and /register', async () => {
    mocked.getMe.mockResolvedValue({ user: patientUser, profile: patientUser.profile });
    renderAt('/login');
    expect(await screen.findByRole('heading', { name: /welcome, asha rao/i })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /welcome back/i })).not.toBeInTheDocument();

    mocked.getMe.mockResolvedValue({ user: patientUser, profile: patientUser.profile });
    renderAt('/register');
    expect(screen.getByRole('heading', { name: /welcome, asha rao/i })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /create your account/i })).not.toBeInTheDocument();
  });

  it('logs out through the API, clears the session and returns to /login', async () => {
    const user = userEvent.setup();
    mocked.getMe.mockResolvedValue({ user: patientUser, profile: patientUser.profile });
    mocked.logout.mockResolvedValue(undefined);

    renderAt('/patient/dashboard');
    expect(await screen.findByRole('heading', { name: /welcome, asha rao/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /log out/i }));

    expect(await screen.findByRole('heading', { name: /welcome back/i })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/logged out safely/i);
    expect(mocked.logout).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('heading', { name: /welcome, asha rao/i })).not.toBeInTheDocument();
  });
});
