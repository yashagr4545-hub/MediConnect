import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from '../App';
import * as authService from '../services/authService';
import * as appointmentService from '../services/appointmentService';
import * as waitlistService from '../services/waitlistService';
import * as doctorService from '../services/doctorService';
import type {
  AdminAppointmentsResult,
  DoctorScheduleResult,
  PatientAppointment,
  PatientAppointmentsResult,
  WaitlistResult,
} from '../types/appointment';
import type { AuthUser } from '../types/auth';
import {
  formatLocalDate,
  formatLocalTimeRange,
  formatDisplayDate,
} from '../utils/date';

const realtime = vi.hoisted(() => {
  const listeners = new Map<string, Set<() => void>>();
  const socket = {
    on(name: string, handler: () => void) {
      const set = listeners.get(name) ?? new Set<() => void>();
      set.add(handler);
      listeners.set(name, set);
    },
    off(name: string, handler: () => void) {
      listeners.get(name)?.delete(handler);
    },
    emit(name: string) {
      for (const handler of listeners.get(name) ?? []) handler();
    },
  };
  return { listeners, socket };
});

vi.mock('../services/authService', () => ({
  register: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
  getMe: vi.fn(),
}));

vi.mock('../services/socketClient', () => ({
  connectSocket: vi.fn(() => realtime.socket),
  getSocket: vi.fn(() => realtime.socket),
  disconnectSocket: vi.fn(),
  resetSocket: vi.fn(),
}));

vi.mock('../services/appointmentService', () => ({
  getMyAppointments: vi.fn(),
  cancelAppointment: vi.fn(),
  getDoctorAppointments: vi.fn(),
  getAdminAppointments: vi.fn(),
}));

vi.mock('../services/waitlistService', () => ({
  joinWaitlist: vi.fn(),
  getMyWaitlist: vi.fn(),
  declineWaitlistOffer: vi.fn(),
}));

vi.mock('../services/doctorService', () => ({
  listDoctors: vi.fn(),
  getDoctor: vi.fn(),
  getDoctorSlots: vi.fn(),
}));

const mockedAuth = vi.mocked(authService);
const mockedAppointments = vi.mocked(appointmentService);
const mockedWaitlist = vi.mocked(waitlistService);
const mockedDoctors = vi.mocked(doctorService);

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

const DAY_MS = 86_400_000;

function futureIso(days: number, hour = 9): string {
  const now = new Date();
  const base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + days * DAY_MS;
  return new Date(base + hour * 3_600_000).toISOString();
}

function makePatientAppointment(overrides: Partial<PatientAppointment> = {}): PatientAppointment {
  const startTime = futureIso(10);
  const endTime = new Date(Date.parse(startTime) + 30 * 60_000).toISOString();
  const id = overrides.id ?? 'appt-1';
  return {
    id,
    reference: id,
    doctorId: 'doctor-1',
    startTime,
    endTime,
    type: 'IN_PERSON',
    status: 'CONFIRMED',
    createdAt: new Date().toISOString(),
    cancelledAt: null,
    cancellationReason: null,
    cancellationNote: null,
    doctor: {
      id: 'doctor-1',
      name: 'Dr. Rahul Mehta',
      specialty: 'Cardiology',
      profileImageUrl: null,
      clinicLocation: 'Sunrise Heart Centre',
      fees: 900,
    },
    canCancel: true,
    cancellationBlockedReason: null,
    ...overrides,
  };
}

function makePatientResult(overrides: Partial<PatientAppointmentsResult> = {}): PatientAppointmentsResult {
  const appointments = overrides.appointments ?? [makePatientAppointment()];
  return {
    appointments,
    pagination: {
      page: 1,
      limit: 6,
      total: appointments.length,
      totalPages: appointments.length > 0 ? 1 : 0,
      hasNextPage: false,
      hasPreviousPage: false,
    },
    summary: { total: 3, upcoming: 1, past: 1, cancelled: 1, completed: 1 },
    policy: { cutoffMinutes: 60 },
    filters: { filter: 'upcoming', type: null, search: null, sort: 'asc' },
    ...overrides,
  };
}

