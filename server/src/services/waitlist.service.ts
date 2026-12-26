import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { Appointment, Doctor, Patient, SlotHold, User, Waitlist } from '../models/index.js';
import {
  APPOINTMENT_STATUSES,
  WAITLIST_STATUSES,
  type WaitlistStatus,
} from '../types/database.types.js';
import { ApiError } from '../utils/ApiError.js';
import { formatIsoDate, startOfUtcDay } from '../utils/date.js';
import { validateSlotDate } from './slot.service.js';
import { scheduleLockKey, withScheduleLock } from './scheduleLock.service.js';
import { emitWaitlistOffer } from '../sockets/emitter.js';

const OBJECT_ID_PATTERN = /^[a-fA-F0-9]{24}$/;
const ACTIVE_APPOINTMENT_STATUSES = [APPOINTMENT_STATUSES.PENDING, APPOINTMENT_STATUSES.CONFIRMED];
const MS_PER_MINUTE = 60_000;
const MAX_EXPIRED_PER_SWEEP = 100;

interface WaitlistRecord {
  _id: mongoose.Types.ObjectId;
  patientId: mongoose.Types.ObjectId;
  doctorId: mongoose.Types.ObjectId;
  date: Date;
  joinedAt: Date;
  status: WaitlistStatus;
  priority?: number;
  offeredSlotStart?: Date | null;
  offeredSlotEnd?: Date | null;
  offerExpiresAt?: Date | null;
  notifiedAt?: Date | null;
  processedAt?: Date | null;
}

export interface WaitlistDoctorSummary {
  id: string;
  name: string;
  specialty: string;
  profileImageUrl: string | null;
  clinicLocation: string | null;
  fees: number;
}

export interface WaitlistEntryView {
  id: string;
  doctorId: string;
  date: string;
  status: WaitlistStatus;
  priority: number;
  joinedAt: string;
  notifiedAt: string | null;
  processedAt: string | null;
  offerStartTime: string | null;
  offerEndTime: string | null;
  offerExpiresAt: string | null;
  doctor: WaitlistDoctorSummary | null;
}

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { code?: number }).code === 11000);
}

function isoOrNull(value: Date | null | undefined): string | null {
  return value instanceof Date ? value.toISOString() : null;
}

async function resolveWaitlistPatient(userId: string): Promise<{ id: string; name: string }> {
  if (!OBJECT_ID_PATTERN.test(userId)) {
    throw ApiError.forbidden('Only patient accounts can use the waitlist');
  }
  const patient = await Patient.findOne({ userId }).select('name').lean();
  if (!patient) {
    throw ApiError.forbidden('A patient profile is required to use the waitlist');
  }
  return { id: String(patient._id), name: patient.name };
}

async function requireActiveDoctor(doctorId: string) {
  if (!OBJECT_ID_PATTERN.test(doctorId)) {
    throw ApiError.unprocessable('Validation failed', [
      { field: 'doctorId', message: 'Enter a valid doctor ID' },
    ]);
  }
  const doctor = await Doctor.findById(doctorId).lean();
  if (!doctor) throw ApiError.notFound('Doctor not found');
  const user = await User.findById(doctor.userId).select('role isActive').lean();
  if (!user || user.role !== 'DOCTOR' || user.isActive !== true) {
    throw ApiError.notFound('Doctor not found');
  }
  return doctor;
}

async function loadDoctorSummaries(doctorIds: string[]): Promise<Map<string, WaitlistDoctorSummary>> {
  const map = new Map<string, WaitlistDoctorSummary>();
  const ids = [...new Set(doctorIds)].filter((id) => OBJECT_ID_PATTERN.test(id));
  if (ids.length === 0) return map;
  const objectIds = ids.map((id) => new mongoose.Types.ObjectId(id));
  const doctors = await Doctor.find({ _id: { $in: objectIds } })
    .select('userId specialty profileImageUrl clinicLocation fees')
    .lean();
  const userIds = doctors.map((doctor) => doctor.userId);
  const users = await User.find({ _id: { $in: userIds } }).select('name').lean();
  const names = new Map(users.map((user) => [String(user._id), user.name]));
  for (const doctor of doctors) {
    map.set(String(doctor._id), {
      id: String(doctor._id),
      name: names.get(String(doctor.userId)) ?? 'Doctor',
      specialty: doctor.specialty,
      profileImageUrl: doctor.profileImageUrl ?? null,
      clinicLocation: doctor.clinicLocation ?? null,
      fees: doctor.fees,
    });
  }
  return map;
}

