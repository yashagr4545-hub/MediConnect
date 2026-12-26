import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { Appointment, Doctor, Patient, User } from '../models/index.js';
import {
  APPOINTMENT_STATUSES,
  type AppointmentStatus,
  type AppointmentType,
  type CancellationReason,
} from '../types/database.types.js';
import { ApiError } from '../utils/ApiError.js';
import { formatIsoDate, parseIsoDate, startOfUtcDay, utcDayRange } from '../utils/date.js';
import { isTransactionUnsupported } from './auth.service.js';
import { scheduleLockKey, withScheduleLock } from './scheduleLock.service.js';
import { processReleasedSlot } from './waitlist.service.js';
import { emitAppointmentUpdated } from '../sockets/emitter.js';
import type {
  AdminAppointmentsQuery,
  CancelAppointmentBody,
  DoctorAppointmentsQuery,
  PatientAppointmentsQuery,
} from '../validators/appointment.validators.js';

const OBJECT_ID_PATTERN = /^[a-fA-F0-9]{24}$/;
const ACTIVE_APPOINTMENT_STATUSES: AppointmentStatus[] = [
  APPOINTMENT_STATUSES.PENDING,
  APPOINTMENT_STATUSES.CONFIRMED,
];
const COMPLETED_OR_NO_SHOW: AppointmentStatus[] = [
  APPOINTMENT_STATUSES.COMPLETED,
  APPOINTMENT_STATUSES.NO_SHOW,
];
const MS_PER_MINUTE = 60_000;

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

function buildPagination(page: number, limit: number, total: number): Pagination {
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: page * limit < total,
    hasPreviousPage: page > 1,
  };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function literalRegex(value: string): RegExp {
  return new RegExp(escapeRegex(value.trim()), 'i');
}

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function requireObjectId(value: string, field: string, message: string): void {
  if (!OBJECT_ID_PATTERN.test(value)) {
    throw ApiError.unprocessable('Validation failed', [{ field, message }]);
  }
}

export function getCancellationCutoffMinutes(): number {
  return env.CANCELLATION_CUTOFF_MINUTES;
}

export interface CancellationPolicyView {
  cutoffMinutes: number;
  canCancel: boolean;
  blockedReason: string | null;
}

/**
 * Central cancellation policy used by API responses and PATCH cancel.
 * Eligible: PENDING or CONFIRMED and startTime - now >= cutoff.
 */
export function evaluateCancellationPolicy(
  status: AppointmentStatus,
  startTime: Date,
  now: Date = new Date(),
): CancellationPolicyView {
  const cutoffMinutes = env.CANCELLATION_CUTOFF_MINUTES;
  const remainingMs = startTime.getTime() - now.getTime();
  let blockedReason: string | null = null;

  if (status === APPOINTMENT_STATUSES.CANCELLED) {
    blockedReason = 'This appointment is already cancelled.';
  } else if (status === APPOINTMENT_STATUSES.COMPLETED) {
    blockedReason = 'Completed appointments cannot be cancelled.';
  } else if (status === APPOINTMENT_STATUSES.NO_SHOW) {
    blockedReason = 'This appointment can no longer be cancelled.';
  } else if (remainingMs <= 0) {
    blockedReason = 'This appointment has already started and cannot be cancelled.';
  } else if (remainingMs < cutoffMinutes * MS_PER_MINUTE) {
    blockedReason =
      cutoffMinutes > 0
        ? `This appointment can no longer be cancelled because it starts in less than ${cutoffMinutes} minutes.`
        : 'This appointment can no longer be cancelled.';
  }

  return { cutoffMinutes, canCancel: blockedReason === null, blockedReason };
}

export interface PublicAppointmentDoctor {
  id: string;
  name: string;
  specialty: string;
  profileImageUrl: string | null;
  clinicLocation: string | null;
  fees: number;
}

export interface PatientAppointmentView {
  id: string;
  reference: string;
  doctorId: string;
  startTime: string;
  endTime: string;
  type: AppointmentType;
  status: AppointmentStatus;
  createdAt: string;
  cancelledAt: string | null;
  cancellationReason: CancellationReason | null;
  cancellationNote: string | null;
  doctor: PublicAppointmentDoctor | null;
  canCancel: boolean;
  cancellationBlockedReason: string | null;
}

