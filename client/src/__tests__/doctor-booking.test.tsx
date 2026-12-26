import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from '../App';
import * as doctorService from '../services/doctorService';
import * as authService from '../services/authService';
import * as bookingService from '../services/bookingService';
import type { Appointment, SlotHold } from '../types/booking';
import type { DoctorDetail, DoctorSlot, DoctorSlotsResult } from '../types/doctor';
import { formatDisplayDate, formatLocalTimeRange } from '../utils/date';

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

function makeSlot(hour: number, minute: number, status: DoctorSlot['status']): DoctorSlot {
  const start = new Date(`${DATE_A}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000Z`);
  const end = new Date(start.getTime() + 30 * 60_000);
  return { startTime: start.toISOString(), endTime: end.toISOString(), status };
}

const SLOT_9 = makeSlot(9, 0, 'AVAILABLE');
const SLOT_930 = makeSlot(9, 30, 'AVAILABLE');
const SLOT_10 = makeSlot(10, 0, 'BOOKED');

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
    slots: [SLOT_9, SLOT_930, SLOT_10],
    summary: { total: 3, available: 2, booked: 1, unavailable: 0 },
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

async function selectFirstAvailableSlot(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' });
  const slotGroup = await screen.findByRole('group', { name: 'Time slots' });
  const firstAvailable = within(slotGroup)
    .getAllByRole('button')
    .filter((button) => !button.hasAttribute('disabled'))[0]!;
  await user.click(firstAvailable);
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

describe('Slot hold and booking workflow', () => {
  it('selects an available slot, creates a hold and shows the booking form with countdown', async () => {
    let resolveHold!: (hold: SlotHold) => void;
    mockedBooking.createSlotHold.mockReturnValue(
      new Promise<SlotHold>((resolve) => {
        resolveHold = resolve;
      }),
    );
    const user = userEvent.setup();
    renderPatientPage();
    await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' });
    const slotGroup = await screen.findByRole('group', { name: 'Time slots' });
    const firstAvailable = within(slotGroup)
      .getAllByRole('button')
      .filter((button) => !button.hasAttribute('disabled'))[0]!;

    await user.click(firstAvailable);

    expect(mockedBooking.createSlotHold).toHaveBeenCalledWith('doctor-1', SLOT_9.startTime);
    // While pending, the request cannot be sent again and a loading state is shown.
    expect(firstAvailable).toBeDisabled();
    expect(firstAvailable).toHaveTextContent('Reserving...');
    expect(firstAvailable).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('heading', { name: 'Complete your booking' })).not.toBeInTheDocument();

    await user.click(firstAvailable);
    expect(mockedBooking.createSlotHold).toHaveBeenCalledTimes(1);

    resolveHold(makeHold());

    expect(await screen.findByRole('heading', { name: 'Complete your booking' })).toBeInTheDocument();
    const timer = screen.getByRole('timer');
    expect(timer).toHaveTextContent(/Time remaining:\s*0[45]:\d{2}/);
    expect(timer).toHaveAccessibleName(/Time remaining to complete booking/);

    // Selected slot is clear and its slot button is marked pressed.
    expect(screen.getByText('Selected slot')).toBeInTheDocument();
    expect(screen.getAllByText(/Dr\. Rahul Mehta/).length).toBeGreaterThan(1);
    expect(screen.getAllByText('Consultation fee').length).toBeGreaterThan(0);
    expect(within(screen.getByRole('complementary', { name: 'Appointment summary' })).getByText('900')).toBeInTheDocument();
    expect(screen.getAllByText(formatLocalTimeRange(SLOT_9.startTime, SLOT_9.endTime)).length).toBeGreaterThan(0);
    expect(firstAvailable).toHaveAttribute('aria-pressed', 'true');
    expect(firstAvailable).toHaveTextContent('Selected');
    // Other slots cannot be selected while the hold is active.
    expect(within(slotGroup).getByRole('button', { name: /available/i })).toBeDisabled();

    // Patient details are prefilled from the signed-in account.
    expect(screen.getByLabelText(/full name/i)).toHaveValue('Asha Rao');
    expect(screen.getByLabelText(/email address/i)).toHaveValue('asha@example.com');
    expect(screen.getByLabelText(/contact number/i)).toHaveValue('+91 98765 43210');

    // Accessible booking form controls. No appointment type is preselected.
    const inPerson = screen.getByRole('radio', { name: /in person/i });
    const video = screen.getByRole('radio', { name: /video consultation/i });
    expect(inPerson).not.toBeChecked();
    expect(video).not.toBeChecked();
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.getByLabelText(/appointment date/i, { selector: '#booking-date' })).toHaveValue(
      formatDisplayDate(DATE_A),
    );
    expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Release slot' })).toBeEnabled();
  });

  it('expires the hold when the countdown reaches zero and refreshes availability', async () => {
    mockedBooking.createSlotHold.mockResolvedValue(
      makeHold({ lockedUntil: new Date(Date.now() + 2_200).toISOString() }),
    );
    const user = userEvent.setup();
    renderPatientPage();
    await screen.findByRole('group', { name: 'Time slots' });
    const callsBefore = mockedDoctors.getDoctorSlots.mock.calls.length;
    await selectFirstAvailableSlot(user);

    expect(await screen.findByRole('heading', { name: 'Complete your booking' })).toBeInTheDocument();

    await waitFor(
      () => {
        expect(screen.getByText('Slot hold expired')).toBeInTheDocument();
      },
      { timeout: 5_000 },
    );

    // The booking form is gone, the slot is selectable again and availability is refreshed.
    expect(screen.queryByRole('heading', { name: 'Complete your booking' })).not.toBeInTheDocument();
    expect(screen.getByText(/Your reservation has expired/)).toBeInTheDocument();
    await waitFor(() => {
      expect(mockedDoctors.getDoctorSlots.mock.calls.length).toBeGreaterThan(callsBefore);
    });
    expect(mockedBooking.createAppointment).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem('mediconnect.slotHold.doctor-1')).toBeNull();
  });

  it('books the appointment successfully, shows confirmation and refreshes availability', async () => {
    mockedBooking.createAppointment.mockResolvedValueOnce(makeAppointment({ type: 'VIDEO' }));
    const user = userEvent.setup();
    renderPatientPage();
    await selectFirstAvailableSlot(user);
    await screen.findByRole('heading', { name: 'Complete your booking' });

    const callsBeforeBooking = mockedDoctors.getDoctorSlots.mock.calls.length;
    await user.click(screen.getByRole('radio', { name: /video consultation/i }));
    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));

    await waitFor(() => {
      expect(mockedBooking.createAppointment).toHaveBeenCalledTimes(1);
    });
    const [input, key] = mockedBooking.createAppointment.mock.calls[0]!;
    expect(input).toEqual({
      holdId: 'hold-1',
      doctorId: 'doctor-1',
      appointmentDate: DATE_A,
      type: 'VIDEO',
      patient: {
        name: 'Asha Rao',
        email: 'asha@example.com',
        contact: '+91 98765 43210',
      },
    });
    expect(typeof key).toBe('string');
    expect(key.length).toBeGreaterThan(5);

    expect(await screen.findByRole('heading', { name: 'Appointment booked' })).toBeInTheDocument();
    expect(screen.getByText(/Video consultation/)).toBeInTheDocument();
    expect(screen.getByText('appointment-1')).toBeInTheDocument();
    expect(screen.getByText(/Confirmed/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Complete your booking' })).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem('mediconnect.slotHold.doctor-1')).toBeNull();

    // Availability is reloaded after booking.
    await waitFor(() => {
      expect(mockedDoctors.getDoctorSlots.mock.calls.length).toBeGreaterThan(callsBeforeBooking);
    });
  });

  it('prevents duplicate submission while the booking request is pending', async () => {
    let resolveBooking!: (appointment: Appointment) => void;
    mockedBooking.createAppointment.mockReturnValue(
      new Promise<Appointment>((resolve) => {
        resolveBooking = resolve;
      }),
    );
    const user = userEvent.setup();
    renderPatientPage();
    await selectFirstAvailableSlot(user);
    await screen.findByRole('heading', { name: 'Complete your booking' });
    await user.click(screen.getByRole('radio', { name: /in person/i }));

    const submit = screen.getByRole('button', { name: 'Confirm booking' });
    fireEvent.click(submit);
    fireEvent.click(submit);
    fireEvent.click(submit);

    await waitFor(() => {
      expect(mockedBooking.createAppointment).toHaveBeenCalledTimes(1);
    });
    const pending = screen.getByRole('button', { name: 'Booking appointment...' });
    expect(pending).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Release slot' })).toBeDisabled();

    resolveBooking(makeAppointment());
    expect(await screen.findByRole('heading', { name: 'Appointment booked' })).toBeInTheDocument();
    expect(mockedBooking.createAppointment).toHaveBeenCalledTimes(1);
  });

  it('shows a booking failure, keeps the form when the hold is still valid and allows retry', async () => {
    mockedBooking.createAppointment.mockRejectedValueOnce(apiError(500, 'Booking service is busy'));
    const user = userEvent.setup();
    renderPatientPage();
    await selectFirstAvailableSlot(user);
    await screen.findByRole('heading', { name: 'Complete your booking' });

    await user.click(screen.getByRole('radio', { name: /video consultation/i }));
    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));

    expect(await screen.findByText('Booking could not be completed')).toBeInTheDocument();
    expect(screen.getByText('Booking service is busy')).toBeInTheDocument();
    expect(mockedBooking.getSlotHold).toHaveBeenCalledWith('hold-1');
    // Form remains with the chosen type and can be submitted again.
    expect(screen.getByRole('heading', { name: 'Complete your booking' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /video consultation/i })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Confirm booking' })).toBeEnabled();

    mockedBooking.createAppointment.mockResolvedValueOnce(makeAppointment({ type: 'VIDEO' }));
    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));
    expect(await screen.findByRole('heading', { name: 'Appointment booked' })).toBeInTheDocument();
  });

  it('clears the form and shows the expired state when booking fails because the hold expired', async () => {
    mockedBooking.createAppointment.mockRejectedValueOnce(
      apiError(409, 'This slot hold has expired. Select the slot again to book.'),
    );
    mockedBooking.getSlotHold.mockResolvedValueOnce(makeHold({ status: 'EXPIRED' }));
    const user = userEvent.setup();
    renderPatientPage();
    await screen.findByRole('group', { name: 'Time slots' });
    const callsBefore = mockedDoctors.getDoctorSlots.mock.calls.length;
    await selectFirstAvailableSlot(user);
    await screen.findByRole('heading', { name: 'Complete your booking' });
    await user.click(screen.getByRole('radio', { name: /in person/i }));

    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));

    await waitFor(() => {
      expect(screen.getByText('Slot hold expired')).toBeInTheDocument();
    });
    expect(screen.queryByRole('heading', { name: 'Complete your booking' })).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem('mediconnect.slotHold.doctor-1')).toBeNull();
    await waitFor(() => {
      expect(mockedDoctors.getDoctorSlots.mock.calls.length).toBeGreaterThan(callsBefore);
    });
  });

  it('handles a slot conflict: shows a clear message, refreshes slots and shows no fake hold', async () => {
    mockedBooking.createSlotHold.mockRejectedValueOnce(
      apiError(409, 'This slot is already booked. Please choose another time.'),
    );
    const user = userEvent.setup();
    renderPatientPage();
    const callsBefore = mockedDoctors.getDoctorSlots.mock.calls.length;

    await selectFirstAvailableSlot(user);

    expect(await screen.findByText('We could not reserve this slot')).toBeInTheDocument();
    expect(screen.getByText('This slot is already booked. Please choose another time.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Complete your booking' })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(mockedDoctors.getDoctorSlots.mock.calls.length).toBeGreaterThan(callsBefore);
    });
  });

  it('restores an active hold after a page refresh and reuses its idempotency key', async () => {
    window.sessionStorage.setItem(
      'mediconnect.slotHold.doctor-1',
      JSON.stringify({ holdId: 'hold-restored', doctorId: 'doctor-1', date: DATE_A, bookingKey: 'stored-key' }),
    );
    mockedBooking.getSlotHold.mockResolvedValueOnce(makeHold({ id: 'hold-restored' }));
    const user = userEvent.setup();
    renderPatientPage();

    expect(await screen.findByRole('heading', { name: 'Complete your booking' })).toBeInTheDocument();
    expect(mockedBooking.getSlotHold).toHaveBeenCalledWith('hold-restored', expect.anything());
    expect(screen.getByRole('timer')).toHaveTextContent(/Time remaining:\s*0[45]:\d{2}/);

    await user.click(screen.getByRole('radio', { name: /in person/i }));
    await user.click(screen.getByRole('button', { name: 'Confirm booking' }));
    await waitFor(() => {
      expect(mockedBooking.createAppointment).toHaveBeenCalledWith(
        expect.objectContaining({
          holdId: 'hold-restored',
          doctorId: 'doctor-1',
          appointmentDate: DATE_A,
          type: 'IN_PERSON',
        }),
        'stored-key',
      );
    });
    expect(await screen.findByRole('heading', { name: 'Appointment booked' })).toBeInTheDocument();
  });

  it('clears a restored hold that has already expired', async () => {
    window.sessionStorage.setItem(
      'mediconnect.slotHold.doctor-1',
      JSON.stringify({ holdId: 'hold-old', doctorId: 'doctor-1', date: DATE_A, bookingKey: 'old-key' }),
    );
    mockedBooking.getSlotHold.mockResolvedValueOnce(makeHold({ id: 'hold-old', status: 'EXPIRED' }));
    renderPatientPage();

    expect(await screen.findByText('Slot hold expired')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Complete your booking' })).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem('mediconnect.slotHold.doctor-1')).toBeNull();
  });

  it('releases a hold voluntarily and refreshes availability', async () => {
    const user = userEvent.setup();
    renderPatientPage();
    await selectFirstAvailableSlot(user);
    await screen.findByRole('heading', { name: 'Complete your booking' });
    const callsBefore = mockedDoctors.getDoctorSlots.mock.calls.length;

    await user.click(screen.getByRole('button', { name: 'Release slot' }));

    await waitFor(() => {
      expect(mockedBooking.releaseSlotHold).toHaveBeenCalledWith('hold-1');
    });
    expect(screen.queryByRole('heading', { name: 'Complete your booking' })).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem('mediconnect.slotHold.doctor-1')).toBeNull();
    await waitFor(() => {
      expect(mockedDoctors.getDoctorSlots.mock.calls.length).toBeGreaterThan(callsBefore);
    });
  });

  it('rejects a doctor account with a clear message instead of creating a hold', async () => {
    vi.mocked(authService).getMe.mockResolvedValue({
      user: {
        id: 'user-doc',
        name: 'Dr. Vikram Shah',
        email: 'vikram@example.com',
        role: 'DOCTOR',
        profile: { id: 'doctor-9', specialty: 'Neurology', experience: 9, fees: 600, availability: [] },
      },
      profile: null,
    } as never);
    const user = userEvent.setup();
    renderPatientPage();

    await selectFirstAvailableSlot(user);

    expect(
      await screen.findByText(/Only patient accounts can reserve appointments/),
    ).toBeInTheDocument();
    expect(mockedBooking.createSlotHold).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: 'Complete your booking' })).not.toBeInTheDocument();
  });
});