function toView(
  entry: WaitlistRecord,
  doctors: Map<string, WaitlistDoctorSummary>,
): WaitlistEntryView {
  return {
    id: String(entry._id),
    doctorId: String(entry.doctorId),
    date: formatIsoDate(entry.date instanceof Date ? entry.date : new Date(entry.date)),
    status: entry.status,
    priority: entry.priority ?? 0,
    joinedAt: entry.joinedAt instanceof Date ? entry.joinedAt.toISOString() : String(entry.joinedAt),
    notifiedAt: isoOrNull(entry.notifiedAt),
    processedAt: isoOrNull(entry.processedAt),
    offerStartTime: isoOrNull(entry.offeredSlotStart),
    offerEndTime: isoOrNull(entry.offeredSlotEnd),
    offerExpiresAt: isoOrNull(entry.offerExpiresAt),
    doctor: doctors.get(String(entry.doctorId)) ?? null,
  };
}

async function slotIsFree(
  doctorId: mongoose.Types.ObjectId,
  startTime: Date,
  endTime: Date,
  now: Date,
): Promise<boolean> {
  const [booked, held] = await Promise.all([
    Appointment.exists({
      doctorId,
      status: { $in: ACTIVE_APPOINTMENT_STATUSES },
      startTime: { $lt: endTime },
      endTime: { $gt: startTime },
    }),
    SlotHold.exists({
      doctorId,
      active: true,
      lockedUntil: { $gt: now },
      startTime: { $lt: endTime },
      endTime: { $gt: startTime },
    }),
  ]);
  return !booked && !held;
}

async function patientIsFree(patientId: mongoose.Types.ObjectId, startTime: Date, endTime: Date, now: Date): Promise<boolean> {
  const [booked, held] = await Promise.all([
    Appointment.exists({
      patientId,
      status: { $in: ACTIVE_APPOINTMENT_STATUSES },
      startTime: { $lt: endTime },
      endTime: { $gt: startTime },
    }),
    SlotHold.exists({
      patientId,
      active: true,
      lockedUntil: { $gt: now },
      startTime: { $lt: endTime },
      endTime: { $gt: startTime },
    }),
  ]);
  return !booked && !held;
}

/**
 * Offer one released slot to the next eligible waiting patient.
 * Caller must own the doctor/day ScheduleLock. Selection and claim use
 * conditional atomic updates plus the unique active-offer index, so two
 * requests can never create two open offers for the same slot.
 */
async function offerNextCandidateLocked(
  doctorId: mongoose.Types.ObjectId,
  startTime: Date,
  endTime: Date,
  excludePatientId?: string,
): Promise<WaitlistEntryView | null> {
  const now = new Date();
  const date = startOfUtcDay(startTime);

  if (!(await slotIsFree(doctorId, startTime, endTime, now))) return null;

  const existingOffer = await Waitlist.exists({
    doctorId,
    status: WAITLIST_STATUSES.NOTIFIED,
    offeredSlotStart: startTime,
    offerExpiresAt: { $gt: now },
  });
  if (existingOffer) return null;

  const query: Record<string, unknown> = {
    doctorId,
    date,
    status: WAITLIST_STATUSES.WAITING,
  };
  if (excludePatientId && OBJECT_ID_PATTERN.test(excludePatientId)) {
    query.patientId = { $ne: new mongoose.Types.ObjectId(excludePatientId) };
  }

  const candidates = (await Waitlist.find(query)
    .sort({ priority: -1, joinedAt: 1, _id: 1 })
    .limit(100)
    .lean()) as unknown as WaitlistRecord[];

  for (const candidate of candidates) {
    if (!(await patientIsFree(candidate.patientId, startTime, endTime, now))) continue;
    const expiresAt = new Date(now.getTime() + env.WAITLIST_OFFER_WINDOW_MINUTES * MS_PER_MINUTE);
    let claimed: WaitlistRecord | null = null;
    try {
      claimed = (await Waitlist.findOneAndUpdate(
        { _id: candidate._id, status: WAITLIST_STATUSES.WAITING },
        {
          $set: {
            status: WAITLIST_STATUSES.NOTIFIED,
            offeredSlotStart: startTime,
            offeredSlotEnd: endTime,
            offerExpiresAt: expiresAt,
            notifiedAt: now,
            processedAt: now,
          },
        },
        { returnDocument: 'after', lean: true },
      )) as unknown as WaitlistRecord | null;
    } catch (error) {
      if (isDuplicateKeyError(error)) return null;
      throw error;
    }
    if (!claimed) continue;

    emitWaitlistOffer(String(claimed.patientId), {
      entryId: String(claimed._id),
      doctorId: String(claimed.doctorId),
      startTime: startTime.toISOString(),
      endTime: endTime.toISOString(),
      expiresAt: expiresAt.toISOString(),
    });
    const doctors = await loadDoctorSummaries([String(claimed.doctorId)]);
    return toView(claimed, doctors);
  }
  return null;
}