export interface PatientAppointmentsResult {
  appointments: PatientAppointmentView[];
  pagination: Pagination;
  summary: { total: number; upcoming: number; past: number; cancelled: number; completed: number };
  policy: { cutoffMinutes: number };
  filters: {
    filter: PatientAppointmentsQuery['filter'];
    type: AppointmentType | null;
    search: string | null;
    sort: 'asc' | 'desc';
  };
}

interface RawPatientAppointmentRow {
  _id: mongoose.Types.ObjectId;
  doctorId: mongoose.Types.ObjectId;
  startTime: Date;
  endTime: Date;
  type: AppointmentType;
  status: AppointmentStatus;
  createdAt: Date;
  cancelledAt?: Date | null;
  cancellationReason?: CancellationReason | null;
  cancellationNote?: string | null;
  doctorName?: string | null;
  doctorSpecialty?: string | null;
  doctorProfileImageUrl?: string | null;
  doctorClinicLocation?: string | null;
  doctorFees?: number | null;
}

function toPatientAppointmentView(row: RawPatientAppointmentRow, now: Date): PatientAppointmentView {
  const policy = evaluateCancellationPolicy(row.status, row.startTime, now);
  const id = String(row._id);
  return {
    id,
    reference: id,
    doctorId: String(row.doctorId),
    startTime: row.startTime.toISOString(),
    endTime: row.endTime.toISOString(),
    type: row.type,
    status: row.status,
    createdAt: iso(row.createdAt) ?? new Date().toISOString(),
    cancelledAt: iso(row.cancelledAt),
    cancellationReason: row.cancellationReason ?? null,
    cancellationNote: row.cancellationNote ?? null,
    doctor: row.doctorName || row.doctorSpecialty
      ? {
          id: String(row.doctorId),
          name: row.doctorName ?? 'Doctor',
          specialty: row.doctorSpecialty ?? '',
          profileImageUrl: row.doctorProfileImageUrl ?? null,
          clinicLocation: row.doctorClinicLocation ?? null,
          fees: typeof row.doctorFees === 'number' ? row.doctorFees : 0,
        }
      : null,
    canCancel: policy.canCancel,
    cancellationBlockedReason: policy.blockedReason,
  };
}

function dateRangeFilter(dateFrom?: string, dateTo?: string): Record<string, Date> | null {
  const range: Record<string, Date> = {};
  if (dateFrom) range.$gte = startOfUtcDay(parseIsoDate(dateFrom)!);
  if (dateTo) range.$lt = utcDayRange(parseIsoDate(dateTo)!).end;
  return Object.keys(range).length > 0 ? range : null;
}

function patientTimelineMatch(
  patientId: mongoose.Types.ObjectId,
  filter: PatientAppointmentsQuery['filter'],
  now: Date,
): Record<string, unknown> {
  if (filter === 'upcoming') {
    return {
      patientId,
      status: { $in: ACTIVE_APPOINTMENT_STATUSES },
      startTime: { $gte: now },
    };
  }
  if (filter === 'past') {
    return {
      patientId,
      status: { $ne: APPOINTMENT_STATUSES.CANCELLED },
      $or: [{ startTime: { $lt: now } }, { status: { $in: COMPLETED_OR_NO_SHOW } }],
    };
  }
  if (filter === 'cancelled') {
    return { patientId, status: APPOINTMENT_STATUSES.CANCELLED };
  }
  return { patientId };
}

async function resolvePatientId(userId: string): Promise<string> {
  if (!OBJECT_ID_PATTERN.test(userId)) {
    throw ApiError.forbidden('Only patient accounts can view appointment history');
  }
  const patient = await Patient.findOne({ userId }).select('_id').lean();
  if (!patient) {
    throw ApiError.forbidden('A patient profile is required to view appointment history');
  }
  return String(patient._id);
}