function makeDoctorResult(overrides: Partial<DoctorScheduleResult> = {}): DoctorScheduleResult {
  const startTime = futureIso(1, 10);
  const appointment = {
    id: 'doc-appt-1',
    reference: 'doc-appt-1',
    doctorId: 'doctor-1',
    patientId: 'patient-2',
    patient: { id: 'patient-2', name: 'Rohan Patient' },
    startTime,
    endTime: new Date(Date.parse(startTime) + 30 * 60_000).toISOString(),
    type: 'VIDEO' as const,
    status: 'CONFIRMED' as const,
    createdAt: new Date().toISOString(),
    cancelledAt: null,
    cancellationReason: null,
  };
  return {
    appointments: [appointment],
    pagination: { page: 1, limit: 8, total: 1, totalPages: 1, hasNextPage: false, hasPreviousPage: false },
    summary: { total: 4, today: 1, upcoming: 2, past: 1, completed: 1, cancelled: 1 },
    filters: { filter: 'today', dateFrom: null, dateTo: null, sortOrder: 'asc' },
    ...overrides,
  };
}

function makeAdminResult(overrides: Partial<AdminAppointmentsResult> = {}): AdminAppointmentsResult {
  const startTime = futureIso(2, 11);
  const appointment = {
    id: 'admin-appt-1',
    reference: 'admin-appt-1',
    doctorId: 'doctor-1',
    patientId: 'patient-1',
    startTime,
    endTime: new Date(Date.parse(startTime) + 30 * 60_000).toISOString(),
    type: 'IN_PERSON' as const,
    status: 'CONFIRMED' as const,
    createdAt: new Date().toISOString(),
    cancelledAt: null,
    cancellationReason: null,
    doctor: {
      id: 'doctor-1',
      name: 'Dr. Rahul Mehta',
      specialty: 'Cardiology',
      profileImageUrl: null,
      clinicLocation: 'Sunrise Heart Centre',
    },
    patient: { id: 'patient-1', name: 'Asha Rao' },
  };
  return {
    appointments: [appointment],
    pagination: { page: 1, limit: 8, total: 9, totalPages: 2, hasNextPage: true, hasPreviousPage: false },
    summary: { total: 9, pending: 1, confirmed: 5, cancelled: 2, completed: 2, today: 3 },
    filters: {
      status: null,
      type: null,
      doctorId: null,
      patientId: null,
      specialty: null,
      dateFrom: null,
      dateTo: null,
      search: null,
      sortBy: 'startTime',
      sortOrder: 'desc',
    },
    ...overrides,
  };
}

function emptyWaitlist(): WaitlistResult {
  return { entries: [], offerWindowMinutes: 30 };
}

