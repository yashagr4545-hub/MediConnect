import mongoose from 'mongoose';
import { Doctor } from '../models/index.js';
import type { IDoctorAvailability } from '../types/database.types.js';
import { ApiError } from '../utils/ApiError.js';
import { formatIsoDate } from '../utils/date.js';
import {
  getAvailabilityForDate,
  getAvailabilityForDoctor,
  getDetailedAvailabilityForDoctor,
  utcWeekday,
  validateSlotDate,
  type DetailedSlotSummary,
  type DoctorAvailabilityRange,
} from './slot.service.js';
import {
  MAX_AVAILABILITY_RANGE_DAYS,
  type DoctorAvailabilityQuery,
  type DoctorListQuery,
  type SortOrder,
} from '../validators/doctor.validators.js';

export interface PublicDoctorAvailability {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  slotDurationMinutes: number;
}

export interface DoctorAvailabilityOnDate {
  date: string;
  availableSlots: number;
  totalSlots: number;
}

export interface DoctorListItem {
  id: string;
  name: string;
  specialty: string;
  experience: number;
  fees: number;
  profileImageUrl: string | null;
  qualifications: string[];
  languages: string[];
  clinicLocation: string | null;
  availability: PublicDoctorAvailability[];
  availabilityOnDate?: DoctorAvailabilityOnDate;
}

export interface DoctorDetail extends DoctorListItem {
  biography: string | null;
}

export interface DoctorPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface AppliedDoctorFilters {
  search: string | null;
  name: string | null;
  specialty: string | null;
  date: string | null;
  available: boolean | null;
  minFees: number | null;
  maxFees: number | null;
  minExperience: number | null;
  sortBy: string;
  sortOrder: SortOrder;
}

export interface DoctorListResult {
  doctors: DoctorListItem[];
  pagination: DoctorPagination;
  filters: AppliedDoctorFilters;
  specialties: string[];
}

export interface SlotDoctorSummary {
  id: string;
  name: string;
  specialty: string;
  experience: number;
  fees: number;
  profileImageUrl: string | null;
  clinicLocation: string | null;
  availability: PublicDoctorAvailability[];
}

export interface DoctorSlotsResult {
  doctor: SlotDoctorSummary;
  date: string;
  timezone: 'UTC';
  slots: Awaited<ReturnType<typeof getAvailabilityForDoctor>>['slots'];
  summary: Awaited<ReturnType<typeof getAvailabilityForDoctor>>['summary'];
}

interface RawDoctor {
  _id: mongoose.Types.ObjectId;
  name: string;
  specialty: string;
  experience: number;
  fees: number;
  biography?: string;
  qualifications?: string[];
  languages?: string[];
  profileImageUrl?: string;
  clinicLocation?: string;
  availability?: IDoctorAvailability[];
  createdAt?: Date;
}

const ACTIVE_DOCTOR_LOOKUP: mongoose.PipelineStage[] = [
  { $lookup: { from: 'users', localField: 'userId', foreignField: '_id', as: 'user' } },
  { $unwind: '$user' },
  { $match: { 'user.isActive': true, 'user.role': 'DOCTOR' } },
];

const DOCTOR_PROJECTION: Record<string, unknown> = {
  _id: 1,
  name: '$user.name',
  specialty: 1,
  experience: 1,
  fees: 1,
  biography: 1,
  qualifications: 1,
  languages: 1,
  profileImageUrl: 1,
  clinicLocation: 1,
  availability: 1,
  createdAt: 1,
};

/** Escape user text so it is treated as literal text inside a regular expression. */
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function literalRegex(value: string): RegExp {
  return new RegExp(escapeRegex(value.trim()), 'i');
}

function activeAvailability(availability: IDoctorAvailability[] | undefined): PublicDoctorAvailability[] {
  return (availability ?? [])
    .filter((slot) => slot.isActive !== false)
    .map((slot) => ({
      dayOfWeek: slot.dayOfWeek,
      startTime: slot.startTime,
      endTime: slot.endTime,
      slotDurationMinutes: slot.slotDurationMinutes,
    }))
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime));
}

