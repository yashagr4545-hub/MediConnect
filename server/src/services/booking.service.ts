import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { Appointment, Doctor, Patient, SlotHold, User } from '../models/index.js';
import {
  APPOINTMENT_STATUSES,
  type AppointmentStatus,
  type AppointmentType,
  type IDoctorAvailability,
} from '../types/database.types.js';
import { ApiError } from '../utils/ApiError.js';
import { formatIsoDate, parseTimeToMinutes, startOfUtcDay } from '../utils/date.js';
import { isTransactionUnsupported } from './auth.service.js';
import { scheduleLockKey, withScheduleLock } from './scheduleLock.service.js';
import { markWaitlistBooked } from './waitlist.service.js';
import { emitAppointmentUpdated } from '../sockets/emitter.js';
import type { BookingPatientDetails } from '../validators/booking.validators.js';

const MS_PER_DAY = 86_400_000;
const MAX_DAYS_AHEAD = 366;
const ACTIVE_APPOINTMENT_STATUSES: AppointmentStatus[] = [
  APPOINTMENT_STATUSES.PENDING,
  APPOINTMENT_STATUSES.CONFIRMED,
];

export type HoldStatus = 'ACTIVE' | 'CONSUMED' | 'RELEASED' | 'EXPIRED';

export interface PublicSlotHold {
  id: string;
  doctorId: string;
  startTime: string;
  endTime: string;
  lockedUntil: string;
  createdAt: string;
  status: HoldStatus;
  appointmentId: string | null;
}

export interface PublicAppointmentDoctor {
  id: string;
  name: string;
  specialty: string;
  clinicLocation: string | null;
  fees: number;
}

export interface PublicAppointment {
  id: string;
  doctorId: string;
  patientId: string;
  startTime: string;
  endTime: string;
  type: AppointmentType;
  status: AppointmentStatus;
  createdAt: string;
  doctor: PublicAppointmentDoctor | null;
}

export interface PatientIdentity {
  id: string;
  name: string;
  contact: string;
}

interface HoldRecord {
  _id: mongoose.Types.ObjectId;
  doctorId: mongoose.Types.ObjectId;
  patientId: mongoose.Types.ObjectId;
  startTime: Date;
  endTime: Date;
  lockedUntil: Date;
  createdAt: Date;
  active?: boolean;
  consumedAt?: Date | null;
  appointmentId?: mongoose.Types.ObjectId | null;
  bookingKey?: string | null;
  releasedAt?: Date | null;
}

interface SlotRange {
  date: Date;
  start: Date;
  end: Date;
}

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { code?: number }).code === 11000);
}

function isObjectIdString(value: string): boolean {
  return /^[a-fA-F0-9]{24}$/.test(value);
}

function invalidField(field: string, message: string): ApiError {
  return ApiError.unprocessable('Validation failed', [{ field, message }]);
}

/** Detect a replica set or mongos deployment that supports multi-document transactions. */
let transactionSupport: boolean | null = null;
async function databaseSupportsTransactions(): Promise<boolean> {
  if (transactionSupport !== null) return transactionSupport;
  const db = mongoose.connection.db;
  if (!db) return false;
  const hello = (await db.admin().command({ hello: 1 })) as { setName?: string; msg?: string };
  transactionSupport = Boolean(hello.setName) || hello.msg === 'isdbgrid';
  return transactionSupport;
}

/** Test hook: forget the cached transaction capability after a reconnect. */
export function resetTransactionSupportCache(): void {
  transactionSupport = null;
}

/** Resolve the Patient profile of an authenticated PATIENT user. */
export async function resolvePatientForUser(userId: string): Promise<PatientIdentity> {
  if (!isObjectIdString(userId)) {
    throw ApiError.forbidden('Only patient accounts can reserve appointments');
  }
  const patient = await Patient.findOne({ userId }).select('name contact').lean();
  if (!patient) {
    throw ApiError.forbidden('A patient profile is required to reserve appointments');
  }
  return { id: String(patient._id), name: patient.name, contact: patient.contact };
}

function holdStatus(hold: Pick<HoldRecord, 'lockedUntil' | 'consumedAt' | 'releasedAt'>, now: Date): HoldStatus {
  if (hold.consumedAt) return 'CONSUMED';
  if (hold.releasedAt) return 'RELEASED';
  if (hold.lockedUntil.getTime() <= now.getTime()) return 'EXPIRED';
  return 'ACTIVE';
}

