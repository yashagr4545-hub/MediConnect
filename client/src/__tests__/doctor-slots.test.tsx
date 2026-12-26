import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from '../App';
import * as doctorService from '../services/doctorService';
import * as authService from '../services/authService';
import * as bookingService from '../services/bookingService';
import type { DoctorDetail, DoctorSlot, DoctorSlotsResult } from '../types/doctor';
import { formatLocalTimeRange, todayIsoDate } from '../utils/date';

vi.mock('../services/doctorService', () => ({
  listDoctors: vi.fn(),
  getDoctor: vi.fn(),
  getDoctorSlots: vi.fn(),
}));

vi.mock('../services/authService', () => ({
  register: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
  getMe: vi.fn(),
}));

vi.mock('../services/bookingService', () => ({
  createSlotHold: vi.fn(),
  getSlotHold: vi.fn(),
  releaseSlotHold: vi.fn(),
  createAppointment: vi.fn(),
}));

vi.mock('../services/socketClient', () => ({
  resetSocket: vi.fn(),
}));

const mocked = vi.mocked(doctorService);
vi.mocked(bookingService);

function addDaysIso(days: number): string {
  const date = new Date();
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

const DATE_A = addDaysIso(3);
const DATE_B = addDaysIso(5);

const doctor: DoctorDetail = {
  id: 'doctor-1',
  name: 'Dr. Rahul Mehta',
  specialty: 'Cardiology',
  experience: 15,
  fees: 900,
  profileImageUrl: null,
  qualifications: ['MBBS', 'MD (Cardiology)'],
  languages: ['English', 'Hindi'],
  clinicLocation: 'Sunrise Heart Centre',
  biography: 'Consultant cardiologist with a focus on preventive heart care.',
  availability: [
    { dayOfWeek: 1, startTime: '09:00', endTime: '11:00', slotDurationMinutes: 30 },
    { dayOfWeek: 3, startTime: '14:00', endTime: '15:00', slotDurationMinutes: 30 },
  ],
};

function slot(date: string, hour: number, minute: number, status: DoctorSlot['status']): DoctorSlot {
  const start = new Date(`${date}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000Z`);
  const end = new Date(start.getTime() + 30 * 60_000);
  return { startTime: start.toISOString(), endTime: end.toISOString(), status };
}

function makeSlotsResult(date: string, overrides: Partial<DoctorSlotsResult> = {}): DoctorSlotsResult {
  const slots: DoctorSlot[] = [
    slot(date, 9, 0, 'AVAILABLE'),
    slot(date, 9, 30, 'AVAILABLE'),
    slot(date, 10, 0, 'BOOKED'),
    slot(date, 10, 30, 'UNAVAILABLE'),
  ];
  return {
    doctor: {
      id: doctor.id,
      name: doctor.name,
      specialty: doctor.specialty,
      experience: doctor.experience,
      fees: doctor.fees,
      profileImageUrl: doctor.profileImageUrl,
      clinicLocation: doctor.clinicLocation,
      availability: doctor.availability,
    },
    date,
    timezone: 'UTC',
    slots,
    summary: { total: 4, available: 2, booked: 1, unavailable: 1 },
    ...overrides,
  };
}

function apiError(status: number, message: string) {
  return Object.assign(new Error(message), {
    isAxiosError: true,
    response: { status, data: { success: false, message } },
  });
}

function renderAt(path: string, state?: unknown) {
  return render(
    <MemoryRouter initialEntries={[state ? { pathname: path, state } : path]}>
      <App />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  vi.mocked(authService).getMe.mockRejectedValue(apiError(401, 'Authentication is required'));
  mocked.getDoctor.mockReset();
  mocked.getDoctorSlots.mockReset();
  mocked.getDoctor.mockResolvedValue(doctor);
  mocked.getDoctorSlots.mockImplementation((_id: string, date: string) => Promise.resolve(makeSlotsResult(date)));
});

describe('Doctor slots page - profile and availability', () => {
  it('shows the doctor profile and real slots for the selected date', async () => {
    renderAt(`/doctors/doctor-1?date=${DATE_A}`);

    expect(await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' })).toBeInTheDocument();
    expect(mocked.getDoctor).toHaveBeenCalledWith('doctor-1', expect.anything());
    expect(mocked.getDoctorSlots).toHaveBeenCalledWith('doctor-1', DATE_A, expect.anything());

    // Profile details
    expect(screen.getByText('Cardiology')).toBeInTheDocument();
    expect(screen.getByText('15 years')).toBeInTheDocument();
    expect(screen.getByText('900')).toBeInTheDocument();
    expect(screen.getByText('Sunrise Heart Centre')).toBeInTheDocument();
    expect(screen.getByText(/Consultant cardiologist/)).toBeInTheDocument();
    expect(screen.getByText('MBBS, MD (Cardiology)')).toBeInTheDocument();
    expect(screen.getByText('English, Hindi')).toBeInTheDocument();
    expect(screen.getByText('Monday')).toBeInTheDocument();
    expect(screen.getByText('Wednesday')).toBeInTheDocument();
    expect(screen.getByText(/Weekly hours are listed in UTC/)).toBeInTheDocument();

    // Date and slots
    expect(screen.getByLabelText(/appointment date/i)).toHaveValue(DATE_A);
    expect(screen.getByText(/Times are shown in your local time/i)).toBeInTheDocument();

    const slotGroup = screen.getByRole('group', { name: 'Time slots' });
    const buttons = within(slotGroup).getAllByRole('button');
    expect(buttons).toHaveLength(4);

    const availableButtons = buttons.filter((button) => !button.hasAttribute('disabled'));
    expect(availableButtons).toHaveLength(2);
    expect(availableButtons[0]).toHaveTextContent(
      formatLocalTimeRange(slot(DATE_A, 9, 0, 'AVAILABLE').startTime, slot(DATE_A, 9, 0, 'AVAILABLE').endTime),
    );
    expect(availableButtons[0]).toHaveTextContent('Available');
    expect(availableButtons[0]).toHaveAttribute('aria-pressed', 'false');

    const booked = within(slotGroup).getByRole('button', { name: /booked/i });
    expect(booked).toBeDisabled();
    const unavailable = within(slotGroup).getByRole('button', { name: /unavailable/i });
    expect(unavailable).toBeDisabled();

    expect(screen.getByText(/2 of 4 slots available/)).toBeInTheDocument();
    // No booking form is shown before a hold exists.
    expect(screen.queryByRole('button', { name: /confirm booking/i })).not.toBeInTheDocument();
  });

  it('asks a visitor to sign in as a patient when an available slot is selected', async () => {
    const user = userEvent.setup();
    renderAt(`/doctors/doctor-1?date=${DATE_A}`);
    await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' });

    const slotGroup = screen.getByRole('group', { name: 'Time slots' });
    const available = within(slotGroup)
      .getAllByRole('button')
      .filter((button) => !button.hasAttribute('disabled'))[0]!;

    await user.click(available);

    expect(bookingService.createSlotHold).not.toHaveBeenCalled();
    expect(screen.getByText('Patient sign-in required')).toBeInTheDocument();
    expect(screen.getByText(/Sign in as a patient to reserve this slot/)).toBeInTheDocument();
    const loginLink = screen.getByRole('link', { name: 'Log in as a patient' });
    expect(loginLink).toHaveAttribute('href', '/login');

    // The clicked slot is not shown as selected or held without a hold.
    expect(available).toHaveAttribute('aria-pressed', 'false');

    // Clicking a disabled booked slot does nothing.
    const booked = within(slotGroup).getByRole('button', { name: /booked/i });
    await user.click(booked);
    expect(booked).toBeDisabled();
    expect(bookingService.createSlotHold).not.toHaveBeenCalled();
  });

  it('loads new slots when the date changes and clears the sign-in prompt', async () => {
    const user = userEvent.setup();
    renderAt(`/doctors/doctor-1?date=${DATE_A}`);
    await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' });
    await screen.findByRole('group', { name: 'Time slots' });

    await user.click(screen.getAllByRole('button', { name: /available/i })[0]!);
    expect(screen.getByText('Patient sign-in required')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/appointment date/i), { target: { value: DATE_B } });

    await waitFor(() => {
      expect(mocked.getDoctorSlots).toHaveBeenCalledWith('doctor-1', DATE_B, expect.anything());
    });
    expect(await screen.findByRole('group', { name: 'Time slots' })).toBeInTheDocument();
    expect(screen.queryByText('Patient sign-in required')).not.toBeInTheDocument();
  });

  it('shows a loading state while slots are being fetched', async () => {
    let resolve!: (value: DoctorSlotsResult) => void;
    mocked.getDoctorSlots.mockReturnValue(
      new Promise((res) => {
        resolve = res;
      }),
    );

    renderAt(`/doctors/doctor-1?date=${DATE_A}`);

    expect(await screen.findByText('Loading slots...')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Time slots' })).not.toBeInTheDocument();

    resolve(makeSlotsResult(DATE_A));
    expect(await screen.findByRole('group', { name: 'Time slots' })).toBeInTheDocument();
  });

  it('shows the no-availability message when the doctor has no slots on the date', async () => {
    mocked.getDoctorSlots.mockResolvedValue(
      makeSlotsResult(DATE_A, { slots: [], summary: { total: 0, available: 0, booked: 0, unavailable: 0 } }),
    );

    renderAt(`/doctors/doctor-1?date=${DATE_A}`);

    expect(await screen.findByText('No available slots for this date. Try another date.')).toBeInTheDocument();
    expect(screen.getByText(/no consultation hours on the selected day/i)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Time slots' })).not.toBeInTheDocument();
  });

  it('shows a clear message when every slot is booked or held', async () => {
    const slots: DoctorSlot[] = [slot(DATE_A, 9, 0, 'BOOKED'), slot(DATE_A, 9, 30, 'UNAVAILABLE')];
    mocked.getDoctorSlots.mockResolvedValue(
      makeSlotsResult(DATE_A, { slots, summary: { total: 2, available: 0, booked: 1, unavailable: 1 } }),
    );

    renderAt(`/doctors/doctor-1?date=${DATE_A}`);

    expect(await screen.findAllByText('No available slots for this date. Try another date.')).not.toHaveLength(0);
    const slotGroup = screen.getByRole('group', { name: 'Time slots' });
    expect(within(slotGroup).getAllByRole('button')).toHaveLength(2);
    for (const button of within(slotGroup).getAllByRole('button')) {
      expect(button).toBeDisabled();
    }
  });

  it('shows a slot error with a working retry button', async () => {
    const user = userEvent.setup();
    mocked.getDoctorSlots.mockRejectedValueOnce(apiError(500, 'Slots are temporarily unavailable'));

    renderAt(`/doctors/doctor-1?date=${DATE_A}`);

    expect(await screen.findByText('We could not load slots')).toBeInTheDocument();
    expect(screen.getByText('Slots are temporarily unavailable')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('group', { name: 'Time slots' })).toBeInTheDocument();
    expect(mocked.getDoctorSlots).toHaveBeenCalledTimes(2);
  });

  it('defaults to today when no date is in the URL', async () => {
    renderAt('/doctors/doctor-1');
    await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' });
    await waitFor(() => {
      expect(mocked.getDoctorSlots).toHaveBeenCalledWith('doctor-1', todayIsoDate(), expect.anything());
    });
  });

  it('shows a not-found state for a missing or invalid doctor', async () => {
    mocked.getDoctor.mockRejectedValue(apiError(404, 'Doctor not found'));
    mocked.getDoctorSlots.mockRejectedValue(apiError(404, 'Doctor not found'));

    renderAt(`/doctors/missing-id?date=${DATE_A}`);

    expect(await screen.findByRole('heading', { name: 'Doctor not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Find a doctor' })).toHaveAttribute('href', '/doctors');
    expect(screen.queryByText('Doctor not found', { selector: '.alert-title' })).not.toBeInTheDocument();
  });

  it('keeps the discovery filters in the back link', async () => {
    renderAt('/doctors/doctor-1', { fromSearch: 'specialty=Cardiology&page=2' });
    await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' });
    expect(screen.getByRole('link', { name: /back to doctors/i })).toHaveAttribute(
      'href',
      '/doctors?specialty=Cardiology&page=2',
    );
  });
});