function apiError(status: number, message: string) {
  return Object.assign(new Error(message), {
    isAxiosError: true,
    response: { status, data: { success: false, message } },
  });
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  realtime.listeners.clear();
  mockedAuth.getMe.mockResolvedValue({ user: patientUser, profile: patientUser.profile });
  mockedAppointments.getMyAppointments.mockResolvedValue(makePatientResult());
  mockedAppointments.cancelAppointment.mockResolvedValue({
    appointment: makePatientAppointment({
      status: 'CANCELLED',
      canCancel: false,
      cancelledAt: new Date().toISOString(),
      cancellationReason: 'OTHER',
      cancellationNote: 'Transport problem',
    }),
    slotReleased: true,
    waitlistOfferCreated: true,
    policy: { cutoffMinutes: 60 },
  });
  mockedAppointments.getDoctorAppointments.mockResolvedValue(makeDoctorResult());
  mockedAppointments.getAdminAppointments.mockResolvedValue(makeAdminResult());
  mockedWaitlist.getMyWaitlist.mockResolvedValue(emptyWaitlist());
  mockedWaitlist.declineWaitlistOffer.mockResolvedValue({
    id: 'wl-1',
    doctorId: 'doctor-1',
    date: '2026-12-25',
    status: 'CANCELLED',
    priority: 0,
    joinedAt: new Date().toISOString(),
    notifiedAt: null,
    processedAt: new Date().toISOString(),
    offerStartTime: null,
    offerEndTime: null,
    offerExpiresAt: null,
    doctor: null,
  });
  mockedDoctors.listDoctors.mockResolvedValue({
    doctors: [
      {
        id: 'doctor-1',
        name: 'Dr. Rahul Mehta',
        specialty: 'Cardiology',
        experience: 12,
        fees: 800,
        profileImageUrl: null,
        qualifications: [],
        languages: [],
        clinicLocation: null,
        availability: [],
      },
    ],
    pagination: { page: 1, limit: 50, total: 1, totalPages: 1, hasNextPage: false, hasPreviousPage: false },
    filters: {
      search: null,
      name: null,
      specialty: null,
      date: null,
      available: null,
      minFees: null,
      maxFees: null,
      minExperience: null,
      sortBy: 'recommended',
      sortOrder: 'desc',
    },
    specialties: ['Cardiology', 'Dermatology'],
  });
});

