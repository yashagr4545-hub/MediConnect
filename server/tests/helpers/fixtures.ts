import { Types } from 'mongoose';
import {
  Appointment,
  Doctor,
  Patient,
  Queue,
  SlotHold,
  User,
  Waitlist,
} from '../../src/models/index.js';

export const APPOINTMENT_DAY = new Date('2026-12-24T00:00:00.000Z');
export const SLOT_START = new Date('2026-12-24T09:00:00.000Z');
export const SLOT_END = new Date('2026-12-24T09:30:00.000Z');

export function uniqueEmail(label = 'user'): string {
  return `${label}-${new Types.ObjectId().toString()}@example.com`;
}

export async function createUser(overrides: Record<string, unknown> = {}) {
  return User.create({
    name: 'Asha Rao',
    email: uniqueEmail(),
    role: 'PATIENT',
    ...overrides,
  });
}

export async function createDoctorUser(overrides: Record<string, unknown> = {}) {
  return createUser({ name: 'Dr. Vikram Shah', role: 'DOCTOR', ...overrides });
}

export async function createDoctor(overrides: Record<string, unknown> = {}) {
  const user = overrides.userId ? null : await createDoctorUser();
  const doctor = await Doctor.create({
    userId: overrides.userId ?? user!._id,
    specialty: 'Cardiology',
    experience: 12,
    fees: 800,
    availability: [
      {
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '13:00',
        slotDurationMinutes: 30,
        isActive: true,
      },
      {
        dayOfWeek: 3,
        startTime: '14:00',
        endTime: '18:00',
        slotDurationMinutes: 20,
        isActive: true,
      },
    ],
    ...overrides,
  });
  return doctor;
}

export async function createPatient(overrides: Record<string, unknown> = {}) {
  const user = overrides.userId ? null : await createUser();
  return Patient.create({
    userId: overrides.userId ?? user!._id,
    name: 'Rohan Mehta',
    contact: '+91 98765 43210',
    ...overrides,
  });
}

export async function createAppointment(overrides: Record<string, unknown> = {}) {
  const doctor = overrides.doctorId ? null : await createDoctor();
  const patient = overrides.patientId ? null : await createPatient();
  return Appointment.create({
    doctorId: overrides.doctorId ?? doctor!._id,
    patientId: overrides.patientId ?? patient!._id,
    startTime: SLOT_START,
    endTime: SLOT_END,
    type: 'IN_PERSON',
    ...overrides,
  });
}

export async function createSlotHold(overrides: Record<string, unknown> = {}) {
  const doctor = overrides.doctorId ? null : await createDoctor();
  const patient = overrides.patientId ? null : await createPatient();
  return SlotHold.create({
    doctorId: overrides.doctorId ?? doctor!._id,
    patientId: overrides.patientId ?? patient!._id,
    startTime: SLOT_START,
    endTime: SLOT_END,
    lockedUntil: new Date(SLOT_START.getTime() + 5 * 60 * 1000),
    ...overrides,
  });
}

export async function createWaitlistEntry(overrides: Record<string, unknown> = {}) {
  const patient = overrides.patientId ? null : await createPatient();
  const doctor = overrides.doctorId ? null : await createDoctor();
  return Waitlist.create({
    patientId: overrides.patientId ?? patient!._id,
    doctorId: overrides.doctorId ?? doctor!._id,
    date: APPOINTMENT_DAY,
    ...overrides,
  });
}

export async function createQueueEntry(overrides: Record<string, unknown> = {}) {
  const appointment = overrides.appointmentId
    ? null
    : await createAppointment(overrides.doctorId ? { doctorId: overrides.doctorId } : {});
  const doctorId = overrides.doctorId ?? (appointment ? appointment.doctorId : undefined);
  return Queue.create({
    appointmentId: overrides.appointmentId ?? appointment!._id,
    doctorId,
    appointmentDate: overrides.appointmentDate ?? APPOINTMENT_DAY,
    tokenNumber: overrides.tokenNumber ?? 1,
    ...overrides,
  });
}

export function duplicateKeyError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { code?: number }).code === 11000);
}
