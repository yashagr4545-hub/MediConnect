import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from '../App';
import * as doctorService from '../services/doctorService';
import * as authService from '../services/authService';
import * as bookingService from '../services/bookingService';
import type { Appointment, SlotHold } from '../types/booking';
import type { DoctorDetail, DoctorSlot, DoctorSlotsResult } from '../types/doctor';
import {
  validateAppointmentDate,
  validateAppointmentType,
} from '../utils/bookingValidation';
import { formatDisplayDate } from '../utils/date';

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

const mockedDoctors = vi.mocked(doctorService);
const mockedBooking = vi.mocked(bookingService);

function addDaysIso(days: number): string {
  const date = new Date();
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

const DATE_A = addDaysIso(4);
const DATE_B = addDaysIso(5);

const doctor: DoctorDetail = {
  id: 'doctor-1',
  name: 'Dr. Rahul Mehta',
  specialty: 'Cardiology',
  experience: 15,
  fees: 900,
  profileImageUrl: null,
  qualifications: ['MBBS'],
  languages: ['English'],
  clinicLocation: 'Sunrise Heart Centre',
  biography: 'Consultant cardiologist.',
  availability: [{ dayOfWeek: 1, startTime: '09:00', endTime: '11:00', slotDurationMinutes: 30 }],
};

function makeSlot(day: string, hour: number, minute: number, status: DoctorSlot['status']): DoctorSlot {
  const start = new Date(`${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000Z`);
  return { startTime: start.toISOString(), endTime: new Date(start.getTime() + 30 * 60_000).toISOString(), status };
}

const SLOT_9 = makeSlot(DATE_A, 9, 0, 'AVAILABLE');
const SLOT_930 = makeSlot(DATE_A, 9, 30, 'AVAILABLE');

function makeSlotsResult(): DoctorSlotsResult {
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
    date: DATE_A,
    timezone: 'UTC',
    slots: [SLOT_9, SLOT_930],
    summary: { total: 2, available: 2, booked: 0, unavailable: 0 },
  };
}

function makeHold(overrides: Partial<SlotHold> = {}): SlotHold {
  const now = Date.now();
  return {
    id: 'hold-1',
    doctorId: doctor.id,
    startTime: SLOT_9.startTime,
    endTime: SLOT_9.endTime,
    lockedUntil: new Date(now + 5 * 60_000).toISOString(),
    createdAt: new Date(now).toISOString(),
    status: 'ACTIVE',
    appointmentId: null,
    ...overrides,
  };
}

function makeAppointment(overrides: Partial<Appointment> = {}): Appointment {
  return {
    id: 'appointment-1',
    doctorId: doctor.id,
    patientId: 'patient-1',
    startTime: SLOT_9.startTime,
    endTime: SLOT_9.endTime,
    type: 'IN_PERSON',
    status: 'CONFIRMED',
    createdAt: new Date().toISOString(),
    doctor: {
      id: doctor.id,
      name: doctor.name,
      specialty: doctor.specialty,
      clinicLocation: doctor.clinicLocation,
      fees: doctor.fees,
    },
    ...overrides,
  };
}

function apiError(status: number, message: string, errors?: Array<{ field: string; message: string }>) {
  return Object.assign(new Error(message), {
    isAxiosError: true,
    response: { status, data: { success: false, message, ...(errors ? { errors } : {}) } },
  });
}

const patientUser = {
  id: 'user-1',
  name: 'Asha Rao',
  email: 'asha@example.com',
  role: 'PATIENT',
  profile: { id: 'patient-1', name: 'Asha Rao', contact: '+91 98765 43210' },
};

function renderPatientPage() {
  return render(
    <MemoryRouter initialEntries={[`/doctors/doctor-1?date=${DATE_A}`]}>
      <App />
    </MemoryRouter>,
  );
}

