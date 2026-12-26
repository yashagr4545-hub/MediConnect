import mongoose from 'mongoose';
import { Appointment, SlotHold } from '../models/index.js';
import { APPOINTMENT_STATUSES, type IDoctorAvailability } from '../types/database.types.js';
import { ApiError } from '../utils/ApiError.js';
import {
  dateAtUtcMinutes,
  formatIsoDate,
  parseIsoDate,
  parseTimeToMinutes,
  startOfUtcDay,
  utcDayRange,
} from '../utils/date.js';

/** Status of one generated slot. Never contains patient or appointment details. */
export type SlotStatus = 'AVAILABLE' | 'BOOKED' | 'UNAVAILABLE';
/** Detailed availability additionally separates active holds as HELD. */
export type DetailedSlotStatus = SlotStatus | 'HELD';

export interface DetailedSlotWindow {
  startTime: string;
  endTime: string;
  status: DetailedSlotStatus;
}

export interface DetailedSlotSummary extends SlotSummary {
  held: number;
}

export interface SlotWindow {
  /** ISO-8601 UTC timestamp. */
  startTime: string;
  /** ISO-8601 UTC timestamp. */
  endTime: string;
  status: SlotStatus;
}

export interface SlotSummary {
  total: number;
  available: number;
  booked: number;
  unavailable: number;
}

export interface DoctorDayAvailability {
  slots: SlotWindow[];
  summary: SlotSummary;
}

interface TimeRange {
  start: Date;
  end: Date;
}

interface DoctorScheduleSource {
  id: string;
  availability: IDoctorAvailability[];
}

const MAX_DAYS_AHEAD = 366;

/**
 * Validate a YYYY-MM-DD date for slot lookups. Past dates and dates more than
 * one year ahead are rejected with a safe 422 error.
 */
export function validateSlotDate(dateString: string, now: Date = new Date()): Date {
  const date = parseIsoDate(dateString);
  if (!date) {
    throw ApiError.unprocessable('Validation failed', [
      { field: 'date', message: 'Enter a valid date in YYYY-MM-DD format' },
    ]);
  }

  const today = startOfUtcDay(now);
  if (date.getTime() < today.getTime()) {
    throw ApiError.unprocessable('Validation failed', [
      { field: 'date', message: 'Select today or a later date' },
    ]);
  }

  const lastAllowed = new Date(today.getTime() + MAX_DAYS_AHEAD * 86_400_000);
  if (date.getTime() > lastAllowed.getTime()) {
    throw ApiError.unprocessable('Validation failed', [
      { field: 'date', message: 'Select a date within the next year' },
    ]);
  }

  return date;
}

function overlaps(slotStart: number, slotEnd: number, range: TimeRange): boolean {
  return slotStart < range.end.getTime() && slotEnd > range.start.getTime();
}

/**
 * Pure slot generator.
 *
 * - Uses active weekly schedules that match the UTC weekday of the date.
 * - Splits each schedule into slots of the configured duration. A trailing
 *   partial slot that does not fit before the schedule end is not created.
 * - Drops slots that already started (current time or earlier).
 * - Marks slots that overlap a PENDING/CONFIRMED appointment as BOOKED.
 * - Marks slots that overlap an active (unexpired) slot hold as UNAVAILABLE.
 * - Returns slots in chronological order.
 */
interface GeneratedSlot {
  startMs: number;
  endMs: number;
  status: DetailedSlotStatus;
}

function generateSlotsInternal(
  schedules: IDoctorAvailability[],
  date: Date,
  appointments: TimeRange[],
  activeHolds: TimeRange[],
  now: Date,
  holdStatus: 'UNAVAILABLE' | 'HELD',
): GeneratedSlot[] {
  const weekday = date.getUTCDay();
  const nowMs = now.getTime();
  const slotsByKey = new Map<string, GeneratedSlot>();
  const priority: Record<DetailedSlotStatus, number> = {
    AVAILABLE: 0,
    UNAVAILABLE: 1,
    HELD: 1,
    BOOKED: 2,
  };

  for (const schedule of schedules) {
    if (schedule.dayOfWeek !== weekday || schedule.isActive === false) continue;
    const startMinutes = parseTimeToMinutes(schedule.startTime);
    const endMinutes = parseTimeToMinutes(schedule.endTime);
    const duration = Number(schedule.slotDurationMinutes);
    if (startMinutes === null || endMinutes === null || !Number.isFinite(duration) || duration <= 0) continue;

    for (let cursor = startMinutes; cursor + duration <= endMinutes; cursor += duration) {
      const start = dateAtUtcMinutes(date, cursor);
      const end = dateAtUtcMinutes(date, cursor + duration);
      const startMs = start.getTime();
      const endMs = end.getTime();

      // Exclude slots that have already started.
      if (startMs <= nowMs) continue;

      let status: DetailedSlotStatus = 'AVAILABLE';
      if (appointments.some((range) => overlaps(startMs, endMs, range))) {
        status = 'BOOKED';
      } else if (activeHolds.some((range) => overlaps(startMs, endMs, range))) {
        status = holdStatus;
      }

      const key = `${startMs}-${endMs}`;
      const existing = slotsByKey.get(key);
      if (!existing) {
        slotsByKey.set(key, { startMs, endMs, status });
      } else if (priority[status] > priority[existing.status]) {
        existing.status = status;
      }
    }
  }

  return [...slotsByKey.values()].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
}