/** GET /api/appointments/me - authenticated patient's own appointment history. */
export async function listPatientAppointments(
  userId: string,
  query: PatientAppointmentsQuery,
): Promise<PatientAppointmentsResult> {
  const patientIdString = await resolvePatientId(userId);
  const patientId = new mongoose.Types.ObjectId(patientIdString);
  const now = new Date();

  const effectiveSort: 'asc' | 'desc' =
    query.sort ?? (query.filter === 'upcoming' ? 'asc' : 'desc');
  const sortDirection = effectiveSort === 'asc' ? 1 : -1;
  const skip = (query.page - 1) * query.limit;

  const matchStage = patientTimelineMatch(patientId, query.filter, now);
  if (query.type) matchStage.type = query.type;

  const pipeline: Record<string, unknown>[] = [
    { $match: matchStage },
    { $lookup: { from: 'doctors', localField: 'doctorId', foreignField: '_id', as: 'doctorDoc' } },
    { $unwind: { path: '$doctorDoc', preserveNullAndEmptyArrays: true } },
    { $lookup: { from: 'users', localField: 'doctorDoc.userId', foreignField: '_id', as: 'doctorUser' } },
    { $unwind: { path: '$doctorUser', preserveNullAndEmptyArrays: true } },
    {
      $addFields: {
        doctorName: '$doctorUser.name',
        doctorSpecialty: '$doctorDoc.specialty',
        doctorProfileImageUrl: '$doctorDoc.profileImageUrl',
        doctorClinicLocation: '$doctorDoc.clinicLocation',
        doctorFees: '$doctorDoc.fees',
      },
    },
  ];

  if (query.search) {
    const pattern = literalRegex(query.search);
    const searchOr: Record<string, unknown>[] = [
      { doctorName: pattern },
      { doctorSpecialty: pattern },
      { doctorClinicLocation: pattern },
    ];
    if (OBJECT_ID_PATTERN.test(query.search.trim())) {
      searchOr.push({ _id: new mongoose.Types.ObjectId(query.search.trim()) });
    }
    pipeline.push({ $match: { $or: searchOr } });
  }

  pipeline.push({
    $facet: {
      rows: [
        { $sort: { startTime: sortDirection, _id: sortDirection } },
        { $skip: skip },
        { $limit: query.limit },
        {
          $project: {
            doctorId: 1,
            startTime: 1,
            endTime: 1,
            type: 1,
            status: 1,
            createdAt: 1,
            cancelledAt: 1,
            cancellationReason: 1,
            cancellationNote: 1,
            doctorName: 1,
            doctorSpecialty: 1,
            doctorProfileImageUrl: 1,
            doctorClinicLocation: 1,
            doctorFees: 1,
          },
        },
      ],
      total: [{ $count: 'value' }],
    },
  });

  const [facetResult, summaryRows] = await Promise.all([
    Appointment.aggregate<{
      rows: RawPatientAppointmentRow[];
      total: Array<{ value: number }>;
    }>(pipeline as unknown as mongoose.PipelineStage[]),
    Appointment.aggregate<{
      total: number;
      upcoming: number;
      past: number;
      cancelled: number;
      completed: number;
    }>([
      { $match: { patientId } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          upcoming: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $in: ['$status', ACTIVE_APPOINTMENT_STATUSES] },
                    { $gte: ['$startTime', now] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          past: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $ne: ['$status', APPOINTMENT_STATUSES.CANCELLED] },
                    {
                      $or: [
                        { $lt: ['$startTime', now] },
                        { $in: ['$status', COMPLETED_OR_NO_SHOW] },
                      ],
                    },
                  ],
                },
                1,
                0,
              ],
            },
          },
          cancelled: {
            $sum: { $cond: [{ $eq: ['$status', APPOINTMENT_STATUSES.CANCELLED] }, 1, 0] },
          },
          completed: {
            $sum: { $cond: [{ $eq: ['$status', APPOINTMENT_STATUSES.COMPLETED] }, 1, 0] },
          },
        },
      },
    ]),
  ]);

  const facet = facetResult[0];
  const rows = facet?.rows ?? [];
  const total = facet?.total[0]?.value ?? 0;
  const summaryRow = summaryRows[0];

  return {
    appointments: rows.map((row) => toPatientAppointmentView(row, now)),
    pagination: buildPagination(query.page, query.limit, total),
    summary: {
      total: summaryRow?.total ?? 0,
      upcoming: summaryRow?.upcoming ?? 0,
      past: summaryRow?.past ?? 0,
      cancelled: summaryRow?.cancelled ?? 0,
      completed: summaryRow?.completed ?? 0,
    },
    policy: { cutoffMinutes: getCancellationCutoffMinutes() },
    filters: {
      filter: query.filter,
      type: query.type ?? null,
      search: query.search ?? null,
      sort: effectiveSort,
    },
  };
}