async function openBookingForm(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' });
  const slotGroup = await screen.findByRole('group', { name: 'Time slots' });
  const firstAvailable = within(slotGroup)
    .getAllByRole('button')
    .filter((button) => !button.hasAttribute('disabled'))[0]!;
  await user.click(firstAvailable);
  await screen.findByRole('heading', { name: 'Complete your booking' });
}

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  vi.mocked(authService).getMe.mockResolvedValue({
    user: patientUser,
    profile: patientUser.profile,
  } as never);
  mockedDoctors.getDoctor.mockResolvedValue(doctor);
  mockedDoctors.getDoctorSlots.mockImplementation(() => Promise.resolve(makeSlotsResult()));
  mockedBooking.createSlotHold.mockResolvedValue(makeHold());
  mockedBooking.getSlotHold.mockResolvedValue(makeHold());
  mockedBooking.releaseSlotHold.mockResolvedValue(makeHold({ status: 'RELEASED' }));
  mockedBooking.createAppointment.mockResolvedValue(makeAppointment());
});

describe('booking validation helpers', () => {
  it('validates appointment type against supported values', () => {
    expect(validateAppointmentType('')).toBe('Please select an appointment type.');
    expect(validateAppointmentType('   ')).toBe('Please select an appointment type.');
    expect(validateAppointmentType('PHONE')).toBe('Please select a supported appointment type.');
    expect(validateAppointmentType('IN_PERSON')).toBeNull();
    expect(validateAppointmentType('VIDEO')).toBeNull();
  });

  it('validates appointment date format, past dates and hold consistency', () => {
    const now = new Date(`${DATE_A}T08:00:00.000Z`);
    const holdStart = `${DATE_A}T09:00:00.000Z`;
    expect(validateAppointmentDate('', holdStart, now)).toBe('Appointment date is required.');
    expect(validateAppointmentDate('tomorrow', holdStart, now)).toBe('Enter a valid appointment date.');
    expect(validateAppointmentDate('2026-02-30', holdStart, now)).toBe('Enter a valid appointment date.');
    expect(validateAppointmentDate(DATE_B, holdStart, now)).toBe('Appointment date must match your held slot.');
    expect(validateAppointmentDate(DATE_A, holdStart, now)).toBeNull();

    const yesterday = addDaysIso(-1);
    const pastStart = `${yesterday}T09:00:00.000Z`;
    expect(validateAppointmentDate(yesterday, pastStart, new Date())).toBe('Select today or a later date.');
  });
});