function toPublicHold(hold: HoldRecord, now: Date): PublicSlotHold {
  return {
    id: String(hold._id),
    doctorId: String(hold.doctorId),
    startTime: hold.startTime.toISOString(),
    endTime: hold.endTime.toISOString(),
    lockedUntil: hold.lockedUntil.toISOString(),
    createdAt: hold.createdAt instanceof Date ? hold.createdAt.toISOString() : new Date().toISOString(),
    status: holdStatus(hold, now),
    appointmentId: hold.appointmentId ? String(hold.appointmentId) : null,
  };
}

async function findActiveDoctor(doctorId: string) {
  if (!isObjectIdString(doctorId)) {
    throw invalidField('doctorId', 'Enter a valid doctor ID');
  }
  const doctor = await Doctor.findById(doctorId).lean();
  if (!doctor) {
    throw ApiError.notFound('Doctor not found');
  }
  const user = await User.findById(doctor.userId).select('role isActive').lean();
  if (!user || user.role !== 'DOCTOR' || user.isActive !== true) {
    throw ApiError.notFound('Doctor not found');
  }
  return doctor;
}

/**
 * Verify that a start time is a real generated slot of the doctor's active
 * weekly schedule (UTC calendar date and UTC weekday, same rule as Phase 04).
 */
function computeSlotForStart(
  availability: IDoctorAvailability[] | undefined,
  start: Date,
): SlotRange | null {
  if (!(start instanceof Date) || Number.isNaN(start.getTime())) return null;
  const date = startOfUtcDay(start);
  const offsetMs = start.getTime() - date.getTime();
  if (offsetMs < 0 || offsetMs % 60_000 !== 0) return null;
  const startMinutes = offsetMs / 60_000;
  const weekday = date.getUTCDay();

  for (const schedule of availability ?? []) {
    if (schedule.isActive === false || schedule.dayOfWeek !== weekday) continue;
    const scheduleStart = parseTimeToMinutes(schedule.startTime);
    const scheduleEnd = parseTimeToMinutes(schedule.endTime);
    const duration = Number(schedule.slotDurationMinutes);
    if (scheduleStart === null || scheduleEnd === null || !Number.isFinite(duration) || duration <= 0) continue;
    if (startMinutes < scheduleStart || startMinutes + duration > scheduleEnd) continue;
    if ((startMinutes - scheduleStart) % duration !== 0) continue;
    return {
      date,
      start: new Date(date.getTime() + startMinutes * 60_000),
      end: new Date(date.getTime() + (startMinutes + duration) * 60_000),
    };
  }
  return null;
}

/** Reject malformed, past, or too-far-future start times. */
function assertBookableStartTime(start: Date, now: Date): void {
  if (!(start instanceof Date) || Number.isNaN(start.getTime())) {
    throw invalidField('startTime', 'Enter a valid date and time');
  }
  if (start.getTime() <= now.getTime()) {
    throw invalidField('startTime', 'Select a time slot in the future');
  }
  const today = startOfUtcDay(now);
  const lastAllowedDay = today.getTime() + MAX_DAYS_AHEAD * MS_PER_DAY;
  if (startOfUtcDay(start).getTime() > lastAllowedDay) {
    throw invalidField('startTime', 'Select a time within the next year');
  }
}

export interface CreateHoldInput {
  doctorId: string;
  startTime: Date;
}

export interface CreateHoldResult {
  hold: PublicSlotHold;
  created: boolean;
}

/**
 * Atomically reserve a doctor slot for one patient.
 *
 * All conflict checks and the insert run while this process owns the
 * doctor/day guard document, so concurrent requests (also from other server
 * instances) are serialized. Expired holds are marked inactive before the
 * insert, which frees both the overlap check and the partial unique index.
 */