function toListItem(
  doc: RawDoctor,
  availabilityOnDate?: DoctorAvailabilityOnDate,
): DoctorListItem {
  const item: DoctorListItem = {
    id: String(doc._id),
    name: doc.name,
    specialty: doc.specialty,
    experience: doc.experience,
    fees: doc.fees,
    profileImageUrl: doc.profileImageUrl ?? null,
    qualifications: Array.isArray(doc.qualifications) ? doc.qualifications : [],
    languages: Array.isArray(doc.languages) ? doc.languages : [],
    clinicLocation: doc.clinicLocation ?? null,
    availability: activeAvailability(doc.availability),
  };
  if (availabilityOnDate) item.availabilityOnDate = availabilityOnDate;
  return item;
}

function toDetail(doc: RawDoctor): DoctorDetail {
  return {
    ...toListItem(doc),
    biography: doc.biography ?? null,
  };
}

function effectiveSortOrder(sortBy: DoctorListQuery['sortBy'], sortOrder?: SortOrder): SortOrder {
  if (sortOrder) return sortOrder;
  switch (sortBy) {
    case 'experience':
      return 'desc';
    case 'fees':
      return 'asc';
    case 'name':
      return 'asc';
    case 'recommended':
      return 'desc';
  }
}

function buildSortStage(sortBy: DoctorListQuery['sortBy'], order: SortOrder): Record<string, 1 | -1> {
  const direction: 1 | -1 = order === 'asc' ? 1 : -1;
  switch (sortBy) {
    case 'experience':
      return { experience: direction, _id: 1 };
    case 'fees':
      return { fees: direction, _id: 1 };
    case 'name':
      return { nameLower: direction, _id: 1 };
    case 'recommended':
      // Recommended: most experienced first, lower fees first as a tie-breaker.
      return { experience: -1, fees: 1, _id: 1 };
  }
}

function buildBasePipeline(query: DoctorListQuery, date: Date | null): mongoose.PipelineStage[] {
  const doctorMatch: Record<string, unknown> = {};

  if (query.specialty) {
    doctorMatch.specialty = new RegExp(`^${escapeRegex(query.specialty.trim())}$`, 'i');
  }

  if (query.minFees !== undefined || query.maxFees !== undefined) {
    const fees: Record<string, number> = {};
    if (query.minFees !== undefined) fees.$gte = query.minFees;
    if (query.maxFees !== undefined) fees.$lte = query.maxFees;
    doctorMatch.fees = fees;
  }

  if (query.minExperience !== undefined) {
    doctorMatch.experience = { $gte: query.minExperience };
  }

  // When a date is selected (and the unavailable filter is not used), limit
  // the result to doctors who have an active schedule on that weekday.
  // With available=false we must also include doctors with no schedule that day.
  if (date && query.available !== 'false') {
    doctorMatch.availability = {
      $elemMatch: { dayOfWeek: utcWeekday(date), isActive: { $ne: false } },
    };
  }

  const postMatch: Record<string, unknown>[] = [];

  if (query.name) {
    postMatch.push({ 'user.name': literalRegex(query.name) });
  }

  if (query.search) {
    const pattern = literalRegex(query.search);
    postMatch.push({
      $or: [
        { 'user.name': pattern },
        { specialty: pattern },
        { clinicLocation: pattern },
        { qualifications: pattern },
        { languages: pattern },
        { biography: pattern },
      ],
    });
  }

  const pipeline: mongoose.PipelineStage[] = [];
  if (Object.keys(doctorMatch).length > 0) pipeline.push({ $match: doctorMatch });
  pipeline.push(...ACTIVE_DOCTOR_LOOKUP);
  if (postMatch.length === 1) pipeline.push({ $match: postMatch[0]! });
  if (postMatch.length > 1) pipeline.push({ $match: { $and: postMatch } });
  pipeline.push({ $project: DOCTOR_PROJECTION });
  return pipeline;
}

function emptyPage(limit: number, page: number): DoctorPagination {
  return {
    page,
    limit,
    total: 0,
    totalPages: 0,
    hasNextPage: false,
    hasPreviousPage: false,
  };
}