describe('booking form validation and premium UI behaviour', () => {
  it('shows inline required-field errors, an error summary and focuses the first invalid field', async () => {
    const user = userEvent.setup();
    renderPatientPage();
    await openBookingForm(user);

    const name = screen.getByLabelText(/full name/i);
    const email = screen.getByLabelText(/email address/i);
    const contact = screen.getByLabelText(/contact number/i);
    await user.clear(name);
    await user.clear(email);
    await user.clear(contact);
    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));

    expect(mockedBooking.createAppointment).not.toHaveBeenCalled();
    expect(document.getElementById('booking-type-error')).toHaveTextContent(
      'Please select an appointment type.',
    );
    expect(document.getElementById('booking-patient-name-error')).toHaveTextContent(
      'Enter your full name',
    );
    expect(document.getElementById('booking-patient-email-error')).toHaveTextContent(
      'Enter your email address',
    );
    expect(document.getElementById('booking-patient-contact-error')).toHaveTextContent(
      'Enter your phone number',
    );
    expect(screen.getByText('Please check the highlighted fields.')).toBeInTheDocument();

    // The first invalid field is focused and the confirmation button is blocked.
    const inPerson = screen.getByRole('radio', { name: /in person/i });
    await waitFor(() => expect(inPerson).toHaveFocus());
    expect(inPerson).toHaveAttribute('aria-invalid', 'true');
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(email.getAttribute('aria-describedby')).toContain('booking-patient-email-error');
    expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeDisabled();

    // The valid hold is untouched and can still be used.
    expect(mockedBooking.createAppointment).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem('mediconnect.slotHold.doctor-1')).not.toBeNull();
  });

  it('requires an appointment type, selects it with the card control and clears the error', async () => {
    const user = userEvent.setup();
    renderPatientPage();
    await openBookingForm(user);

    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.getByRole('radio', { name: /in person/i })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: /video consultation/i })).not.toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));
    expect(await screen.findByText('Please select an appointment type.')).toBeInTheDocument();
    expect(mockedBooking.createAppointment).not.toHaveBeenCalled();

    const video = screen.getByRole('radio', { name: /video consultation/i });
    await user.click(video);
    expect(video).toBeChecked();
    expect(screen.getByRole('radio', { name: /in person/i })).not.toBeChecked();
    expect(screen.queryByText('Please select an appointment type.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeEnabled();
    // The summary reflects the selected option.
    expect(within(screen.getByRole('complementary', { name: 'Appointment summary' })).getByText('Video consultation')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));
    await waitFor(() => expect(mockedBooking.createAppointment).toHaveBeenCalledTimes(1));
    expect(mockedBooking.createAppointment.mock.calls[0]![0]).toMatchObject({ type: 'VIDEO' });
  });

  it('validates patient name, email and contact inline and clears each error after correction', async () => {
    const user = userEvent.setup();
    renderPatientPage();
    await openBookingForm(user);

    const name = screen.getByLabelText(/full name/i);
    const email = screen.getByLabelText(/email address/i);
    const contact = screen.getByLabelText(/contact number/i);

    // Whitespace-only name is rejected on blur.
    await user.clear(name);
    await user.type(name, '   ');
    await user.tab();
    expect(await screen.findByText('Enter your full name')).toBeInTheDocument();

    // Invalid email is rejected on blur, then cleared while typing a valid value.
    await user.clear(email);
    await user.type(email, 'not-an-email');
    await user.tab();
    await waitFor(() =>
      expect(document.getElementById('booking-patient-email-error')).toHaveTextContent(
        /enter a valid email address/i,
      ),
    );
    expect(email).toHaveAttribute('aria-invalid', 'true');
    await user.clear(email);
    await user.type(email, 'asha.rao@example.com');
    expect(document.getElementById('booking-patient-email-error')).toBeNull();
    expect(email).not.toHaveAttribute('aria-invalid');

    // Invalid contact number is rejected, then cleared after correction.
    await user.clear(contact);
    await user.type(contact, '123456');
    await user.tab();
    await waitFor(() =>
      expect(document.getElementById('booking-patient-contact-error')).toHaveTextContent(/7 to 15 digits/i),
    );
    await user.clear(contact);
    await user.type(contact, 'call-me');
    await waitFor(() =>
      expect(document.getElementById('booking-patient-contact-error')).toHaveTextContent(
        /digits, spaces, dashes or parentheses/i,
      ),
    );
    await user.clear(contact);
    await user.type(contact, '+91 98765 43210');
    expect(document.getElementById('booking-patient-contact-error')).toBeNull();
    expect(contact).not.toHaveAttribute('aria-invalid');

    // Correct the name: its error clears too.
    await user.clear(name);
    await user.type(name, 'Asha Rao');
    expect(document.getElementById('booking-patient-name-error')).toBeNull();
    expect(name).not.toHaveAttribute('aria-invalid');
  });

  it('locks the appointment date to the held slot and rejects a date mismatch', async () => {
    // Hold start time is on DATE_B, while the page selection is DATE_A.
    const mismatchedHold = makeHold({
      startTime: makeSlot(DATE_B, 9, 0, 'AVAILABLE').startTime,
      endTime: makeSlot(DATE_B, 9, 30, 'AVAILABLE').endTime,
    });
    mockedBooking.createSlotHold.mockResolvedValueOnce(mismatchedHold);
    const user = userEvent.setup();
    renderPatientPage();
    await openBookingForm(user);

    // The slot page date picker is disabled while a hold is active.
    const pageDate = document.getElementById('slot-date') as HTMLInputElement;
    expect(pageDate).toBeDisabled();
    const bookingDate = screen.getByLabelText(/appointment date/i, { selector: '#booking-date' });
    expect(bookingDate).toHaveAttribute('readonly');
    expect(bookingDate).toHaveValue(formatDisplayDate(DATE_A));

    await user.click(screen.getByRole('radio', { name: /in person/i }));
    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));

    expect(await screen.findByText('Appointment date must match your held slot.')).toBeInTheDocument();
    await waitFor(() => expect(bookingDate).toHaveFocus());
    expect(mockedBooking.createAppointment).not.toHaveBeenCalled();
  });

  it('maps backend validation errors to the matching fields and clears them when corrected', async () => {
    mockedBooking.createAppointment.mockRejectedValueOnce(
      apiError(422, 'Validation failed', [
        { field: 'patient.email', message: 'Enter a valid email address' },
        { field: 'patient.contact', message: 'Please enter a valid contact number with 7 to 15 digits' },
      ]),
    );
    const user = userEvent.setup();
    renderPatientPage();
    await openBookingForm(user);

    const email = screen.getByLabelText(/email address/i);
    const contact = screen.getByLabelText(/contact number/i);
    await user.click(screen.getByRole('radio', { name: /in person/i }));
    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));

    await waitFor(() =>
      expect(document.getElementById('booking-patient-email-error')).toHaveTextContent(
        'Enter a valid email address',
      ),
    );
    expect(document.getElementById('booking-patient-contact-error')).toHaveTextContent(
      'Please enter a valid contact number with 7 to 15 digits',
    );
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(contact).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Booking could not be completed')).toBeInTheDocument();
    expect(screen.getByText('Please correct the highlighted fields and try again.')).toBeInTheDocument();
    await waitFor(() => expect(email).toHaveFocus());
    expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeEnabled();

    // Editing the field replaces the server error with live validation and then clears it.
    await user.clear(email);
    expect(document.getElementById('booking-patient-email-error')).toHaveTextContent(
      'Enter your email address',
    );
    expect(document.getElementById('booking-patient-email-error')).not.toHaveTextContent(
      'Enter a valid email address',
    );
    await user.type(email, 'asha.rao@example.com');
    expect(document.getElementById('booking-patient-email-error')).toBeNull();
    expect(email).not.toHaveAttribute('aria-invalid');
    expect(contact).toHaveAttribute('aria-invalid', 'true');
  });

  it('disables confirmation while the hold status must be checked, then re-enables after verification', async () => {
    mockedBooking.createAppointment.mockRejectedValueOnce(apiError(500, 'Booking service is busy'));
    mockedBooking.getSlotHold.mockRejectedValueOnce(apiError(500, 'Status service unavailable'));
    const user = userEvent.setup();
    renderPatientPage();
    await openBookingForm(user);
    await user.click(screen.getByRole('radio', { name: /in person/i }));
    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));

    expect(await screen.findByText('Booking service is busy')).toBeInTheDocument();
    const checkButton = await screen.findByRole('button', { name: 'Check hold status' });
    expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeDisabled();
    expect(screen.getAllByText('Hold status needs checking').length).toBeGreaterThan(0);

    // Verification with the backend succeeds: the form can be submitted again.
    await user.click(checkButton);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Check hold status' })).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeEnabled();
    expect(screen.getAllByText('Slot reserved').length).toBeGreaterThan(0);
  });

  it('prevents submission when the hold expires and shows an understandable expired state', async () => {
    mockedBooking.createSlotHold.mockResolvedValueOnce(
      makeHold({ lockedUntil: new Date(Date.now() + 1200).toISOString() }),
    );
    const user = userEvent.setup();
    renderPatientPage();
    await openBookingForm(user);
    await user.click(screen.getByRole('radio', { name: /in person/i }));

    await waitFor(
      () => {
        expect(screen.getByText('Slot hold expired')).toBeInTheDocument();
      },
      { timeout: 5_000 },
    );
    expect(screen.getByText(/Your reservation has expired\. Please select another slot\./)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Complete your booking' })).not.toBeInTheDocument();
    expect(mockedBooking.createAppointment).not.toHaveBeenCalled();
  });

  it('keeps all booking controls labelled and operable by keyboard', async () => {
    const user = userEvent.setup();
    renderPatientPage();
    await openBookingForm(user);

    expect(screen.getByLabelText(/full name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/email address/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/contact number/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/appointment time/i)).toHaveAttribute('readonly');
    expect(screen.getByRole('complementary', { name: 'Appointment summary' })).toBeInTheDocument();

    const video = screen.getByRole('radio', { name: /video consultation/i });
    video.focus();
    await user.keyboard(' ');
    expect(video).toBeChecked();
    expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeEnabled();
  });
});