export async function createSlotHold(patientId: string, input: CreateHoldInput): Promise<CreateHoldResult> {
  if (!isObjectIdString(patientId)) {
    throw ApiError.forbidden('A patient profile is required to reserve appointments');
  }
  const patientObjectId = new mongoose.Types.ObjectId(patientId);
  assertBookableStartTime(input.startTime, new Date());
  if (!isObjectIdString(input.doctorId)) {
    throw invalidField('doctorId', 'Enter a valid doctor ID');
  }

  const dayKey = formatIsoDate(startOfUtcDay(input.startTime));
  const lockKey = scheduleLockKey(input.doctorId, dayKey);

  return withScheduleLock(lockKey, async () => {
    const now = new Date();
    assertBookableStartTime(input.startTime, now);

    const doctor = await findActiveDoctor(input.doctorId);
    const slot = computeSlotForStart(doctor.availability, input.startTime);
    if (!slot) {
      throw invalidField('startTime', "Select a time from the doctor's schedule");
    }

    // Expired holds never block a new reservation, even when TTL deletion has
    // not removed their documents yet. Mark them inactive so the partial
    // unique index on active holds accepts the new document.
    await SlotHold.updateMany(
      {
        doctorId: doctor._id,
        active: true,
        lockedUntil: { $lte: now },
        startTime: { $lt: slot.end },
        endTime: { $gt: slot.start },
      },
      { $set: { active: false, releasedAt: now } },
    );

    // Same patient, same slot: return the existing active hold (safe retry).
    const ownHold = (await SlotHold.findOne({
      doctorId: doctor._id,
      patientId: patientObjectId,
      active: true,
      lockedUntil: { $gt: now },
      startTime: { $lt: slot.end },
      endTime: { $gt: slot.start },
    }).lean()) as HoldRecord | null;
    if (ownHold) {
      if (
        ownHold.startTime.getTime() === slot.start.getTime() &&
        ownHold.endTime.getTime() === slot.end.getTime()
      ) {
        return { hold: toPublicHold(ownHold, now), created: false };
      }
      throw ApiError.conflict('You already have a hold on an overlapping slot. Release it or wait until it expires.');
    }

    // Any other active hold with an overlapping interval blocks this slot.
    const heldByOther = await SlotHold.exists({
      doctorId: doctor._id,
      active: true,
      lockedUntil: { $gt: now },
      startTime: { $lt: slot.end },
      endTime: { $gt: slot.start },
    });
    if (heldByOther) {
      throw ApiError.conflict('This slot is on hold for another patient. Please choose another time.');
    }

    const booked = await Appointment.exists({
      doctorId: doctor._id,
      status: { $in: ACTIVE_APPOINTMENT_STATUSES },
      startTime: { $lt: slot.end },
      endTime: { $gt: slot.start },
    });
    if (booked) {
      throw ApiError.conflict('This slot is already booked. Please choose another time.');
    }

    try {
      const created = await SlotHold.create({
        doctorId: doctor._id,
        patientId: patientObjectId,
        startTime: slot.start,
        endTime: slot.end,
        lockedUntil: new Date(now.getTime() + env.SLOT_HOLD_DURATION_MS),
        active: true,
        consumedAt: null,
        appointmentId: null,
        bookingKey: null,
        releasedAt: null,
      });
      return { hold: toPublicHold(created.toObject() as unknown as HoldRecord, now), created: true };
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw ApiError.conflict('This slot is on hold for another patient. Please choose another time.');
      }
      throw error;
    }
  });
}

/** Current state of one hold, visible only to the patient who owns it. */
export async function getSlotHold(patientId: string, holdId: string): Promise<PublicSlotHold> {
  if (!isObjectIdString(holdId)) {
    throw invalidField('holdId', 'Enter a valid hold ID');
  }
  const hold = (await SlotHold.findById(holdId).lean()) as HoldRecord | null;
  if (!hold) {
    throw ApiError.notFound('Slot hold not found');
  }
  if (String(hold.patientId) !== patientId) {
    throw ApiError.forbidden('You do not have permission to access this slot hold');
  }
  return toPublicHold(hold, new Date());
}

/**
 * Release a hold. Safe to repeat: an already released or expired hold stays
 * released and the slot is free again immediately. A consumed hold cannot be
 * released.
 */