/** Local transaction capability check (same rule as the booking service). */
let transactionSupport: boolean | null = null;
async function databaseSupportsTransactions(): Promise<boolean> {
  if (transactionSupport !== null) return transactionSupport;
  const db = mongoose.connection.db;
  if (!db) return false;
  const hello = (await db.admin().command({ hello: 1 })) as { setName?: string; msg?: string };
  transactionSupport = Boolean(hello.setName) || hello.msg === 'isdbgrid';
  return transactionSupport;
}

export function resetCancellationTransactionCache(): void {
  transactionSupport = null;
}

export interface CancelAppointmentResult {
  appointment: PatientAppointmentView;
  slotReleased: boolean;
  waitlistOfferCreated: boolean;
  policy: { cutoffMinutes: number };
}

class CancelConflictError extends Error {}

/**
 * PATCH /api/appointments/:id/cancel
 * Runs under the Phase 05 doctor/day ScheduleLock. Inside the lock the status
 * and cancellation policy are rechecked, then one conditional update moves the
 * appointment to CANCELLED. The document is kept for history. Finally the
 * released slot is offered to the next eligible waitlisted patient. A database
 * transaction is used when the deployment supports it; standalone MongoDB uses
 * the same single-document atomic update (no multi-document partial state).
 */
export async function cancelAppointment(
  userId: string,
  appointmentId: string,
  body: CancelAppointmentBody,
): Promise<CancelAppointmentResult> {
  const patientId = await resolvePatientId(userId);
  requireObjectId(appointmentId, 'appointmentId', 'Enter a valid appointment ID');

  const initial = await Appointment.findById(appointmentId).lean();
  if (!initial) throw ApiError.notFound('Appointment not found');
  if (String(initial.patientId) !== patientId) {
    throw ApiError.forbidden('You do not have permission to cancel this appointment');
  }

  const dayKey = formatIsoDate(startOfUtcDay(initial.startTime));
  const lockKey = scheduleLockKey(String(initial.doctorId), dayKey);

  return withScheduleLock(lockKey, async () => {
    const now = new Date();
    const appointment = await Appointment.findById(appointmentId).lean();
    if (!appointment) throw ApiError.notFound('Appointment not found');
    if (String(appointment.patientId) !== patientId) {
      throw ApiError.forbidden('You do not have permission to cancel this appointment');
    }

    const policy = evaluateCancellationPolicy(appointment.status, appointment.startTime, now);
    if (!policy.canCancel) {
      if (appointment.status === APPOINTMENT_STATUSES.CANCELLED) {
        throw ApiError.conflict('This appointment is already cancelled.');
      }
      if (appointment.status === APPOINTMENT_STATUSES.COMPLETED) {
        throw ApiError.conflict('Completed appointments cannot be cancelled.');
      }
      throw ApiError.conflict(policy.blockedReason ?? 'This appointment cannot be cancelled.');
    }

    const update = {
      $set: {
        status: APPOINTMENT_STATUSES.CANCELLED,
        cancelledAt: now,
        cancelledBy: new mongoose.Types.ObjectId(userId),
        cancellationReason: (body.reason as CancellationReason | undefined) ?? null,
        cancellationNote: body.reason === 'OTHER' ? (body.note ?? null) : null,
      },
    };
    const filter = {
      _id: new mongoose.Types.ObjectId(appointmentId),
      patientId: new mongoose.Types.ObjectId(patientId),
      status: { $in: ACTIVE_APPOINTMENT_STATUSES },
    };

    let updated: typeof appointment | null = null;
    try {
      if (await databaseSupportsTransactions()) {
        const session = await mongoose.startSession();
        try {
          await session.withTransaction(async () => {
            const result = await Appointment.findOneAndUpdate(filter, update, {
              returnDocument: 'after',
              lean: true,
              session,
            });
            if (!result) throw new CancelConflictError();
            updated = result as typeof appointment;
          });
        } finally {
          await session.endSession();
        }
      } else {
        const result = await Appointment.findOneAndUpdate(filter, update, {
          returnDocument: 'after',
          lean: true,
        });
        if (!result) throw new CancelConflictError();
        updated = result as typeof appointment;
      }
    } catch (error) {
      if (error instanceof CancelConflictError) {
        throw ApiError.conflict('This appointment was updated by another request. Please try again.');
      }
      if (isTransactionUnsupported(error)) {
        throw ApiError.serviceUnavailable('Appointment cancellation requires a MongoDB deployment with transactions');
      }
      throw error;
    }
    if (!updated) {
      throw ApiError.conflict('This appointment was updated by another request. Please try again.');
    }

    const offered = await processReleasedSlot(
      String(updated.doctorId),
      updated.startTime,
      updated.endTime,
      { excludePatientId: patientId, alreadyLocked: true },
    );

    emitAppointmentUpdated({
      appointmentId: String(updated._id),
      doctorId: String(updated.doctorId),
      patientId,
      startTime: updated.startTime.toISOString(),
      status: APPOINTMENT_STATUSES.CANCELLED,
      action: 'cancelled',
    });

    const doctor = await loadDoctorSummaryForAppointment(updated.doctorId);
    const view = toPatientAppointmentView(
      {
        ...(updated as unknown as RawPatientAppointmentRow),
        doctorName: doctor?.name ?? null,
        doctorSpecialty: doctor?.specialty ?? null,
        doctorProfileImageUrl: doctor?.profileImageUrl ?? null,
        doctorClinicLocation: doctor?.clinicLocation ?? null,
        doctorFees: doctor?.fees ?? null,
      },
      now,
    );

    return {
      appointment: view,
      slotReleased: true,
      waitlistOfferCreated: Boolean(offered),
      policy: { cutoffMinutes: getCancellationCutoffMinutes() },
    };
  });
}