function buildPagination(page: number, limit: number, total: number): DoctorPagination {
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

/** Distinct specialties of active doctors, for the filter panel. */
async function getActiveSpecialties(): Promise<string[]> {
  const rows = await Doctor.aggregate<{ _id: string }>([
    ...ACTIVE_DOCTOR_LOOKUP,
    { $group: { _id: '$specialty' } },
    { $sort: { _id: 1 } },
    { $limit: 200 },
  ]);
  return rows.map((row) => row._id).filter((value) => typeof value === 'string' && value.length > 0);
}

/**
 * Paginated doctor listing with search, filters, sorting and optional
 * availability on a selected date.
 */
export async function listDoctors(query: DoctorListQuery): Promise<DoctorListResult> {
  const now = new Date();
  const date = query.date ? validateSlotDate(query.date, now) : null;
  const page = query.page;
  const limit = query.limit;
  const sortOrder = effectiveSortOrder(query.sortBy, query.sortOrder);
  const sortStage = buildSortStage(query.sortBy, sortOrder);

  const pipeline = buildBasePipeline(query, date);
  if (query.sortBy === 'name') {
    pipeline.push({ $addFields: { nameLower: { $toLower: '$name' } } });
  }
  pipeline.push({ $sort: sortStage });

  const filters: AppliedDoctorFilters = {
    search: query.search ?? null,
    name: query.name ?? null,
    specialty: query.specialty ?? null,
    date: query.date ?? null,
    available: query.available === undefined ? null : query.available === 'true',
    minFees: query.minFees ?? null,
    maxFees: query.maxFees ?? null,
    minExperience: query.minExperience ?? null,
    sortBy: query.sortBy,
    sortOrder,
  };

  const needsAvailabilityFilter = date !== null && query.available !== undefined;

  let pageDocs: RawDoctor[];
  let total: number;

  if (needsAvailabilityFilter && date) {
    // Availability depends on appointments and active holds, so it is computed
    // with two batched queries for all matched doctors, then filtered in memory.
    const allDocs = await Doctor.aggregate<RawDoctor>(pipeline);
    const availability = await getAvailabilityForDate(
      allDocs.map((doc) => ({ id: String(doc._id), availability: doc.availability ?? [] })),
      date,
      now,
    );
    const wantAvailable = query.available === 'true';
    const matchingDocs = allDocs.filter((doc) => {
      const availableCount = availability.get(String(doc._id))?.summary.available ?? 0;
      return wantAvailable ? availableCount > 0 : availableCount === 0;
    });
    total = matchingDocs.length;
    pageDocs = matchingDocs.slice((page - 1) * limit, page * limit);
  } else {
    const facetResult = await Doctor.aggregate<{
      total: Array<{ value: number }>;
      doctors: RawDoctor[];
    }>([
      ...pipeline,
      {
        $facet: {
          total: [{ $count: 'value' }],
          doctors: [{ $skip: (page - 1) * limit }, { $limit: limit }],
        },
      },
    ]);
    const facet = facetResult[0];
    total = facet?.total[0]?.value ?? 0;
    pageDocs = facet?.doctors ?? [];
  }

  let availabilityOnDate: Map<string, { availableSlots: number; totalSlots: number }> | null = null;
  if (date) {
    const availability = await getAvailabilityForDate(
      pageDocs.map((doc) => ({ id: String(doc._id), availability: doc.availability ?? [] })),
      date,
      now,
    );
    availabilityOnDate = new Map(
      [...availability.entries()].map(([id, value]) => [
        id,
        { availableSlots: value.summary.available, totalSlots: value.summary.total },
      ]),
    );
  }

  const specialties = await getActiveSpecialties();
  const dateLabel = date ? formatIsoDate(date) : null;

  return {
    doctors: pageDocs.map((doc) => {
      const id = String(doc._id);
      const dayInfo = availabilityOnDate?.get(id);
      return toListItem(
        doc,
        dayInfo && dateLabel
          ? { date: dateLabel, availableSlots: dayInfo.availableSlots, totalSlots: dayInfo.totalSlots }
          : undefined,
      );
    }),
    pagination: total === 0 ? emptyPage(limit, page) : buildPagination(page, limit, total),
    filters,
    specialties,
  };
}

async function findActiveDoctorById(doctorId: string): Promise<RawDoctor | null> {
  if (!mongoose.isValidObjectId(doctorId)) return null;
  const rows = await Doctor.aggregate<RawDoctor>([
    { $match: { _id: new mongoose.Types.ObjectId(doctorId) } },
    ...ACTIVE_DOCTOR_LOOKUP,
    { $project: DOCTOR_PROJECTION },
    { $limit: 1 },
  ]);
  return rows[0] ?? null;
}

/** Public doctor profile. Returns 404 for missing or inactive doctors. */
export async function getDoctorById(doctorId: string): Promise<DoctorDetail> {
  const doctor = await findActiveDoctorById(doctorId);
  if (!doctor) {
    throw ApiError.notFound('Doctor not found');
  }
  return toDetail(doctor);
}

export interface DoctorAvailabilityResult extends DoctorAvailabilityRange {
  doctor: SlotDoctorSummary;
  summary: DetailedSlotSummary;
}

/**
 * GET /api/doctors/:doctorId/availability - detailed slots (including HELD)
 * for one UTC date or a range of up to 31 days. Reuses the phase 04 doctor
 * lookup and UTC schedule rules; only two booking queries run for the range.
 */
export async function getDoctorAvailability(
  doctorId: string,
  query: DoctorAvailabilityQuery,
): Promise<DoctorAvailabilityResult> {
  const now = new Date();
  const singleDate = query.date ? validateSlotDate(query.date, now) : null;
  const fromDate = singleDate ?? validateSlotDate(query.from ?? formatIsoDate(now), now);
  const toDate = singleDate ?? validateSlotDate(query.to ?? query.from ?? formatIsoDate(now), now);
  if (toDate.getTime() < fromDate.getTime()) {
    throw ApiError.unprocessable('Validation failed', [
      { field: 'to', message: 'End date must be on or after the start date' },
    ]);
  }
  const rangeDays = Math.floor((toDate.getTime() - fromDate.getTime()) / 86_400_000) + 1;
  if (rangeDays > MAX_AVAILABILITY_RANGE_DAYS) {
    throw ApiError.unprocessable('Validation failed', [
      { field: 'to', message: `Select a date range of at most ${MAX_AVAILABILITY_RANGE_DAYS} days` },
    ]);
  }

  const doctor = await findActiveDoctorById(doctorId);
  if (!doctor) {
    throw ApiError.notFound('Doctor not found');
  }

  const availability = await getDetailedAvailabilityForDoctor(
    { id: String(doctor._id), availability: doctor.availability ?? [] },
    fromDate,
    toDate,
    now,
  );

  return {
    doctor: {
      id: String(doctor._id),
      name: doctor.name,
      specialty: doctor.specialty,
      experience: doctor.experience,
      fees: doctor.fees,
      profileImageUrl: doctor.profileImageUrl ?? null,
      clinicLocation: doctor.clinicLocation ?? null,
      availability: activeAvailability(doctor.availability),
    },
    ...availability,
    summary: availability.totals,
  };
}

/** Read-only slot availability for one doctor and date. */
export async function getDoctorSlots(doctorId: string, dateString: string): Promise<DoctorSlotsResult> {
  const now = new Date();
  const date = validateSlotDate(dateString, now);
  const doctor = await findActiveDoctorById(doctorId);
  if (!doctor) {
    throw ApiError.notFound('Doctor not found');
  }

  const availability = await getAvailabilityForDoctor(
    { id: String(doctor._id), availability: doctor.availability ?? [] },
    date,
    now,
  );

  return {
    doctor: {
      id: String(doctor._id),
      name: doctor.name,
      specialty: doctor.specialty,
      experience: doctor.experience,
      fees: doctor.fees,
      profileImageUrl: doctor.profileImageUrl ?? null,
      clinicLocation: doctor.clinicLocation ?? null,
      availability: activeAvailability(doctor.availability),
    },
    date: formatIsoDate(date),
    timezone: 'UTC',
    slots: availability.slots,
    summary: availability.summary,
  };
}