export async function releaseSlotHold(patientId: string, holdId: string): Promise<PublicSlotHold> {
  if (!isObjectIdString(holdId)) {
    throw invalidField('holdId', 'Enter a valid hold ID');
  }
  const hold = (await SlotHold.findById(holdId).lean()) as HoldRecord | null;
  if (!hold) {
    throw ApiError.notFound('Slot hold not found');
  }
  if (String(hold.patientId) !== patientId) {
    throw ApiError.forbidden('You do not have permission to access this slot hold');
  }

  const now = new Date();
  const status = holdStatus(hold, now);
  if (status === 'CONSUMED') {
    throw ApiError.conflict('This hold was already used for an appointment.');
  }
  if (status === 'RELEASED') {
    return toPublicHold(hold, now);
  }
  if (status === 'EXPIRED') {
    await SlotHold.updateOne({ _id: hold._id, active: true }, { $set: { active: false } });
    return toPublicHold({ ...hold, active: false }, now);
  }

  const released = (await SlotHold.findOneAndUpdate(
    {
      _id: hold._id,
      patientId: hold.patientId,
      active: true,
      lockedUntil: { $gt: now },
      consumedAt: null,
    },
    { $set: { active: false, releasedAt: now } },
    { returnDocument: 'after', lean: true },
  )) as HoldRecord | null;
  if (released) {
    return toPublicHold(released, now);
  }

  const fresh = (await SlotHold.findById(hold._id).lean()) as HoldRecord | null;
  if (!fresh) {
    throw ApiError.notFound('Slot hold not found');
  }
  const freshStatus = holdStatus(fresh, new Date());
  if (freshStatus === 'CONSUMED') {
    throw ApiError.conflict('This hold was already used for an appointment.');
  }
  return toPublicHold(fresh, new Date());
}

async function loadDoctorSummary(doctorId: unknown): Promise<PublicAppointmentDoctor | null> {
  if (!doctorId || !mongoose.isValidObjectId(doctorId)) return null;
  const doctor = await Doctor.findById(doctorId).lean();
  if (!doctor) return null;
  const user = await User.findById(doctor.userId).select('name').lean();
  return {
    id: String(doctor._id),
    name: user?.name ?? 'Doctor',
    specialty: doctor.specialty,
    clinicLocation: doctor.clinicLocation ?? null,
    fees: doctor.fees,
  };
}

function toPublicAppointment(
  appointment: {
    _id: unknown;
    doctorId: unknown;
    patientId: unknown;
    startTime: Date;
    endTime: Date;
    type: AppointmentType;
    status: AppointmentStatus;
    createdAt?: Date;
  },
  doctor: PublicAppointmentDoctor | null,
): PublicAppointment {
  return {
    id: String(appointment._id),
    doctorId: String(appointment.doctorId),
    patientId: String(appointment.patientId),
    startTime: appointment.startTime.toISOString(),
    endTime: appointment.endTime.toISOString(),
    type: appointment.type,
    status: appointment.status,
    createdAt:
      appointment.createdAt instanceof Date ? appointment.createdAt.toISOString() : new Date().toISOString(),
    doctor,
  };
}

export interface CreateAppointmentInput {
  holdId: string;
  doctorId: string;
  appointmentDate: Date;
  type: AppointmentType;
  patient: BookingPatientDetails;
}

/**
 * The appointment date sent by the client must be the UTC calendar date of
 * the held slot and must not be in the past. The hold remains the source of
 * truth for the exact start time.
 */
function assertAppointmentDateMatchesHold(inputDate: Date, holdStart: Date): void {
  if (!(inputDate instanceof Date) || Number.isNaN(inputDate.getTime())) {
    throw invalidField('appointmentDate', 'Enter a valid appointment date');
  }
  const holdDay = startOfUtcDay(holdStart);
  if (inputDate.getTime() !== holdDay.getTime()) {
    throw invalidField('appointmentDate', 'Appointment date must match your held slot');
  }
}

function assertAppointmentDateNotPast(inputDate: Date, now: Date): void {
  const today = startOfUtcDay(now);
  if (inputDate.getTime() < today.getTime()) {
    throw invalidField('appointmentDate', 'Select today or a later date');
  }
}

export interface CreateAppointmentResult {
  appointment: PublicAppointment;
  created: boolean;
}

async function existingAppointmentForReplay(hold: HoldRecord): Promise<PublicAppointment | null> {
  if (!hold.appointmentId) return null;
  const appointment = await Appointment.findById(hold.appointmentId).lean();
  if (!appointment) return null;
  return toPublicAppointment(appointment, await loadDoctorSummary(appointment.doctorId));
}