export function generateSlots(
  schedules: IDoctorAvailability[],
  date: Date,
  appointments: TimeRange[],
  activeHolds: TimeRange[],
  now: Date = new Date(),
): SlotWindow[] {
  return generateSlotsInternal(schedules, date, appointments, activeHolds, now, 'UNAVAILABLE').map((slot) => ({
    startTime: new Date(slot.startMs).toISOString(),
    endTime: new Date(slot.endMs).toISOString(),
    status: slot.status as SlotStatus,
  }));
}

/** Pure generator used by the detailed availability endpoint (holds become HELD). */
export function generateDetailedSlots(
  schedules: IDoctorAvailability[],
  date: Date,
  appointments: TimeRange[],
  activeHolds: TimeRange[],
  now: Date = new Date(),
): DetailedSlotWindow[] {
  return generateSlotsInternal(schedules, date, appointments, activeHolds, now, 'HELD').map((slot) => ({
    startTime: new Date(slot.startMs).toISOString(),
    endTime: new Date(slot.endMs).toISOString(),
    status: slot.status,
  }));
}

function summarizeDetailedSlots(slots: DetailedSlotWindow[]): DetailedSlotSummary {
  const summary: DetailedSlotSummary = { total: slots.length, available: 0, booked: 0, held: 0, unavailable: 0 };
  for (const slot of slots) {
    if (slot.status === 'AVAILABLE') summary.available += 1;
    else if (slot.status === 'BOOKED') summary.booked += 1;
    else if (slot.status === 'HELD') summary.held += 1;
    else summary.unavailable += 1;
  }
  return summary;
}

/** Detailed availability for one doctor across an inclusive UTC date range. */
export interface DoctorAvailabilityRange {
  from: string;
  to: string;
  timezone: 'UTC';
  days: Array<{ date: string; slots: DetailedSlotWindow[]; summary: DetailedSlotSummary }>;
  totals: DetailedSlotSummary;
}

/**
 * Load appointments and active holds once for a doctor over a short date range,
 * then generate detailed slots for every UTC day. Two database queries total.
 */
export async function getDetailedAvailabilityForDoctor(
  doctor: DoctorScheduleSource,
  fromDate: Date,
  toDate: Date,
  now: Date = new Date(),
): Promise<DoctorAvailabilityRange> {
  const doctorObjectId = new mongoose.Types.ObjectId(doctor.id);
  const rangeStart = utcDayRange(fromDate).start;
  const rangeEnd = utcDayRange(toDate).end;

  const [appointments, holds] = await Promise.all([
    Appointment.find({
      doctorId: doctorObjectId,
      status: { $in: [APPOINTMENT_STATUSES.PENDING, APPOINTMENT_STATUSES.CONFIRMED] },
      startTime: { $lt: rangeEnd },
      endTime: { $gt: rangeStart },
    })
      .select('startTime endTime')
      .lean(),
    SlotHold.find({
      doctorId: doctorObjectId,
      active: true,
      lockedUntil: { $gt: now },
      startTime: { $lt: rangeEnd },
      endTime: { $gt: rangeStart },
    })
      .select('startTime endTime')
      .lean(),
  ]);

  const appointmentRanges: TimeRange[] = appointments.map((item) => ({ start: item.startTime, end: item.endTime }));
  const holdRanges: TimeRange[] = holds.map((item) => ({ start: item.startTime, end: item.endTime }));
  const days: DoctorAvailabilityRange['days'] = [];
  const totals: DetailedSlotSummary = { total: 0, available: 0, booked: 0, held: 0, unavailable: 0 };

  const lastMs = utcDayRange(toDate).start.getTime();
  for (let dayMs = rangeStart.getTime(); dayMs <= lastMs; dayMs += 86_400_000) {
    const date = new Date(dayMs);
    const dayEnd = new Date(dayMs + 86_400_000);
    const dayAppointments = appointmentRanges.filter(
      (range) => range.start.getTime() < dayEnd.getTime() && range.end.getTime() > dayMs,
    );
    const dayHolds = holdRanges.filter(
      (range) => range.start.getTime() < dayEnd.getTime() && range.end.getTime() > dayMs,
    );
    const slots = generateDetailedSlots(doctor.availability, date, dayAppointments, dayHolds, now);
    const summary = summarizeDetailedSlots(slots);
    days.push({ date: formatIsoDate(date), slots, summary });
    totals.total += summary.total;
    totals.available += summary.available;
    totals.booked += summary.booked;
    totals.held += summary.held;
    totals.unavailable += summary.unavailable;
  }

  return {
    from: formatIsoDate(fromDate),
    to: formatIsoDate(toDate),
    timezone: 'UTC',
    days,
    totals,
  };
}