export interface ProcessReleasedSlotOptions {
  excludePatientId?: string;
  /** Set when the caller already holds the doctor/day ScheduleLock. */
  alreadyLocked?: boolean;
}

/**
 * Process a released appointment slot: offer it to the next eligible waitlisted
 * patient. Never creates an appointment; the patient still accepts through the
 * normal hold and booking workflow.
 */
export async function processReleasedSlot(
  doctorId: string,
  startTime: Date,
  endTime: Date,
  options: ProcessReleasedSlotOptions = {},
): Promise<WaitlistEntryView | null> {
  if (!(startTime instanceof Date) || !(endTime instanceof Date)) return null;
  if (endTime.getTime() <= startTime.getTime()) return null;
  const doctorObjectId = new mongoose.Types.ObjectId(doctorId);
  const task = () =>
    offerNextCandidateLocked(doctorObjectId, startTime, endTime, options.excludePatientId);
  if (options.alreadyLocked) return task();
  const lockKey = scheduleLockKey(doctorId, formatIsoDate(startOfUtcDay(startTime)));
  return withScheduleLock(lockKey, task);
}

/**
 * Mark a patient's active waitlist entry as fulfilled when they book an
 * appointment with the same doctor and date. Called from the booking service
 * after a successful appointment write.
 */
export async function markWaitlistBooked(
  patientId: string,
  doctorId: string,
  startTime: Date,
): Promise<void> {
  if (!OBJECT_ID_PATTERN.test(patientId) || !OBJECT_ID_PATTERN.test(doctorId)) return;
  const now = new Date();
  await Waitlist.updateOne(
    {
      patientId: new mongoose.Types.ObjectId(patientId),
      doctorId: new mongoose.Types.ObjectId(doctorId),
      date: startOfUtcDay(startTime),
      status: { $in: [WAITLIST_STATUSES.WAITING, WAITLIST_STATUSES.NOTIFIED] },
    },
    {
      $set: {
        status: WAITLIST_STATUSES.BOOKED,
        processedAt: now,
      },
    },
  );
}

/**
 * Expire overdue NOTIFIED offers and pass each released slot to the next
 * eligible patient. Safe to call often; each state change is conditional.
 */
export async function expireOverdueOffers(now: Date = new Date()): Promise<number> {
  const overdue = (await Waitlist.find({
    status: WAITLIST_STATUSES.NOTIFIED,
    offerExpiresAt: { $lte: now },
  })
    .sort({ offerExpiresAt: 1, _id: 1 })
    .limit(MAX_EXPIRED_PER_SWEEP)
    .lean()) as unknown as WaitlistRecord[];

  let expiredCount = 0;
  for (const entry of overdue) {
    const updated = await Waitlist.updateOne(
      { _id: entry._id, status: WAITLIST_STATUSES.NOTIFIED, offerExpiresAt: { $lte: now } },
      { $set: { status: WAITLIST_STATUSES.EXPIRED, processedAt: now } },
    );
    if (updated.modifiedCount !== 1) continue;
    expiredCount += 1;
    if (entry.offeredSlotStart && entry.offeredSlotEnd) {
      await processReleasedSlot(String(entry.doctorId), entry.offeredSlotStart, entry.offeredSlotEnd, {
        excludePatientId: String(entry.patientId),
      });
    }
  }
  return expiredCount;
}

export interface JoinWaitlistInput {
  doctorId: string;
  date: string;
}