async function loadDoctorSummaryForAppointment(doctorId: unknown): Promise<PublicAppointmentDoctor | null> {
  if (!doctorId || !mongoose.isValidObjectId(doctorId)) return null;
  const doctor = await Doctor.findById(doctorId).lean();
  if (!doctor) return null;
  const user = await User.findById(doctor.userId).select('name').lean();
  return {
    id: String(doctor._id),
    name: user?.name ?? 'Doctor',
    specialty: doctor.specialty,
    profileImageUrl: doctor.profileImageUrl ?? null,
    clinicLocation: doctor.clinicLocation ?? null,
    fees: doctor.fees,
  };
}

export interface ScheduleAppointmentView {
  id: string;
  reference: string;
  doctorId: string;
  patientId: string;
  patient: { id: string; name: string } | null;
  startTime: string;
  endTime: string;
  type: AppointmentType;
  status: AppointmentStatus;
  createdAt: string;
  cancelledAt: string | null;
  cancellationReason: CancellationReason | null;
}

export interface DoctorScheduleResult {
  appointments: ScheduleAppointmentView[];
  pagination: Pagination;
  summary: {
    total: number;
    today: number;
    upcoming: number;
    past: number;
    completed: number;
    cancelled: number;
  };
  filters: {
    filter: DoctorAppointmentsQuery['filter'];
    dateFrom: string | null;
    dateTo: string | null;
    sortOrder: 'asc' | 'desc';
  };
}

async function resolveDoctorId(userId: string): Promise<string> {
  if (!OBJECT_ID_PATTERN.test(userId)) {
    throw ApiError.forbidden('Only doctor accounts can view this schedule');
  }
  const doctor = await Doctor.findOne({ userId }).select('_id').lean();
  if (!doctor) {
    throw ApiError.forbidden('A doctor profile is required to view this schedule');
  }
  return String(doctor._id);
}

function timelineStatusMatch(
  filter: DoctorAppointmentsQuery['filter'],
  now: Date,
): Record<string, unknown> {
  if (filter === 'today') {
    const range = utcDayRange(now);
    return { startTime: { $gte: range.start, $lt: range.end } };
  }
  if (filter === 'upcoming') {
    return {
      status: { $in: ACTIVE_APPOINTMENT_STATUSES },
      startTime: { $gte: now },
    };
  }
  if (filter === 'past') {
    return {
      status: { $ne: APPOINTMENT_STATUSES.CANCELLED },
      $or: [{ startTime: { $lt: now } }, { status: { $in: COMPLETED_OR_NO_SHOW } }],
    };
  }
  if (filter === 'cancelled') {
    return { status: APPOINTMENT_STATUSES.CANCELLED };
  }
  return {};
}

