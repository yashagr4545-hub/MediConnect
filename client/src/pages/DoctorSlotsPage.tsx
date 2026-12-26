import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import Alert from '../components/Alert';
import BookingPanel, { type BookingFormPayload } from '../components/BookingPanel';
import DoctorAvatar from '../components/DoctorAvatar';
import LoadingIndicator from '../components/LoadingIndicator';
import { useAuth } from '../context/AuthContext';
import {
  createAppointment,
  createSlotHold,
  getSlotHold,
  releaseSlotHold,
} from '../services/bookingService';
import { isRequestCanceled, parseApiError } from '../services/apiClient';
import { getDoctor, getDoctorSlots } from '../services/doctorService';
import { joinWaitlist } from '../services/waitlistService';
import { ROUTES } from '../routes/paths';
import type { Appointment, AppointmentType, SlotHold } from '../types/booking';
import type { PatientProfile } from '../types/auth';
import type { DoctorDetail, DoctorSlot, DoctorSlotsResult } from '../types/doctor';
import {
  DAY_NAMES,
  formatDisplayDate,
  formatLocalTimeRange,
  isPastIsoDate,
  isValidIsoDate,
  localTimeZoneLabel,
  todayIsoDate,
} from '../utils/date';

const SLOT_STATUS_LABEL: Record<DoctorSlot['status'], string> = {
  AVAILABLE: 'Available',
  BOOKED: 'Booked',
  UNAVAILABLE: 'Unavailable',
};

const APPOINTMENT_TYPE_LABEL: Record<AppointmentType, string> = {
  IN_PERSON: 'In person',
  VIDEO: 'Video consultation',
};

const APPOINTMENT_STATUS_LABEL: Record<string, string> = {
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  CANCELLED: 'Cancelled',
  COMPLETED: 'Completed',
  NO_SHOW: 'No show',
};

const HOLD_STORAGE_PREFIX = 'mediconnect.slotHold.';
const EXPIRED_HOLD_MESSAGE =
  'Your reservation has expired. Please select another slot. The slot is available again.';

const MAPPABLE_BOOKING_FIELDS = new Set([
  'type',
  'appointmentDate',
  'patient.name',
  'patient.email',
  'patient.contact',
]);

interface StoredHold {
  holdId: string;
  doctorId: string;
  date: string;
  bookingKey: string;
}

function holdStorageKey(doctorId: string): string {
  return `${HOLD_STORAGE_PREFIX}${doctorId}`;
}

