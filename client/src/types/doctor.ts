/** Public doctor and slot types. Keep in sync with server/src/services/doctor.service.ts. */

export interface DoctorAvailability {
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
  availability: DoctorAvailability[];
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
  sortOrder: 'asc' | 'desc';
}

export interface DoctorListResult {
  doctors: DoctorListItem[];
  pagination: DoctorPagination;
  filters: AppliedDoctorFilters;
  specialties: string[];
}

export type SlotStatus = 'AVAILABLE' | 'BOOKED' | 'UNAVAILABLE';

export interface DoctorSlot {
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

export interface SlotDoctorSummary {
  id: string;
  name: string;
  specialty: string;
  experience: number;
  fees: number;
  profileImageUrl: string | null;
  clinicLocation: string | null;
  availability: DoctorAvailability[];
}

export interface DoctorSlotsResult {
  doctor: SlotDoctorSummary;
  date: string;
  timezone: 'UTC';
  slots: DoctorSlot[];
  summary: SlotSummary;
}

export type SortBy = 'recommended' | 'experience' | 'fees' | 'name';
export type SortOrder = 'asc' | 'desc';

export interface DoctorListParams {
  page?: number;
  limit?: number;
  search?: string;
  name?: string;
  specialty?: string;
  date?: string;
  available?: 'true' | 'false';
  minFees?: number;
  maxFees?: number;
  minExperience?: number;
  sortBy?: SortBy;
  sortOrder?: SortOrder;
}