/**
 * Convert a valid hold of the authenticated patient into an appointment.
 *
 * Runs under the same doctor/day guard as hold creation, so no other request
 * can claim the slot while the hold is consumed. When MongoDB supports
 * transactions, appointment creation and hold consumption commit together.
 * On a standalone server the two writes are compensated on failure: the
 * appointment is removed if the hold cannot be consumed, so no partial state
 * remains.
 *
 * A repeated request with the same Idempotency-Key returns the original
 * appointment (200) instead of creating a duplicate.
 */
export async function bookAppointment(
  patientId: string,
  input: CreateAppointmentInput,
  idempotencyKey?: string,
): Promise<CreateAppointmentResult> {
  if (!isObjectIdString(patientId)) {
    throw ApiError.forbidden('A patient profile is required to book appointments');
  }
  if (!isObjectIdString(input.holdId)) {
    throw invalidField('holdId', 'Enter a valid hold ID');
  }
  const bookingKey = idempotencyKey?.trim() ? idempotencyKey.trim().slice(0, 100) : null;

  const initial = (await SlotHold.findById(input.holdId).lean()) as HoldRecord | null;
  if (!initial) {
    throw ApiError.notFound('Slot hold not found');
  }
  if (String(initial.patientId) !== patientId) {
    throw ApiError.forbidden('This slot hold belongs to another patient.');
  }
  if (!isObjectIdString(input.doctorId)) {
    throw invalidField('doctorId', 'Enter a valid doctor ID');
  }
  if (String(initial.doctorId) !== input.doctorId) {
    throw invalidField('doctorId', 'Selected doctor does not match the held slot');
  }
  assertAppointmentDateMatchesHold(input.appointmentDate, initial.startTime);
  const dayKey = formatIsoDate(startOfUtcDay(initial.startTime));
  const lockKey = scheduleLockKey(String(initial.doctorId), dayKey);

  return withScheduleLock(lockKey, async () => {
    const now = new Date();
    const hold = (await SlotHold.findById(input.holdId).lean()) as HoldRecord | null;
    if (!hold) {
      throw ApiError.notFound('Slot hold not found');
    }
    if (String(hold.patientId) !== patientId) {
      throw ApiError.forbidden('This slot hold belongs to another patient.');
    }
    // Re-check the doctor and date immediately before confirmation.
    if (String(hold.doctorId) !== input.doctorId) {
      throw invalidField('doctorId', 'Selected doctor does not match the held slot');
    }
    assertAppointmentDateMatchesHold(input.appointmentDate, hold.startTime);

    if (hold.consumedAt) {
      if (bookingKey && hold.bookingKey && hold.bookingKey === bookingKey) {
        const replay = await existingAppointmentForReplay(hold);
        if (replay) return { appointment: replay, created: false };
      }
      throw ApiError.conflict('This slot hold was already used. Select a new slot to book another appointment.');
    }
    if (hold.releasedAt) {
      throw ApiError.conflict('This slot hold was released. Select the slot again to book.');
    }
    if (hold.active === false) {
      throw ApiError.conflict('This slot hold is no longer valid. Select the slot again to book.');
    }
    if (hold.lockedUntil.getTime() <= now.getTime()) {
      await SlotHold.updateOne({ _id: hold._id, active: true }, { $set: { active: false } });
      throw ApiError.conflict('This slot hold has expired. Select the slot again to book.');
    }
    assertAppointmentDateNotPast(input.appointmentDate, now);
    if (hold.startTime.getTime() <= now.getTime()) {
      await SlotHold.updateOne({ _id: hold._id, active: true }, { $set: { active: false, releasedAt: now } });
      throw ApiError.conflict('This appointment time has already passed. Select another slot.');
    }

    const doctor = await findActiveDoctor(String(hold.doctorId));
    const holdDurationMs = hold.endTime.getTime() - hold.startTime.getTime();
    if (!Number.isFinite(holdDurationMs) || holdDurationMs <= 0) {
      throw ApiError.conflict('This slot hold has an invalid duration. Select another slot.');
    }
    const slot = computeSlotForStart(doctor.availability, hold.startTime);
    if (
      !slot ||
      slot.start.getTime() !== hold.startTime.getTime() ||
      slot.end.getTime() !== hold.endTime.getTime()
    ) {
      throw ApiError.conflict("This time or duration is no longer part of the doctor's schedule. Select another slot.");
    }
    const expectedDurationMs = slot.end.getTime() - slot.start.getTime();
    if (expectedDurationMs <= 0 || holdDurationMs !== expectedDurationMs) {
      throw ApiError.conflict("The appointment duration does not match the doctor's schedule. Select another slot.");
    }

    // Recheck all conflicts immediately before writing.
    const alreadyBooked = await Appointment.exists({
      doctorId: hold.doctorId,
      status: { $in: ACTIVE_APPOINTMENT_STATUSES },
      startTime: { $lt: hold.endTime },
      endTime: { $gt: hold.startTime },
    });
    if (alreadyBooked) {
      throw ApiError.conflict('This slot is already booked. Please choose another time.');
    }
    const otherHold = await SlotHold.exists({
      _id: { $ne: hold._id },
      doctorId: hold.doctorId,
      active: true,
      lockedUntil: { $gt: now },
      startTime: { $lt: hold.endTime },
      endTime: { $gt: hold.startTime },
    });
    if (otherHold) {
      throw ApiError.conflict('This slot is reserved by another patient. Please choose another time.');
    }

    const appointmentId = new mongoose.Types.ObjectId();
    const appointmentDoc = {
      _id: appointmentId,
      doctorId: hold.doctorId,
      patientId: hold.patientId,
      startTime: hold.startTime,
      endTime: hold.endTime,
      type: input.type,
      status: APPOINTMENT_STATUSES.CONFIRMED,
    };
    const holdFilter = {
      _id: hold._id,
      patientId: hold.patientId,
      active: true,
      lockedUntil: { $gt: now },
      consumedAt: null,
    };
    const holdUpdate = {
      $set: {
        active: false,
        consumedAt: now,
        appointmentId,
        bookingKey,
      },
    };

    const conflictError = () =>
      ApiError.conflict('This slot hold is no longer valid. Select the slot again to book.');

    try {
      if (await databaseSupportsTransactions()) {
        const session = await mongoose.startSession();
        try {
          await session.withTransaction(async () => {
            try {
              await Appointment.create([appointmentDoc], { session });
            } catch (error) {
              if (isDuplicateKeyError(error)) {
                throw ApiError.conflict('This slot is already booked. Please choose another time.');
              }
              throw error;
            }
            const updated = await SlotHold.updateOne(holdFilter, holdUpdate, { session });
            if (updated.modifiedCount !== 1) {
              throw conflictError();
            }
          });
        } finally {
          await session.endSession();
        }
      } else {
        // Standalone MongoDB: both writes run under the doctor/day guard.
        // If consuming the hold fails, delete the appointment so no partial
        // booking stays behind.
        try {
          await Appointment.create(appointmentDoc);
        } catch (error) {
          if (isDuplicateKeyError(error)) {
            throw ApiError.conflict('This slot is already booked. Please choose another time.');
          }
          throw error;
        }
        try {
          const updated = await SlotHold.updateOne(holdFilter, holdUpdate);
          if (updated.modifiedCount !== 1) {
            throw conflictError();
          }
        } catch (error) {
          await Appointment.deleteOne({ _id: appointmentId });
          throw error;
        }
      }
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (isDuplicateKeyError(error)) {
        throw ApiError.conflict('This slot is already booked. Please choose another time.');
      }
      if (isTransactionUnsupported(error)) {
        // Never hide missing transaction support behind a non-atomic booking.
        throw ApiError.serviceUnavailable('Appointment booking requires a MongoDB deployment with transactions');
      }
      const label = (error as { code?: number }).code;
      if (label === 112) {
        throw ApiError.conflict('This slot was updated by another request. Please try again.');
      }
      throw error;
    }

    const stored = await Appointment.findById(appointmentId).lean();
    if (!stored) {
      throw ApiError.internal('Appointment booking did not complete');
    }

    // Phase 07: a booked appointment fulfils a matching active waitlist entry
    // and updates the patient, doctor and admin dashboards through Socket.IO.
    await markWaitlistBooked(patientId, String(stored.doctorId), stored.startTime);
    emitAppointmentUpdated({
      appointmentId: String(stored._id),
      doctorId: String(stored.doctorId),
      patientId,
      startTime: stored.startTime.toISOString(),
      status: stored.status,
      action: 'created',
    });

    return {
      appointment: toPublicAppointment(stored, await loadDoctorSummary(stored.doctorId)),
      created: true,
    };
  });
}