/**
 * Detailed availability used by GET /api/doctors/:id/availability.
 * Kept separate from generateSlots so the Phase 04 /slots contract stays stable.
 */export function summarizeSlots(slots: SlotWindow[]): SlotSummary {
  const summary: SlotSummary = { total: slots.length, available: 0, booked: 0, unavailable: 0 };
  for (const slot of slots) {
    if (slot.status === 'AVAILABLE') summary.available += 1;
    else if (slot.status === 'BOOKED') summary.booked += 1;
    else summary.unavailable += 1;
  }
  return summary;
}

/**
 * Load appointments and active slot holds for several doctors on one UTC day.
 * Two queries total, so listing many doctors never causes N+1 queries.
 */
async function loadDayBookings(
  doctorIds: string[],
  date: Date,
  now: Date,
): Promise<{ appointmentsByDoctor: Map<string, TimeRange[]>; holdsByDoctor: Map<string, TimeRange[]> }> {
  const appointmentsByDoctor = new Map<string, TimeRange[]>();
  const holdsByDoctor = new Map<string, TimeRange[]>();
  if (doctorIds.length === 0) return { appointmentsByDoctor, holdsByDoctor };

  const { start, end } = utcDayRange(date);

  const [appointments, holds] = await Promise.all([
    Appointment.find({
      doctorId: { $in: doctorIds },
      status: { $in: [APPOINTMENT_STATUSES.PENDING, APPOINTMENT_STATUSES.CONFIRMED] },
      startTime: { $lt: end },
      endTime: { $gt: start },
    })
      .select('doctorId startTime endTime')
      .lean(),
    SlotHold.find({
      doctorId: { $in: doctorIds },
      active: true,
      lockedUntil: { $gt: now },
      startTime: { $lt: end },
      endTime: { $gt: start },
    })
      .select('doctorId startTime endTime')
      .lean(),
  ]);

  for (const appointment of appointments) {
    const key = String(appointment.doctorId);
    const list = appointmentsByDoctor.get(key) ?? [];
    list.push({ start: appointment.startTime, end: appointment.endTime });
    appointmentsByDoctor.set(key, list);
  }

  for (const hold of holds) {
    const key = String(hold.doctorId);
    const list = holdsByDoctor.get(key) ?? [];
    list.push({ start: hold.startTime, end: hold.endTime });
    holdsByDoctor.set(key, list);
  }

  return { appointmentsByDoctor, holdsByDoctor };
}

/** Compute slots and summary for each doctor on a date (batched queries). */
export async function getAvailabilityForDate(
  doctors: DoctorScheduleSource[],
  date: Date,
  now: Date = new Date(),
): Promise<Map<string, DoctorDayAvailability>> {
  const doctorIds = doctors.map((doctor) => doctor.id);
  const { appointmentsByDoctor, holdsByDoctor } = await loadDayBookings(doctorIds, date, now);
  const result = new Map<string, DoctorDayAvailability>();

  for (const doctor of doctors) {
    const slots = generateSlots(
      doctor.availability,
      date,
      appointmentsByDoctor.get(doctor.id) ?? [],
      holdsByDoctor.get(doctor.id) ?? [],
      now,
    );
    result.set(doctor.id, { slots, summary: summarizeSlots(slots) });
  }

  return result;
}

/** Slots for one doctor on one validated date. */
export async function getAvailabilityForDoctor(
  doctor: DoctorScheduleSource,
  date: Date,
  now: Date = new Date(),
): Promise<DoctorDayAvailability> {
  const map = await getAvailabilityForDate([doctor], date, now);
  return map.get(doctor.id) ?? { slots: [], summary: { total: 0, available: 0, booked: 0, unavailable: 0 } };
}

/** Weekday index (0 = Sunday) for a date, in UTC. */
export function utcWeekday(date: Date): number {
  return date.getUTCDay();
}