describe('Patient dashboard - appointment history and cancellation', () => {
  it('renders upcoming appointments with doctor details, status, reference and summary stats', async () => {
    renderAt('/patient/dashboard');

    expect(await screen.findByRole('heading', { name: 'Welcome, Asha Rao' })).toBeInTheDocument();
    const card = await screen.findByRole('article', { name: /Dr\. Rahul Mehta/i });
    expect(within(card).getByText('Dr. Rahul Mehta')).toBeInTheDocument();
    expect(within(card).getByText(/Cardiology/)).toBeInTheDocument();
    expect(within(card).getByText(formatLocalDate(makePatientAppointment().startTime))).toBeInTheDocument();
    expect(
      within(card).getByText(
        formatLocalTimeRange(makePatientAppointment().startTime, makePatientAppointment().endTime),
      ),
    ).toBeInTheDocument();
    expect(within(card).getByText('In person')).toBeInTheDocument();
    expect(within(card).getByText('Confirmed')).toBeInTheDocument();
    expect(within(card).getByText('appt-1')).toBeInTheDocument();
    expect(screen.getByLabelText('Appointment summary')).toHaveTextContent('Upcoming1');
    expect(screen.getByLabelText('Appointment summary')).toHaveTextContent('Total3');
    expect(mockedAppointments.getMyAppointments).toHaveBeenCalledWith(
      expect.objectContaining({ filter: 'upcoming', page: 1, search: '', type: '' }),
      expect.anything(),
    );
  });

  it('shows loading, then an empty state when there are no appointments', async () => {
    let resolveAppointments!: (value: PatientAppointmentsResult) => void;
    mockedAppointments.getMyAppointments.mockReturnValue(
      new Promise<PatientAppointmentsResult>((resolve) => {
        resolveAppointments = resolve;
      }),
    );
    renderAt('/patient/dashboard');
    expect(await screen.findByText('Loading your appointments...')).toBeInTheDocument();

    resolveAppointments(makePatientResult({ appointments: [], summary: { total: 0, upcoming: 0, past: 0, cancelled: 0, completed: 0 } }));
    expect(await screen.findByRole('heading', { name: 'No upcoming appointments' })).toBeInTheDocument();
  });

  it('shows an error state with a working retry action', async () => {
    mockedAppointments.getMyAppointments
      .mockRejectedValueOnce(apiError(500, 'Appointments are unavailable right now'))
      .mockResolvedValueOnce(makePatientResult());
    const user = userEvent.setup();
    renderAt('/patient/dashboard');

    expect(await screen.findByText('Appointments are unavailable right now')).toBeInTheDocument();
    const before = mockedAppointments.getMyAppointments.mock.calls.length;
    await user.click(screen.getByRole('button', { name: /try again/i }));
    await waitFor(() => {
      expect(mockedAppointments.getMyAppointments.mock.calls.length).toBeGreaterThan(before);
    });
    expect(await screen.findByRole('article', { name: /Dr\. Rahul Mehta/i })).toBeInTheDocument();
  });

  it('switches Upcoming, Past, Cancelled and All tabs and sends search, type and pagination filters', async () => {
    const user = userEvent.setup();
    mockedAppointments.getMyAppointments.mockResolvedValue(
      makePatientResult({
        pagination: { page: 1, limit: 6, total: 7, totalPages: 2, hasNextPage: true, hasPreviousPage: false },
      }),
    );
    renderAt('/patient/dashboard');
    await screen.findByRole('article', { name: /Dr\. Rahul Mehta/i });

    await user.click(screen.getByRole('tab', { name: /^Past/i }));
    await waitFor(() => {
      expect(mockedAppointments.getMyAppointments).toHaveBeenLastCalledWith(
        expect.objectContaining({ filter: 'past', page: 1 }),
        expect.anything(),
      );
    });
    await user.click(screen.getByRole('tab', { name: /^Cancelled/i }));
    await waitFor(() => {
      expect(mockedAppointments.getMyAppointments).toHaveBeenLastCalledWith(
        expect.objectContaining({ filter: 'cancelled', page: 1 }),
        expect.anything(),
      );
    });
    await user.click(screen.getByRole('tab', { name: /^All/i }));
    await waitFor(() => {
      expect(mockedAppointments.getMyAppointments).toHaveBeenLastCalledWith(
        expect.objectContaining({ filter: 'all', page: 1 }),
        expect.anything(),
      );
    });

    await user.selectOptions(screen.getByLabelText('Appointment type'), 'VIDEO');
    await waitFor(() => {
      expect(mockedAppointments.getMyAppointments).toHaveBeenLastCalledWith(
        expect.objectContaining({ filter: 'all', type: 'VIDEO', page: 1 }),
        expect.anything(),
      );
    });

    await user.type(screen.getByLabelText('Search appointments'), 'mehta');
    await waitFor(
      () => {
        expect(mockedAppointments.getMyAppointments).toHaveBeenLastCalledWith(
          expect.objectContaining({ search: 'mehta', page: 1 }),
          expect.anything(),
        );
      },
      { timeout: 2_000 },
    );

    // Pagination resets when filters change; click page 2 from the current result.
    await user.click(await screen.findByRole('button', { name: 'Page 2' }));
    await waitFor(() => {
      expect(mockedAppointments.getMyAppointments).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2 }),
        expect.anything(),
      );
    });
  });

  it('opens an accessible details dialog and closes it with Escape', async () => {
    const user = userEvent.setup();
    renderAt('/patient/dashboard');
    await screen.findByRole('article', { name: /Dr\. Rahul Mehta/i });

    await user.click(screen.getByRole('button', { name: 'View details' }));
    const dialog = screen.getByRole('dialog', { name: 'Appointment details' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByText('appt-1')).toBeInTheDocument();
    expect(within(dialog).getByText('Sunrise Heart Centre')).toBeInTheDocument();
    expect(within(dialog).getByText('900')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Appointment details' })).not.toBeInTheDocument();
  });

  it('requires a reason in the cancellation dialog and validates the Other explanation', async () => {
    const user = userEvent.setup();
    renderAt('/patient/dashboard');
    await screen.findByRole('article', { name: /Dr\. Rahul Mehta/i });

    await user.click(screen.getByRole('button', { name: 'Cancel appointment' }));
    const dialog = screen.getByRole('dialog', { name: 'Cancel appointment' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByText(/You can cancel an appointment until 60 minutes before/i)).toBeInTheDocument();
    expect(within(dialog).getByText('Dr. Rahul Mehta')).toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/Explanation/i)).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Confirm cancellation' }));
    expect(within(dialog).getAllByText('Select a reason for cancellation.').length).toBeGreaterThan(0);
    expect(mockedAppointments.cancelAppointment).not.toHaveBeenCalled();
    expect(within(dialog).getByLabelText(/Reason for cancellation/i)).toHaveAttribute('aria-invalid', 'true');

    await user.selectOptions(within(dialog).getByLabelText(/Reason for cancellation/i), 'OTHER');
    const note = within(dialog).getByLabelText(/Explanation/i);
    expect(note).toHaveAttribute('maxlength', '300');

    // Keep appointment cancels the dialog without calling the API.
    await user.click(within(dialog).getByRole('button', { name: 'Keep appointment' }));
    expect(screen.queryByRole('dialog', { name: 'Cancel appointment' })).not.toBeInTheDocument();
    expect(mockedAppointments.cancelAppointment).not.toHaveBeenCalled();
  });

  it('cancels an appointment, shows the success state and refreshes history', async () => {
    const user = userEvent.setup();
    renderAt('/patient/dashboard');
    await screen.findByRole('article', { name: /Dr\. Rahul Mehta/i });
    const callsBefore = mockedAppointments.getMyAppointments.mock.calls.length;

    await user.click(screen.getByRole('button', { name: 'Cancel appointment' }));
    const dialog = screen.getByRole('dialog', { name: 'Cancel appointment' });
    await user.selectOptions(within(dialog).getByLabelText(/Reason for cancellation/i), 'OTHER');
    await user.type(within(dialog).getByLabelText(/Explanation/i), 'Transport problem');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm cancellation' }));

    await waitFor(() => {
      expect(mockedAppointments.cancelAppointment).toHaveBeenCalledWith('appt-1', {
        reason: 'OTHER',
        note: 'Transport problem',
      });
    });
    expect(await screen.findByText('Appointment cancelled')).toBeInTheDocument();
    expect(
      screen.getByText(/The released time was offered to the next patient on the waitlist/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Cancel appointment' })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(mockedAppointments.getMyAppointments.mock.calls.length).toBeGreaterThan(callsBefore);
    });
  });

  it('keeps the appointment and shows the server reason when cancellation fails', async () => {
    const user = userEvent.setup();
    mockedAppointments.cancelAppointment.mockRejectedValueOnce(
      apiError(409, 'This appointment can no longer be cancelled because it starts in less than 60 minutes.'),
    );
    renderAt('/patient/dashboard');
    await screen.findByRole('article', { name: /Dr\. Rahul Mehta/i });

    await user.click(screen.getByRole('button', { name: 'Cancel appointment' }));
    const dialog = screen.getByRole('dialog', { name: 'Cancel appointment' });
    await user.selectOptions(within(dialog).getByLabelText(/Reason for cancellation/i), 'SCHEDULE_CONFLICT');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm cancellation' }));

    expect(
      await within(dialog).findByText(
        'This appointment can no longer be cancelled because it starts in less than 60 minutes.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Cancel appointment' })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: /Dr\. Rahul Mehta/i })).toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: 'Confirm cancellation' });
    expect(confirm).toBeEnabled();
  });

  it('shows a waitlist offer with booking link and declines it through the API', async () => {
    const user = userEvent.setup();
    const offerStart = futureIso(3, 9);
    mockedWaitlist.getMyWaitlist.mockResolvedValue({
      entries: [
        {
          id: 'wl-1',
          doctorId: 'doctor-1',
          date: offerStart.slice(0, 10),
          status: 'NOTIFIED',
          priority: 0,
          joinedAt: new Date().toISOString(),
          notifiedAt: new Date().toISOString(),
          processedAt: new Date().toISOString(),
          offerStartTime: offerStart,
          offerEndTime: new Date(Date.parse(offerStart) + 30 * 60_000).toISOString(),
          offerExpiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
          doctor: {
            id: 'doctor-1',
            name: 'Dr. Rahul Mehta',
            specialty: 'Cardiology',
            profileImageUrl: null,
            clinicLocation: 'Sunrise Heart Centre',
            fees: 900,
          },
        },
      ],
      offerWindowMinutes: 30,
    });
    renderAt('/patient/dashboard');

    const offerHeading = await screen.findByRole('heading', { name: 'A slot is available for you' });
    expect(offerHeading).toBeInTheDocument();
    const offerCard = offerHeading.closest('section')!;
    expect(within(offerCard).getByText('Dr. Rahul Mehta')).toBeInTheDocument();
    expect(within(offerCard).getByText(new RegExp(formatDisplayDate(offerStart.slice(0, 10))))).toBeInTheDocument();
    const bookLink = within(offerCard).getByRole('link', { name: /Book offered slot/i });
    expect(bookLink).toHaveAttribute('href', `/doctors/doctor-1?date=${offerStart.slice(0, 10)}`);

    await user.click(within(offerCard).getByRole('button', { name: 'Decline offer' }));
    await waitFor(() => {
      expect(mockedWaitlist.declineWaitlistOffer).toHaveBeenCalledWith('wl-1');
    });
    expect(await screen.findByText(/Offer declined/i)).toBeInTheDocument();
  });

  it('refreshes authoritative appointment data when Socket.IO sends an update event', async () => {
    renderAt('/patient/dashboard');
    await screen.findByRole('article', { name: /Dr\. Rahul Mehta/i });
    const callsBefore = mockedAppointments.getMyAppointments.mock.calls.length;

    await waitFor(() => {
      expect(realtime.listeners.get('appointment:updated')?.size ?? 0).toBeGreaterThan(0);
    });
    realtime.socket.emit('appointment:updated');

    await waitFor(() => {
      expect(mockedAppointments.getMyAppointments.mock.calls.length).toBeGreaterThan(callsBefore);
    });
  });
});