/** GET /api/doctor/appointments - schedule of the authenticated doctor only. */
export async function listDoctorAppointments(
  userId: string,
  query: DoctorAppointmentsQuery,
): Promise<DoctorScheduleResult> {
  const doctorIdString = await resolveDoctorId(userId);
  const doctorId = new mongoose.Types.ObjectId(doctorIdString);
  const now = new Date();
  const todayRange = utcDayRange(now);
  const direction = query.sortOrder === 'asc' ? 1 : -1;
  const skip = (query.page - 1) * query.limit;

  const match: Record<string, unknown> = {
    doctorId,
    ...timelineStatusMatch(query.filter, now),
  };
  const range = dateRangeFilter(query.dateFrom, query.dateTo);
  if (range) match.startTime = range;

  const pipeline: Record<string, unknown>[] = [
    { $match: match },
    { $lookup: { from: 'patients', localField: 'patientId', foreignField: '_id', as: 'patientDoc' } },
    { $unwind: { path: '$patientDoc', preserveNullAndEmptyArrays: true } },
    {
      $facet: {
        rows: [
          { $sort: { startTime: direction, _id: direction } },
          { $skip: skip },
          { $limit: query.limit },
          {
            $project: {
              doctorId: 1,
              patientId: 1,
              patientName: '$patientDoc.name',
              startTime: 1,
              endTime: 1,
              type: 1,
              status: 1,
              createdAt: 1,
              cancelledAt: 1,
              cancellationReason: 1,
            },
          },
        ],
        total: [{ $count: 'value' }],
      },
    },
  ];

  const [facetResult, summaryRows] = await Promise.all([
    Appointment.aggregate<{
      rows: Array<{
        _id: mongoose.Types.ObjectId;
        doctorId: mongoose.Types.ObjectId;
        patientId: mongoose.Types.ObjectId;
        patientName?: string | null;
        startTime: Date;
        endTime: Date;
        type: AppointmentType;
        status: AppointmentStatus;
        createdAt: Date;
        cancelledAt?: Date | null;
        cancellationReason?: CancellationReason | null;
      }>;
      total: Array<{ value: number }>;
    }>(pipeline as unknown as mongoose.PipelineStage[]),
    Appointment.aggregate<{
      total: number;
      today: number;
      upcoming: number;
      past: number;
      completed: number;
      cancelled: number;
    }>([
      { $match: { doctorId } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          today: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $gte: ['$startTime', todayRange.start] },
                    { $lt: ['$startTime', todayRange.end] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          upcoming: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $in: ['$status', ACTIVE_APPOINTMENT_STATUSES] },
                    { $gte: ['$startTime', now] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          past: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $ne: ['$status', APPOINTMENT_STATUSES.CANCELLED] },
                    {
                      $or: [
                        { $lt: ['$startTime', now] },
                        { $in: ['$status', COMPLETED_OR_NO_SHOW] },
                      ],
                    },
                  ],
                },
                1,
                0,
              ],
            },
          },
          completed: {
            $sum: { $cond: [{ $eq: ['$status', APPOINTMENT_STATUSES.COMPLETED] }, 1, 0] },
          },
          cancelled: {
            $sum: { $cond: [{ $eq: ['$status', APPOINTMENT_STATUSES.CANCELLED] }, 1, 0] },
          },
        },
      },
    ]),
  ]);

  const facet = facetResult[0];
  const rows = facet?.rows ?? [];
  const total = facet?.total[0]?.value ?? 0;
  const summaryRow = summaryRows[0];

  return {
    appointments: rows.map((row) => ({
      id: String(row._id),
      reference: String(row._id),
      doctorId: String(row.doctorId),
      patientId: String(row.patientId),
      patient: row.patientName ? { id: String(row.patientId), name: row.patientName } : null,
      startTime: row.startTime.toISOString(),
      endTime: row.endTime.toISOString(),
      type: row.type,
      status: row.status,
      createdAt: iso(row.createdAt) ?? new Date().toISOString(),
      cancelledAt: iso(row.cancelledAt),
      cancellationReason: row.cancellationReason ?? null,
    })),
    pagination: buildPagination(query.page, query.limit, total),
    summary: {
      total: summaryRow?.total ?? 0,
      today: summaryRow?.today ?? 0,
      upcoming: summaryRow?.upcoming ?? 0,
      past: summaryRow?.past ?? 0,
      completed: summaryRow?.completed ?? 0,
      cancelled: summaryRow?.cancelled ?? 0,
    },
    filters: {
      filter: query.filter,
      dateFrom: query.dateFrom ?? null,
      dateTo: query.dateTo ?? null,
      sortOrder: query.sortOrder,
    },
  };
}