function readStoredHold(doctorId: string): StoredHold | null {
  try {
    const raw = window.sessionStorage.getItem(holdStorageKey(doctorId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredHold> | null;
    if (
      !parsed ||
      typeof parsed.holdId !== 'string' ||
      typeof parsed.doctorId !== 'string' ||
      typeof parsed.date !== 'string' ||
      typeof parsed.bookingKey !== 'string'
    ) {
      return null;
    }
    return {
      holdId: parsed.holdId,
      doctorId: parsed.doctorId,
      date: parsed.date,
      bookingKey: parsed.bookingKey,
    };
  } catch {
    return null;
  }
}

function writeStoredHold(doctorId: string, value: StoredHold): void {
  try {
    window.sessionStorage.setItem(holdStorageKey(doctorId), JSON.stringify(value));
  } catch {
    // Storage can be unavailable (private mode). The hold still works in memory.
  }
}

function clearStoredHold(doctorId: string): void {
  try {
    window.sessionStorage.removeItem(holdStorageKey(doctorId));
  } catch {
    // Nothing to clear.
  }
}

function newBookingKey(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fall back to a timestamp-based key.
  }
  return `bk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Group weekly availability by weekday, ordered Monday to Sunday. */
function groupWeeklySchedule(availability: DoctorDetail['availability']) {
  const order = [1, 2, 3, 4, 5, 6, 0];
  return order
    .map((day) => ({
      day,
      name: DAY_NAMES[day] ?? '',
      times: availability
        .filter((slot) => slot.dayOfWeek === day)
        .sort((a, b) => a.startTime.localeCompare(b.startTime)),
    }))
    .filter((entry) => entry.times.length > 0);
}

/**
 * Doctor slots and booking page.
 * Any visitor can browse availability. A signed-in patient selects an
 * available slot to hold it for five minutes, then completes the booking form.
 */
export default function DoctorSlotsPage() {
  const { doctorId = '' } = useParams<{ doctorId: string }>();
  const { user, status: authStatus } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const fromSearch = (location.state as { fromSearch?: string } | null)?.fromSearch ?? '';
  const backTo = fromSearch ? `${ROUTES.DOCTORS}?${fromSearch}` : ROUTES.DOCTORS;
  const currentPath = `${location.pathname}${location.search}`;

  const urlDate = searchParams.get('date') ?? '';
  const selectedDate = isValidIsoDate(urlDate) && !isPastIsoDate(urlDate) ? urlDate : todayIsoDate();
  const timeZone = localTimeZoneLabel();

  const [dateError, setDateError] = useState<string | null>(null);
  const [doctor, setDoctor] = useState<DoctorDetail | null>(null);
  const [doctorLoading, setDoctorLoading] = useState(true);
  const [doctorError, setDoctorError] = useState<{ message: string; status?: number } | null>(null);
  const [doctorRetry, setDoctorRetry] = useState(0);

  const [slotsData, setSlotsData] = useState<DoctorSlotsResult | null>(null);
  const [slotsLoading, setSlotsLoading] = useState(true);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [slotsRetry, setSlotsRetry] = useState(0);

  const [activeHold, setActiveHold] = useState<SlotHold | null>(null);
  const [bookingKey, setBookingKey] = useState<string | null>(null);
  const [holdLoadingSlot, setHoldLoadingSlot] = useState<string | null>(null);
  const [holdRestoring, setHoldRestoring] = useState(false);
  const [holdError, setHoldError] = useState<string | null>(null);
  const [needLogin, setNeedLogin] = useState(false);
  const [expiredNotice, setExpiredNotice] = useState<string | null>(null);
  const [releasing, setReleasing] = useState(false);
  const [bookingSubmitting, setBookingSubmitting] = useState(false);
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [bookingFieldErrors, setBookingFieldErrors] = useState<Record<string, string>>({});
  const [holdCheckFailed, setHoldCheckFailed] = useState(false);
  const [bookingSuccess, setBookingSuccess] = useState<Appointment | null>(null);
  const [waitlistJoining, setWaitlistJoining] = useState(false);
  const [waitlistMessage, setWaitlistMessage] = useState<string | null>(null);
  const [waitlistError, setWaitlistError] = useState<string | null>(null);

  const holdRequestRef = useRef(false);
  const bookingRequestRef = useRef(false);

  // Load the doctor profile.
  useEffect(() => {
    const controller = new AbortController();
    setDoctorLoading(true);
    setDoctorError(null);
    setDoctor(null);

    getDoctor(doctorId, controller.signal)
      .then((result) => {
        setDoctor(result);
        setDoctorLoading(false);
      })
      .catch((requestError: unknown) => {
        if (isRequestCanceled(requestError)) return;
        const parsed = parseApiError(requestError, 'We could not load this doctor. Please try again.');
        setDoctorError({ message: parsed.message, status: parsed.status });
        setDoctorLoading(false);
      });

    return () => controller.abort();
  }, [doctorId, doctorRetry]);

  // Load slots whenever the doctor or the selected date changes.
  useEffect(() => {
    const controller = new AbortController();
    setSlotsLoading(true);
    setSlotsError(null);
    setSlotsData(null);

    getDoctorSlots(doctorId, selectedDate, controller.signal)
      .then((result) => {
        setSlotsData(result);
        setSlotsLoading(false);
      })
      .catch((requestError: unknown) => {
        if (isRequestCanceled(requestError)) return;
        setSlotsError(parseApiError(requestError, 'We could not load slots. Please try again.').message);
        setSlotsLoading(false);
      });

    return () => controller.abort();
  }, [doctorId, selectedDate, slotsRetry]);

  // Restore an unfinished hold after a page refresh (sessionStorage + server check).
  useEffect(() => {
    const stored = readStoredHold(doctorId);
    if (!stored) return;
    if (stored.date !== selectedDate) {
      clearStoredHold(doctorId);
      return;
    }
    if (authStatus !== 'authenticated' || user?.role !== 'PATIENT') return;

    const controller = new AbortController();
    let cancelled = false;
    setHoldRestoring(true);

    getSlotHold(stored.holdId, controller.signal)
      .then((hold) => {
        if (cancelled) return;
        if (hold.status === 'ACTIVE' && Date.parse(hold.lockedUntil) > Date.now()) {
          setActiveHold(hold);
          setBookingKey(stored.bookingKey);
        } else {
          clearStoredHold(doctorId);
          setActiveHold(null);
          setBookingKey(null);
          if (hold.status === 'EXPIRED') setExpiredNotice(EXPIRED_HOLD_MESSAGE);
          else if (hold.status === 'CONSUMED') {
            setExpiredNotice('This slot hold was already used for an appointment.');
          }
          setSlotsRetry((tick) => tick + 1);
        }
      })
      .catch((requestError: unknown) => {
        if (cancelled || isRequestCanceled(requestError)) return;
        const parsed = parseApiError(requestError, '');
        if (parsed.status === 404 || parsed.status === 403 || parsed.status === 422) {
          clearStoredHold(doctorId);
          setExpiredNotice('Your previous slot hold is no longer available. Select a slot to try again.');
          setSlotsRetry((tick) => tick + 1);
        }
      })
      .finally(() => {
        if (!cancelled) setHoldRestoring(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [doctorId, selectedDate, authStatus, user?.role]);

  const weeklySchedule = useMemo(() => groupWeeklySchedule(doctor?.availability ?? []), [doctor?.availability]);

  const handleHoldExpired = useCallback(() => {
    clearStoredHold(doctorId);
    setActiveHold(null);
    setBookingKey(null);
    setBookingError(null);
    setBookingFieldErrors({});
    setHoldCheckFailed(false);
    setExpiredNotice(EXPIRED_HOLD_MESSAGE);
    setSlotsRetry((tick) => tick + 1);
  }, [doctorId]);

  function handleDateChange(value: string) {
    // The appointment date is tied to the held slot. Release the hold first.
    if (activeHold || bookingSubmitting || releasing) return;
    if (!value) return;
    if (!isValidIsoDate(value)) {
      setDateError('Enter a valid date.');
      return;
    }
    if (isPastIsoDate(value)) {
      setDateError('Choose today or a later date.');
      return;
    }
    setDateError(null);
    setHoldError(null);
    setNeedLogin(false);
    setExpiredNotice(null);
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set('date', value);
        return next;
      },
      { replace: true },
    );
  }

  async function handleJoinWaitlist() {
    if (waitlistJoining || !user || user.role !== 'PATIENT') return;
    setWaitlistJoining(true);
    setWaitlistMessage(null);
    setWaitlistError(null);
    try {
      await joinWaitlist(doctorId, selectedDate);
      setWaitlistMessage('You are on the waitlist for this date. Check your patient dashboard for offers.');
    } catch (requestError: unknown) {
      const parsed = parseApiError(requestError, 'We could not add you to the waitlist. Please try again.');
      if (parsed.status === 409) {
        setWaitlistMessage(parsed.message);
      } else {
        setWaitlistError(parsed.message);
      }
    } finally {
      setWaitlistJoining(false);
    }
  }

  async function handleSelectSlot(slot: DoctorSlot) {
    if (slot.status !== 'AVAILABLE' || holdRequestRef.current || holdRestoring || activeHold || bookingSubmitting) {
      return;
    }
    if (authStatus !== 'authenticated' || !user) {
      setNeedLogin(true);
      setHoldError('Sign in as a patient to reserve this slot.');
      return;
    }
    if (user.role !== 'PATIENT') {
      setNeedLogin(false);
      setHoldError('Only patient accounts can reserve appointments. Sign in with a patient account.');
      return;
    }

    holdRequestRef.current = true;
    setHoldLoadingSlot(slot.startTime);
    setHoldError(null);
    setNeedLogin(false);
    setExpiredNotice(null);
    setBookingError(null);
    setBookingFieldErrors({});
    setHoldCheckFailed(false);
    setBookingSuccess(null);

    try {
      const hold = await createSlotHold(doctorId, slot.startTime);
      const key = newBookingKey();
      setActiveHold(hold);
      setBookingKey(key);
      writeStoredHold(doctorId, { holdId: hold.id, doctorId, date: selectedDate, bookingKey: key });
    } catch (requestError: unknown) {
      const parsed = parseApiError(requestError, 'We could not hold this slot. Please try again.');
      setHoldError(parsed.message);
      if (parsed.status === 401) {
        setNeedLogin(true);
      } else if (parsed.status === 409) {
        // Another patient took the slot first. Refresh the real availability.
        setSlotsRetry((tick) => tick + 1);
      }
    } finally {
      holdRequestRef.current = false;
      setHoldLoadingSlot(null);
    }
  }

  async function handleReleaseHold() {
    if (!activeHold || releasing || bookingSubmitting) return;
    setReleasing(true);
    setBookingError(null);
    setBookingFieldErrors({});
    setHoldError(null);
    let released = false;
    try {
      await releaseSlotHold(activeHold.id);
      released = true;
    } catch (requestError: unknown) {
      if (!isRequestCanceled(requestError)) {
        const parsed = parseApiError(requestError, 'We could not release the slot. Please try again.');
        if (parsed.status === 404 || parsed.status === 409) {
          released = true;
        } else {
          setHoldError(parsed.message);
        }
      }
    } finally {
      setReleasing(false);
    }
    if (released) {
      clearStoredHold(doctorId);
      setActiveHold(null);
      setBookingKey(null);
      setHoldCheckFailed(false);
      setSlotsRetry((tick) => tick + 1);
    }
  }

  async function handleCheckHoldStatus() {
    if (!activeHold) return;
    setBookingError(null);
    try {
      const hold = await getSlotHold(activeHold.id);
      if (hold.status === 'ACTIVE' && Date.parse(hold.lockedUntil) > Date.now()) {
        setActiveHold(hold);
        setHoldCheckFailed(false);
      } else {
        clearStoredHold(doctorId);
        setActiveHold(null);
        setBookingKey(null);
        setHoldCheckFailed(false);
        if (hold.status === 'EXPIRED') setExpiredNotice(EXPIRED_HOLD_MESSAGE);
        setSlotsRetry((tick) => tick + 1);
      }
    } catch (requestError: unknown) {
      const parsed = parseApiError(requestError, 'We could not check your hold. Please try again.');
      if (parsed.status === 404) {
        clearStoredHold(doctorId);
        setActiveHold(null);
        setBookingKey(null);
        setHoldCheckFailed(false);
        setExpiredNotice(EXPIRED_HOLD_MESSAGE);
        setSlotsRetry((tick) => tick + 1);
      } else {
        setBookingError(parsed.message);
      }
    }
  }

  function handleClearBookingFieldError(serverField: string) {
    setBookingFieldErrors((previous) => {
      if (!(serverField in previous)) return previous;
      const next = { ...previous };
      delete next[serverField];
      return next;
    });
  }

  async function handleConfirmBooking(payload: BookingFormPayload) {
    if (!activeHold || !bookingKey || bookingRequestRef.current || bookingSubmitting) return;
    if (Date.parse(activeHold.lockedUntil) <= Date.now()) {
      handleHoldExpired();
      return;
    }

    bookingRequestRef.current = true;
    setBookingSubmitting(true);
    setBookingError(null);
    setBookingFieldErrors({});
    setHoldCheckFailed(false);
    const holdId = activeHold.id;

    try {
      const appointment = await createAppointment(
        {
          holdId,
          doctorId,
          appointmentDate: selectedDate,
          type: payload.type,
          patient: payload.patient,
        },
        bookingKey,
      );
      setBookingSuccess(appointment);
      setActiveHold(null);
      setBookingKey(null);
      clearStoredHold(doctorId);
      setExpiredNotice(null);
      setHoldError(null);
      setNeedLogin(false);
      setBookingFieldErrors({});
      setSlotsRetry((tick) => tick + 1);
    } catch (requestError: unknown) {
      const parsed = parseApiError(requestError, 'We could not complete your booking. Please try again.');
      const fieldErrorKeys = Object.keys(parsed.fieldErrors);
      setBookingFieldErrors(parsed.fieldErrors);
      const hasMappedFieldErrors = fieldErrorKeys.some((key) => MAPPABLE_BOOKING_FIELDS.has(key));
      const hasUnmappedFieldErrors = fieldErrorKeys.some((key) => !MAPPABLE_BOOKING_FIELDS.has(key));
      setBookingError(
        fieldErrorKeys.length > 0 && hasMappedFieldErrors && !hasUnmappedFieldErrors
          ? 'Please correct the highlighted fields and try again.'
          : parsed.message,
      );
      // Recheck the real hold status before another submission is allowed.
      try {
        const fresh = await getSlotHold(holdId);
        if (fresh.status === 'ACTIVE' && Date.parse(fresh.lockedUntil) > Date.now()) {
          setActiveHold(fresh);
        } else {
          clearStoredHold(doctorId);
          setActiveHold(null);
          setBookingKey(null);
          setBookingFieldErrors({});
          if (fresh.status === 'EXPIRED') setExpiredNotice(EXPIRED_HOLD_MESSAGE);
          else if (fresh.status === 'CONSUMED') {
            setExpiredNotice('This slot hold was already used for an appointment.');
          }
          setSlotsRetry((tick) => tick + 1);
        }
      } catch (statusError: unknown) {
        if (isRequestCanceled(statusError)) return;
        const statusParsed = parseApiError(statusError, '');
        if (statusParsed.status === 404) {
          clearStoredHold(doctorId);
          setActiveHold(null);
          setBookingKey(null);
          setExpiredNotice(EXPIRED_HOLD_MESSAGE);
          setSlotsRetry((tick) => tick + 1);
        } else {
          setHoldCheckFailed(true);
        }
      }
    } finally {
      bookingRequestRef.current = false;
      setBookingSubmitting(false);
    }
  }

  const notFound = doctorError?.status === 404 || doctorError?.status === 422;
  const slots = slotsData?.slots ?? [];
  const availableCount = slotsData?.summary.available ?? 0;
  const holdBusy = holdLoadingSlot !== null || holdRestoring;
  const patientProfile = user?.role === 'PATIENT' ? (user.profile as PatientProfile | null) : null;
  const bookingPatient =
    user && user.role === 'PATIENT'
      ? {
          name: (patientProfile?.name ?? user.name) || '',
          email: user.email,
          contact: patientProfile?.contact ?? '',
        }
      : null;

  return (
    <div className="slots-page">
      <Link to={backTo} className="back-link">
        <span aria-hidden="true">←</span> Back to doctors
      </Link>

      {doctorLoading && (
        <div className="state-card" role="status">
          <LoadingIndicator label="Loading doctor details..." />
        </div>
      )}

      {!doctorLoading && doctorError && (
        <div className="state-card" role="alert">
          <h1>{notFound ? 'Doctor not found' : 'We could not load this doctor'}</h1>
          <p>
            {notFound
              ? 'This doctor profile is not available. The link may be incorrect, or the doctor is no longer listed.'
              : doctorError.message}
          </p>
          {!notFound && (
            <button type="button" className="btn btn-primary" onClick={() => setDoctorRetry((tick) => tick + 1)}>
              Try again
            </button>
          )}
          <Link to={ROUTES.DOCTORS} className="btn btn-secondary">
            Find a doctor
          </Link>
        </div>
      )}

      {!doctorLoading && !doctorError && doctor && (
        <div className="slots-layout">
          <aside className="slot-doctor-card" aria-labelledby="slot-doctor-name">
            <div className="slot-doctor-head">
              <DoctorAvatar name={doctor.name} imageUrl={doctor.profileImageUrl} size="lg" />
              <div>
                <p className="dashboard-eyebrow">Doctor profile</p>
                <h1 id="slot-doctor-name">{doctor.name}</h1>
                <p className="doctor-specialty">{doctor.specialty}</p>
              </div>
            </div>

            <dl className="doctor-facts doctor-facts-stacked">
              <div>
                <dt>Experience</dt>
                <dd>
                  {doctor.experience} {doctor.experience === 1 ? 'year' : 'years'}
                </dd>
              </div>
              <div>
                <dt>Consultation fee</dt>
                <dd>{doctor.fees.toLocaleString()}</dd>
              </div>
              {doctor.clinicLocation && (
                <div>
                  <dt>Clinic location</dt>
                  <dd>{doctor.clinicLocation}</dd>
                </div>
              )}
            </dl>

            {doctor.biography && (
              <div className="slot-doctor-section">
                <h2>About</h2>
                <p>{doctor.biography}</p>
              </div>
            )}

            {doctor.qualifications.length > 0 && (
              <div className="slot-doctor-section">
                <h2>Qualifications</h2>
                <p>{doctor.qualifications.join(', ')}</p>
              </div>
            )}

            {doctor.languages.length > 0 && (
              <div className="slot-doctor-section">
                <h2>Languages</h2>
                <p>{doctor.languages.join(', ')}</p>
              </div>
            )}

            <div className="slot-doctor-section">
              <h2>Weekly consultation hours</h2>
              {weeklySchedule.length === 0 ? (
                <p className="dashboard-muted">No consultation hours are published yet.</p>
              ) : (
                <dl className="weekly-schedule">
                  {weeklySchedule.map((entry) => (
                    <div key={entry.day}>
                      <dt>{entry.name}</dt>
                      <dd>
                        {entry.times.map((slot) => `${slot.startTime}–${slot.endTime}`).join(', ')}
                        <span className="weekly-duration"> ({entry.times[0]?.slotDurationMinutes} min slots)</span>
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              <p className="field-hint">Weekly hours are listed in UTC. Slot buttons below show your local time.</p>
            </div>
          </aside>

          <section className="slot-panel" aria-labelledby="slots-title">
            <div className="slot-panel-head">
              <div>
                <h2 id="slots-title">Available time slots</h2>
                <p className="slots-date-label">
                  Date selected: <strong>{formatDisplayDate(selectedDate)}</strong>
                  <span className="slots-weekday"> (UTC calendar date)</span>
                </p>
              </div>

              <div className="slot-date-field">
                <label htmlFor="slot-date" className="field-label">
                  Appointment date
                </label>
                <input
                  id="slot-date"
                  type="date"
                  className="field-input"
                  min={todayIsoDate()}
                  value={selectedDate}
                  onChange={(event) => handleDateChange(event.target.value)}
                  disabled={bookingSubmitting || releasing || holdBusy || activeHold !== null}
                  aria-invalid={dateError ? true : undefined}
                  aria-describedby={dateError ? 'slot-date-error' : 'slot-date-hint'}
                />
                {dateError && (
                  <p id="slot-date-error" className="field-error">
                    <span className="field-error-icon" aria-hidden="true">
                      !
                    </span>
                    <span>{dateError}</span>
                  </p>
                )}
              </div>
            </div>

            <p id="slot-date-hint" className="slot-timezone-note">
              Times are shown in your local time ({timeZone}). Select an available slot to hold it for five minutes
              and complete your booking.
              {activeHold && ' Release your held slot before changing the date.'}
            </p>

            {user?.role === 'PATIENT' && (
              <div className="slot-waitlist-bar">
                <div>
                  <p className="slot-waitlist-title">No suitable time on this date?</p>
                  <p className="slot-waitlist-text">
                    Join the waitlist. If a patient cancels, you may receive a time-limited offer for the slot.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void handleJoinWaitlist()}
                  disabled={waitlistJoining || bookingSubmitting || activeHold !== null}
                  aria-busy={waitlistJoining || undefined}
                >
                  {waitlistJoining ? 'Joining waitlist...' : 'Join waitlist for this date'}
                </button>
                {waitlistMessage && (
                  <p className="slot-waitlist-message" role="status">
                    {waitlistMessage}
                  </p>
                )}
                {waitlistError && (
                  <p className="field-error slot-waitlist-error" role="alert">
                    <span className="field-error-icon" aria-hidden="true">
                      !
                    </span>
                    <span>{waitlistError}</span>
                  </p>
                )}
              </div>
            )}

            {bookingSuccess && (
              <section className="booking-confirmation" aria-labelledby="booking-confirmed-title" role="status">
                <div className="booking-confirmation-head">
                  <span className="booking-confirmation-icon" aria-hidden="true">
                    ✓
                  </span>
                  <div>
                    <h3 id="booking-confirmed-title">Appointment booked</h3>
                    <p>Your appointment is confirmed. Please arrive a few minutes early.</p>
                  </div>
                </div>
                <dl className="booking-details">
                  <div>
                    <dt>Doctor</dt>
                    <dd>
                      {bookingSuccess.doctor?.name ?? doctor.name}
                      {bookingSuccess.doctor?.specialty ? ` (${bookingSuccess.doctor.specialty})` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt>Date and time</dt>
                    <dd>
                      {formatDisplayDate(selectedDate)},{' '}
                      {formatLocalTimeRange(bookingSuccess.startTime, bookingSuccess.endTime)} ({timeZone})
                    </dd>
                  </div>
                  <div>
                    <dt>Appointment type</dt>
                    <dd>{APPOINTMENT_TYPE_LABEL[bookingSuccess.type]}</dd>
                  </div>
                  <div>
                    <dt>Status</dt>
                    <dd>{APPOINTMENT_STATUS_LABEL[bookingSuccess.status] ?? bookingSuccess.status}</dd>
                  </div>
                  <div>
                    <dt>Reference</dt>
                    <dd className="booking-reference">{bookingSuccess.id}</dd>
                  </div>
                </dl>
                <div className="booking-actions">
                  <button type="button" className="btn btn-primary" onClick={() => setBookingSuccess(null)}>
                    Book another slot
                  </button>
                  <Link to={ROUTES.DOCTORS} className="btn btn-secondary">
                    Find another doctor
                  </Link>
                </div>
              </section>
            )}

            {expiredNotice && !bookingSuccess && (
              <Alert variant="info" title="Slot hold expired">
                {expiredNotice}
              </Alert>
            )}

            {needLogin && (
              <Alert variant="info" title="Patient sign-in required">
                <p>Sign in with a patient account to hold this slot and complete your booking.</p>
                <div className="booking-actions">
                  <Link
                    to={ROUTES.LOGIN}
                    state={{ from: currentPath }}
                    className="btn btn-primary btn-sm"
                  >
                    Log in as a patient
                  </Link>
                  <Link to={ROUTES.REGISTER} className="btn btn-secondary btn-sm">
                    Create patient account
                  </Link>
                </div>
              </Alert>
            )}

            {holdError && !needLogin && (
              <Alert variant="error" title="We could not reserve this slot">
                {holdError}
              </Alert>
            )}

            {holdError && needLogin && (
              <Alert variant="error" title="We could not reserve this slot">
                {holdError}
              </Alert>
            )}

            {holdRestoring && (
              <p className="slots-summary" role="status">
                <LoadingIndicator label="Checking your existing slot hold..." />
              </p>
            )}

            {slotsLoading && (
              <div className="slots-loading" role="status">
                <LoadingIndicator label="Loading slots..." />
                <div className="slot-grid" aria-hidden="true">
                  {Array.from({ length: 6 }, (_, index) => (
                    <span key={index} className="slot-skeleton" />
                  ))}
                </div>
              </div>
            )}

            {!slotsLoading && slotsError && (
              <Alert variant="error" title="We could not load slots">
                <p>{slotsError}</p>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm alert-action"
                  onClick={() => setSlotsRetry((tick) => tick + 1)}
                >
                  Try again
                </button>
              </Alert>
            )}

            {!slotsLoading && !slotsError && slotsData && (
              <>
                {slots.length === 0 ? (
                  <div className="state-card state-card-compact">
                    <h3>No available slots for this date. Try another date.</h3>
                    <p>This doctor has no consultation hours on the selected day.</p>
                  </div>
                ) : (
                  <>
                    {availableCount === 0 && (
                      <Alert variant="info" title="No available slots">
                        No available slots for this date. Try another date.
                      </Alert>
                    )}
                    <p className="slots-summary">
                      {availableCount} of {slotsData.summary.total}{' '}
                      {slotsData.summary.total === 1 ? 'slot' : 'slots'} available. Available slots can be selected;
                      booked and held slots cannot be selected.
                    </p>
                    <div className="slot-grid" role="group" aria-label="Time slots">
                      {slots.map((slot) => {
                        const isAvailable = slot.status === 'AVAILABLE';
                        const isSelected =
                          activeHold !== null &&
                          activeHold.startTime === slot.startTime &&
                          activeHold.endTime === slot.endTime;
                        const isReserving = holdLoadingSlot === slot.startTime;
                        const isDisabled =
                          !isAvailable ||
                          holdBusy ||
                          bookingSubmitting ||
                          releasing ||
                          (activeHold !== null && !isSelected);
                        const timeRange = formatLocalTimeRange(slot.startTime, slot.endTime);
                        return (
                          <button
                            key={slot.startTime}
                            type="button"
                            className={`slot-button slot-${slot.status.toLowerCase()}${isSelected ? ' is-selected' : ''}`}
                            disabled={isDisabled}
                            aria-pressed={isAvailable ? isSelected : undefined}
                            aria-busy={isReserving || undefined}
                            onClick={() => {
                              if (isAvailable) void handleSelectSlot(slot);
                            }}
                          >
                            <span className="slot-time">{timeRange}</span>
                            <span className="slot-status">
                              {isReserving
                                ? 'Reserving...'
                                : isSelected
                                  ? '✓ Selected'
                                  : activeHold && isAvailable
                                    ? 'Available'
                                    : SLOT_STATUS_LABEL[slot.status]}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </>
            )}

            {activeHold && bookingPatient && doctor && (
              <BookingPanel
                key={activeHold.id}
                hold={activeHold}
                doctor={doctor}
                date={selectedDate}
                patient={bookingPatient}
                submitting={bookingSubmitting}
                error={bookingError}
                checkFailed={holdCheckFailed}
                releasing={releasing}
                fieldErrors={bookingFieldErrors}
                onSubmit={(payload) => void handleConfirmBooking(payload)}
                onRelease={() => void handleReleaseHold()}
                onCheckStatus={() => void handleCheckHoldStatus()}
                onExpire={handleHoldExpired}
                onClearFieldError={handleClearBookingFieldError}
              />
            )}
          </section>
        </div>
      )}
    </div>
  );
}