describe('Doctor dashboard - schedule', () => {
  it('renders the schedule timeline with patient name, summary and filters', async () => {
    const user = userEvent.setup();
    mockedAuth.getMe.mockResolvedValue({ user: doctorUser, profile: doctorUser.profile });
    renderAt('/doctor/dashboard');

    expect(await screen.findByRole('heading', { name: 'Welcome, Dr. Vikram Shah' })).toBeInTheDocument();
    const card = await screen.findByRole('article', { name: /Rohan Patient/i });
    expect(within(card).getByText('Rohan Patient')).toBeInTheDocument();
    expect(within(card).getAllByText('Video consultation').length).toBeGreaterThan(0);
    expect(within(card).getByText('Confirmed')).toBeInTheDocument();
    expect(within(card).getByText('doc-appt-1')).toBeInTheDocument();
    expect(screen.getByLabelText('Schedule summary')).toHaveTextContent('Today1');
    expect(screen.getByLabelText('Schedule summary')).toHaveTextContent('Cancelled1');

    await user.click(screen.getByRole('tab', { name: /^Upcoming/i }));
    await waitFor(() => {
      expect(mockedAppointments.getDoctorAppointments).toHaveBeenLastCalledWith(
        expect.objectContaining({ filter: 'upcoming', page: 1, sortOrder: 'asc' }),
        expect.anything(),
      );
    });

    fireEvent.change(screen.getByLabelText('View a date'), { target: { value: '2026-12-30' } });
    await waitFor(() => {
      expect(mockedAppointments.getDoctorAppointments).toHaveBeenLastCalledWith(
        expect.objectContaining({
          filter: 'all',
          dateFrom: '2026-12-30',
          dateTo: '2026-12-30',
          page: 1,
        }),
        expect.anything(),
      );
    });
    expect(await screen.findByText(new RegExp(`Daily schedule for ${formatDisplayDate('2026-12-30')}`, 'i'))).toBeInTheDocument();
  });

  it('shows an empty state when the doctor has no appointments in the filter', async () => {
    mockedAuth.getMe.mockResolvedValue({ user: doctorUser, profile: doctorUser.profile });
    mockedAppointments.getDoctorAppointments.mockResolvedValue(
      makeDoctorResult({
        appointments: [],
        pagination: { page: 1, limit: 8, total: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: false },
        summary: { total: 0, today: 0, upcoming: 0, past: 0, completed: 0, cancelled: 0 },
      }),
    );
    renderAt('/doctor/dashboard');
    expect(await screen.findByRole('heading', { name: 'No appointments today' })).toBeInTheDocument();
  });
});