export interface AdminAppointmentView {
  id: string;
  reference: string;
  doctorId: string;
  patientId: string;
  startTime: string;
  endTime: string;
  type: AppointmentType;
  status: AppointmentStatus;
  createdAt: string;
  cancelledAt: string | null;
  cancellationReason: CancellationReason | null;
  doctor: {
    id: string;
    name: string;
    specialty: string;
    profileImageUrl: string | null;
    clinicLocation: string | null;
  } | null;
  patient: { id: string; name: string } | null;
}

export interface AdminAppointmentsResult {
  appointments: AdminAppointmentView[];
  pagination: Pagination;
  summary: {
    total: number;
    pending: number;
    confirmed: number;
    cancelled: number;
    completed: number;
    today: number;
  };
  filters: {
    status: AppointmentStatus | null;
    type: AppointmentType | null;
    doctorId: string | null;
    patientId: string | null;
    specialty: string | null;
    dateFrom: string | null;
    dateTo: string | null;
    search: string | null;
    sortBy: AdminAppointmentsQuery['sortBy'];
    sortOrder: 'asc' | 'desc';
  };
}

interface RawAdminAppointmentRow {
  _id: mongoose.Types.ObjectId;
  doctorId: mongoose.Types.ObjectId;
  patientId: mongoose.Types.ObjectId;
  startTime: Date;
  endTime: Date;
  type: AppointmentType;
  status: AppointmentStatus;
  createdAt: Date;
  cancelledAt?: Date | null;
  cancellationReason?: CancellationReason | null;
  doctorName?: string | null;
  doctorSpecialty?: string | null;
  doctorProfileImageUrl?: string | null;
  doctorClinicLocation?: string | null;
  patientName?: string | null;
}