/** POST /api/waitlist - join the waitlist for one doctor and UTC date. */
export async function joinWaitlist(userId: string, input: JoinWaitlistInput): Promise<WaitlistEntryView> {
  const patient = await resolveWaitlistPatient(userId);
  const doctor = await requireActiveDoctor(input.doctorId);
  const date = validateSlotDate(input.date, new Date());
  await expireOverdueOffers();

  let entry: WaitlistRecord;
  try {
    entry = (await Waitlist.create({
      patientId: patient.id,
      doctorId: doctor._id,
      date,
      joinedAt: new Date(),
      status: WAITLIST_STATUSES.WAITING,
      priority: 0,
    })).toObject() as unknown as WaitlistRecord;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw ApiError.conflict('You are already on the waitlist for this doctor and date.');
    }
    throw error;
  }
  const doctors = await loadDoctorSummaries([String(doctor._id)]);
  return toView(entry, doctors);
}

/** GET /api/waitlist/me - the patient's waitlist entries and open offers. */
export async function listMyWaitlist(userId: string): Promise<{ entries: WaitlistEntryView[]; offerWindowMinutes: number }> {
  const patient = await resolveWaitlistPatient(userId);
  await expireOverdueOffers();
  const entries = (await Waitlist.find({ patientId: patient.id })
    .sort({ joinedAt: -1, _id: -1 })
    .limit(50)
    .lean()) as unknown as WaitlistRecord[];
  const doctors = await loadDoctorSummaries(entries.map((entry) => String(entry.doctorId)));
  return {
    entries: entries.map((entry) => toView(entry, doctors)),
    offerWindowMinutes: env.WAITLIST_OFFER_WINDOW_MINUTES,
  };
}

/** PATCH /api/waitlist/entries/:entryId/decline - decline an open offer. */
export async function declineWaitlistOffer(userId: string, entryId: string): Promise<WaitlistEntryView> {
  const patient = await resolveWaitlistPatient(userId);
  if (!OBJECT_ID_PATTERN.test(entryId)) {
    throw ApiError.unprocessable('Validation failed', [
      { field: 'entryId', message: 'Enter a valid waitlist entry ID' },
    ]);
  }
  const entry = (await Waitlist.findById(entryId).lean()) as unknown as WaitlistRecord | null;
  if (!entry) throw ApiError.notFound('Waitlist entry not found');
  if (String(entry.patientId) !== patient.id) {
    throw ApiError.forbidden('You do not have permission to change this waitlist entry');
  }

  const now = new Date();
  if (entry.status === WAITLIST_STATUSES.CANCELLED) {
    const doctors = await loadDoctorSummaries([String(entry.doctorId)]);
    return toView(entry, doctors);
  }
  if (entry.status !== WAITLIST_STATUSES.NOTIFIED) {
    throw ApiError.conflict('This waitlist offer is no longer active.');
  }

  if (entry.offerExpiresAt && entry.offerExpiresAt.getTime() <= now.getTime()) {
    await Waitlist.updateOne(
      { _id: entry._id, status: WAITLIST_STATUSES.NOTIFIED },
      { $set: { status: WAITLIST_STATUSES.EXPIRED, processedAt: now } },
    );
    if (entry.offeredSlotStart && entry.offeredSlotEnd) {
      await processReleasedSlot(String(entry.doctorId), entry.offeredSlotStart, entry.offeredSlotEnd, {
        excludePatientId: patient.id,
      });
    }
    throw ApiError.conflict('This waitlist offer has expired.');
  }

  const updated = (await Waitlist.findOneAndUpdate(
    { _id: entry._id, status: WAITLIST_STATUSES.NOTIFIED },
    { $set: { status: WAITLIST_STATUSES.CANCELLED, processedAt: now } },
    { returnDocument: 'after', lean: true },
  )) as unknown as WaitlistRecord | null;
  if (!updated) {
    throw ApiError.conflict('This waitlist offer is no longer active.');
  }

  if (updated.offeredSlotStart && updated.offeredSlotEnd) {
    await processReleasedSlot(String(updated.doctorId), updated.offeredSlotStart, updated.offeredSlotEnd, {
      excludePatientId: patient.id,
    });
  }
  const doctors = await loadDoctorSummaries([String(updated.doctorId)]);
  return toView(updated, doctors);
}