describe('Admin dashboard - appointment management', () => {
  it('renders summary metrics, the appointment table and mobile data labels', async () => {
    mockedAuth.getMe.mockResolvedValue({ user: adminUser, profile: null });
    renderAt('/admin/dashboard');

    expect(await screen.findByRole('heading', { name: 'Welcome, Hospital Admin' })).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: /Platform appointments/i });
    expect(within(table).getByText('Asha Rao')).toBeInTheDocument();
    expect(within(table).getByText('Dr. Rahul Mehta')).toBeInTheDocument();
    expect(within(table).getByText('Cardiology')).toBeInTheDocument();
    expect(within(table).getByText('admin-appt-1')).toBeInTheDocument();
    expect(within(table).getByText('Confirmed')).toBeInTheDocument();

    const cells = within(table).getAllByRole('cell');
    expect(cells.some((cell) => cell.getAttribute('data-label') === 'Patient')).toBe(true);
    expect(cells.some((cell) => cell.getAttribute('data-label') === 'Status')).toBe(true);

    const summary = screen.getByLabelText('Platform appointment summary');
    expect(summary).toHaveTextContent('Total appointments9');
    expect(summary).toHaveTextContent('Confirmed5');
    expect(summary).toHaveTextContent('Cancelled2');
    expect(summary).toHaveTextContent('Completed2');
    expect(summary).toHaveTextContent('Today3');
  });

  it('applies search, status and pagination filters through the admin API', async () => {
    const user = userEvent.setup();
    mockedAuth.getMe.mockResolvedValue({ user: adminUser, profile: null });
    renderAt('/admin/dashboard');
    await screen.findByRole('table', { name: /Platform appointments/i });

    await user.selectOptions(screen.getByLabelText('Status'), 'CANCELLED');
    await waitFor(() => {
      expect(mockedAppointments.getAdminAppointments).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'CANCELLED', page: 1 }),
        expect.anything(),
      );
    });

    await user.selectOptions(screen.getByLabelText('Doctor'), 'doctor-1');
    await waitFor(() => {
      expect(mockedAppointments.getAdminAppointments).toHaveBeenLastCalledWith(
        expect.objectContaining({ doctorId: 'doctor-1', page: 1 }),
        expect.anything(),
      );
    });

    await user.type(screen.getByLabelText('Search appointments'), 'Rahul');
    await waitFor(
      () => {
        expect(mockedAppointments.getAdminAppointments).toHaveBeenLastCalledWith(
          expect.objectContaining({ search: 'Rahul', page: 1 }),
          expect.anything(),
        );
      },
      { timeout: 2_000 },
    );

    await user.click(await screen.findByRole('button', { name: 'Page 2' }));
    await waitFor(() => {
      expect(mockedAppointments.getAdminAppointments).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2 }),
        expect.anything(),
      );
    });

    // Clearing filters resets all query values.
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => {
      expect(mockedAppointments.getAdminAppointments).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: '', status: '', doctorId: '', page: 1 }),
        expect.anything(),
      );
    });
  });

  it('shows an empty state when admin filters match no appointments', async () => {
    mockedAuth.getMe.mockResolvedValue({ user: adminUser, profile: null });
    mockedAppointments.getAdminAppointments.mockResolvedValue(
      makeAdminResult({
        appointments: [],
        pagination: { page: 1, limit: 8, total: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: false },
      }),
    );
    renderAt('/admin/dashboard');
    expect(await screen.findByRole('heading', { name: 'No appointments found' })).toBeInTheDocument();
  });
});