/** GET /api/admin/appointments - platform-wide appointment management list. */
export async function listAdminAppointments(
  query: AdminAppointmentsQuery,
): Promise<AdminAppointmentsResult> {
  const now = new Date();
  const todayRange = utcDayRange(now);
  const direction = query.sortOrder === 'asc' ? 1 : -1;
  const skip = (query.page - 1) * query.limit;

  const match: Record<string, unknown> = {};
  if (query.status) match.status = query.status;
  if (query.type) match.type = query.type;
  if (query.doctorId) match.doctorId = new mongoose.Types.ObjectId(query.doctorId);
  if (query.patientId) match.patientId = new mongoose.Types.ObjectId(query.patientId);
  const range = dateRangeFilter(query.dateFrom, query.dateTo);
  if (range) match.startTime = range;

  const pipeline: Record<string, unknown>[] = [
    { $match: match },
    { $lookup: { from: 'doctors', localField: 'doctorId', foreignField: '_id', as: 'doctorDoc' } },
    { $unwind: { path: '$doctorDoc', preserveNullAndEmptyArrays: true } },
    { $lookup: { from: 'users', localField: 'doctorDoc.userId', foreignField: '_id', as: 'doctorUser' } },
    { $unwind: { path: '$doctorUser', preserveNullAndEmptyArrays: true } },
    { $lookup: { from: 'patients', localField: 'patientId', foreignField: '_id', as: 'patientDoc' } },
    { $unwind: { path: '$patientDoc', preserveNullAndEmptyArrays: true } },
    {
      $addFields: {
        doctorName: '$doctorUser.name',
        doctorSpecialty: '$doctorDoc.specialty',
        doctorProfileImageUrl: '$doctorDoc.profileImageUrl',
        doctorClinicLocation: '$doctorDoc.clinicLocation',
        patientName: '$patientDoc.name',
      },
    },
  ];

  const postMatch: Record<string, unknown>[] = [];
  if (query.specialty) {
    postMatch.push({
      doctorSpecialty: new RegExp(`^${escapeRegex(query.specialty.trim())}$`, 'i'),
    });
  }
  if (query.search) {
    const pattern = literalRegex(query.search);
    const searchOr: Record<string, unknown>[] = [
      { doctorName: pattern },
      { doctorSpecialty: pattern },
      { doctorClinicLocation: pattern },
      { patientName: pattern },
    ];
    if (OBJECT_ID_PATTERN.test(query.search.trim())) {
      searchOr.push({ _id: new mongoose.Types.ObjectId(query.search.trim()) });
    }
    postMatch.push({ $or: searchOr });
  }
  if (postMatch.length === 1) pipeline.push({ $match: postMatch[0] });
  else if (postMatch.length > 1) pipeline.push({ $match: { $and: postMatch } });

  const sortField = query.sortBy;
  pipeline.push({
    $facet: {
      rows: [
        { $sort: { [sortField]: direction, _id: direction } },
        { $skip: skip },
        { $limit: query.limit },
        {
          $project: {
            doctorId: 1,
            patientId: 1,
            startTime: 1,
            endTime: 1,
            type: 1,
            status: 1,
            createdAt: 1,
            cancelledAt: 1,
            cancellationReason: 1,
            doctorName: 1,
            doctorSpecialty: 1,
            doctorProfileImageUrl: 1,
            doctorClinicLocation: 1,
            patientName: 1,
          },
        },
      ],
      total: [{ $count: 'value' }],
    },
  });

  const [facetResult, summaryRows] = await Promise.all([
    Appointment.aggregate<{
      rows: RawAdminAppointmentRow[];
      total: Array<{ value: number }>;
    }>(pipeline as unknown as mongoose.PipelineStage[]),
    Appointment.aggregate<{
      total: number;
      pending: number;
      confirmed: number;
      cancelled: number;
      completed: number;
      today: number;
    }>([
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          pending: { $sum: { $cond: [{ $eq: ['$status', APPOINTMENT_STATUSES.PENDING] }, 1, 0] } },
          confirmed: { $sum: { $cond: [{ $eq: ['$status', APPOINTMENT_STATUSES.CONFIRMED] }, 1, 0] } },
          cancelled: { $sum: { $cond: [{ $eq: ['$status', APPOINTMENT_STATUSES.CANCELLED] }, 1, 0] } },
          completed: { $sum: { $cond: [{ $eq: ['$status', APPOINTMENT_STATUSES.COMPLETED] }, 1, 0] } },
          today: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $gte: ['$startTime', todayRange.start] },
                    { $lt: ['$startTime', todayRange.end] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
  ]);

  const facet = facetResult[0];
  const rows = facet?.rows ?? [];
  const total = facet?.total[0]?.value ?? 0;
  const summaryRow = summaryRows[0];

  return {
    appointments: rows.map((row) => ({
      id: String(row._id),
      reference: String(row._id),
      doctorId: String(row.doctorId),
      patientId: String(row.patientId),
      startTime: row.startTime.toISOString(),
      endTime: row.endTime.toISOString(),
      type: row.type,
      status: row.status,
      createdAt: iso(row.createdAt) ?? new Date().toISOString(),
      cancelledAt: iso(row.cancelledAt),
      cancellationReason: row.cancellationReason ?? null,
      doctor:
        row.doctorSpecialty || row.doctorName
          ? {
              id: String(row.doctorId),
              name: row.doctorName ?? 'Doctor',
              specialty: row.doctorSpecialty ?? '',
              profileImageUrl: row.doctorProfileImageUrl ?? null,
              clinicLocation: row.doctorClinicLocation ?? null,
            }
          : null,
      patient: row.patientName ? { id: String(row.patientId), name: row.patientName } : null,
    })),
    pagination: buildPagination(query.page, query.limit, total),
    summary: {
      total: summaryRow?.total ?? 0,
      pending: summaryRow?.pending ?? 0,
      confirmed: summaryRow?.confirmed ?? 0,
      cancelled: summaryRow?.cancelled ?? 0,
      completed: summaryRow?.completed ?? 0,
      today: summaryRow?.today ?? 0,
    },
    filters: {
      status: query.status ?? null,
      type: query.type ?? null,
      doctorId: query.doctorId ?? null,
      patientId: query.patientId ?? null,
      specialty: query.specialty ?? null,
      dateFrom: query.dateFrom ?? null,
      dateTo: query.dateTo ?? null,
      search: query.search ?? null,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
    },
  };
}

