import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Alert from './Alert';
import DoctorAvatar from './DoctorAvatar';
import ValidationMessage from './ValidationMessage';
import type { AppointmentType, BookingPatientDetails, SlotHold } from '../types/booking';
import type { DoctorDetail } from '../types/doctor';
import { formatDisplayDate, formatLocalTimeRange, localTimeZoneLabel } from '../utils/date';
import {
  BOOKING_FIELD_IDS,
  BOOKING_FIELD_TO_SERVER_FIELD,
  BOOKING_VALIDATION_ORDER,
  SERVER_FIELD_TO_BOOKING_FIELD,
  validateAppointmentDate,
  validateAppointmentType,
  validateBookingPatientContact,
  validateBookingPatientEmail,
  validateBookingPatientName,
  type BookingFieldKey,
} from '../utils/bookingValidation';

export interface BookingPatient {
  name: string;
  email: string;
  contact?: string;
}

export interface BookingFormPayload {
  type: AppointmentType;
  appointmentDate: string;
  patient: BookingPatientDetails;
}

interface BookingPanelProps {
  hold: SlotHold;
  doctor: DoctorDetail;
  date: string;
  patient: BookingPatient;
  submitting: boolean;
  error: string | null;
  checkFailed: boolean;
  releasing: boolean;
  fieldErrors?: Record<string, string>;
  onSubmit: (payload: BookingFormPayload) => void;
  onRelease: () => void;
  onCheckStatus: () => void;
  onExpire: () => void;
  onClearFieldError?: (serverField: string) => void;
}

interface BookingValues {
  type: AppointmentType | '';
  name: string;
  email: string;
  contact: string;
}

type BookingErrors = Partial<Record<BookingFieldKey, string | null>>;

const TYPE_LABELS: Record<AppointmentType, string> = {
  IN_PERSON: 'In person',
  VIDEO: 'Video consultation',
};

/** Format remaining milliseconds as MM:SS. */
export function formatRemaining(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function CalendarIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M8 3v4M16 3v4M3 10h18" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

function UserIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" />
    </svg>
  );
}

function MailIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="3" y="5" width="18" height="14" rx="3" />
      <path d="m4 7 8 6 8-6" />
    </svg>
  );
}

function PhoneIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M6.5 3h3l1.5 4-2 1.5a13 13 0 0 0 6.5 6.5L17 13l4 1.5v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 3.5 5.2 2 2 0 0 1 5.5 3Z" />
    </svg>
  );
}

function ClinicIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M4 21V8l8-5 8 5v13" />
      <path d="M9 21v-6h6v6M12 8v4M10 10h4" />
    </svg>
  );
}

function VideoIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="3" y="6" width="12" height="12" rx="3" />
      <path d="m15 10 5-3v10l-5-3" />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M12 3 5 6v6c0 4.2 2.9 7.6 7 9 4.1-1.4 7-4.8 7-9V6l-7-3Z" />
      <path d="m9.5 12 1.8 1.8 3.4-3.6" />
    </svg>
  );
}

const TYPE_OPTIONS: Array<{
  value: AppointmentType;
  title: string;
  description: string;
  icon: ReactNode;
}> = [
  {
    value: 'IN_PERSON',
    title: 'In person',
    description: 'Visit the doctor at the clinic.',
    icon: <ClinicIcon />,
  },
  {
    value: 'VIDEO',
    title: 'Video consultation',
    description: 'Meet the doctor online from home.',
    icon: <VideoIcon />,
  },
];

function serverErrorForField(
  key: BookingFieldKey,
  serverFieldErrors: Record<string, string>,
): string | null {
  return (
    serverFieldErrors[BOOKING_FIELD_TO_SERVER_FIELD[key]] ??
    serverFieldErrors[key] ??
    null
  );
}

/** Map any server field errors we can show on a specific field to our field keys. */
export function firstServerFieldError(
  serverFieldErrors: Record<string, string>,
): { field: BookingFieldKey; message: string } | null {
  for (const [serverField, message] of Object.entries(serverFieldErrors)) {
    const mapped = SERVER_FIELD_TO_BOOKING_FIELD[serverField];
    if (mapped) return { field: mapped, message };
  }
  return null;
}

/**
 * Booking form shown after a slot hold is created.
 *
 * The countdown is always calculated from the server-provided `lockedUntil`
 * timestamp, so it stays correct after re-renders, background-tab inactivity
 * and page refresh. Validation is repeated on the server.
 */
export default function BookingPanel({
  hold,
  doctor,
  date,
  patient,
  submitting,
  error,
  checkFailed,
  releasing,
  fieldErrors,
  onSubmit,
  onRelease,
  onCheckStatus,
  onExpire,
  onClearFieldError,
}: BookingPanelProps) {
  const lockedUntilMs = useMemo(() => Date.parse(hold.lockedUntil), [hold.lockedUntil]);
  const createdAtMs = useMemo(() => Date.parse(hold.createdAt), [hold.createdAt]);
  const totalHoldMs = useMemo(() => {
    const total = lockedUntilMs - createdAtMs;
    return Number.isFinite(total) && total > 0 ? total : 5 * 60_000;
  }, [lockedUntilMs, createdAtMs]);
  const [remainingMs, setRemainingMs] = useState(() => Math.max(0, lockedUntilMs - Date.now()));
  const [values, setValues] = useState<BookingValues>({
    type: '',
    name: patient.name,
    email: patient.email,
    contact: patient.contact ?? '',
  });
  const [touched, setTouched] = useState<Record<BookingFieldKey, boolean>>({
    type: false,
    appointmentDate: false,
    name: false,
    email: false,
    contact: false,
  });
  const [errors, setErrors] = useState<BookingErrors>({});
  const [attempted, setAttempted] = useState(false);
  const expiredNotified = useRef(false);

  const serverFieldErrors = fieldErrors ?? {};

  useEffect(() => {
    expiredNotified.current = false;
    const update = () => {
      const next = Math.max(0, lockedUntilMs - Date.now());
      setRemainingMs(next);
      if (next <= 0 && !expiredNotified.current) {
        expiredNotified.current = true;
        onExpire();
      }
    };
    update();
    const interval = window.setInterval(update, 1000);
    // Recalculate immediately when the tab becomes active again.
    document.addEventListener('visibilitychange', update);
    window.addEventListener('focus', update);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('focus', update);
    };
  }, [lockedUntilMs, onExpire]);

  function focusField(key: BookingFieldKey) {
    window.setTimeout(() => {
      const element = document.getElementById(BOOKING_FIELD_IDS[key]);
      if (element instanceof HTMLElement) element.focus();
    }, 0);
  }

  const serverErrorSignature = Object.keys(serverFieldErrors)
    .sort()
    .map((key) => `${key}:${serverFieldErrors[key]}`)
    .join('|');

  useEffect(() => {
    if (!serverErrorSignature) return;
    const first = firstServerFieldError(serverFieldErrors);
    if (!first) return;
    setAttempted(true);
    setTouched((previous) => ({ ...previous, [first.field]: true }));
    focusField(first.field);
    // The signature captures the server errors; the object itself is new on each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverErrorSignature]);

  function validateFieldWithValues(key: BookingFieldKey, nextValues: BookingValues): string | null {
    switch (key) {
      case 'type':
        return validateAppointmentType(nextValues.type);
      case 'appointmentDate':
        return validateAppointmentDate(date, hold.startTime);
      case 'name':
        return validateBookingPatientName(nextValues.name);
      case 'email':
        return validateBookingPatientEmail(nextValues.email);
      case 'contact':
        return validateBookingPatientContact(nextValues.contact);
    }
  }

  function validateAll(nextValues: BookingValues): BookingErrors {
    const nextErrors: BookingErrors = {};
    for (const key of BOOKING_VALIDATION_ORDER) {
      const message = validateFieldWithValues(key, nextValues);
      if (message) nextErrors[key] = message;
    }
    return nextErrors;
  }

  function displayedError(key: BookingFieldKey): string | null {
    return errors[key] ?? serverErrorForField(key, serverFieldErrors);
  }

  function updateField(key: BookingFieldKey, value: string) {
    const nextValues: BookingValues = { ...values, [key]: value };
    setValues(nextValues);
    onClearFieldError?.(BOOKING_FIELD_TO_SERVER_FIELD[key]);
    if (touched[key] || attempted) {
      const message = validateFieldWithValues(key, nextValues);
      setErrors((previous) => {
        const copy = { ...previous };
        if (message) copy[key] = message;
        else delete copy[key];
        return copy;
      });
    }
  }

  function handleBlur(key: BookingFieldKey) {
    setTouched((previous) => ({ ...previous, [key]: true }));
    const message = validateFieldWithValues(key, values);
    setErrors((previous) => {
      const copy = { ...previous };
      if (message) copy[key] = message;
      else delete copy[key];
      return copy;
    });
  }

  const expired = remainingMs <= 0;
  const expiringSoon = !expired && remainingMs < 60_000;
  const timeZone = localTimeZoneLabel();
  const timeRange = formatLocalTimeRange(hold.startTime, hold.endTime);
  const ringCircumference = 2 * Math.PI * 30;
  const remainingFraction = expired ? 0 : Math.max(0, Math.min(1, remainingMs / totalHoldMs));
  const ringOffset = ringCircumference * (1 - remainingFraction);

  const editable = !submitting && !expired;
  const rawInvalid = BOOKING_VALIDATION_ORDER.some(
    (key) => validateFieldWithValues(key, values) !== null,
  );
  // Stay clickable until the first submission attempt, so clicking Confirm on an
  // untouched invalid form shows the inline validation messages and focuses
  // the first invalid field. After that, invalid forms stay blocked until fixed.
  const validationLocked =
    (attempted || Object.keys(serverFieldErrors).length > 0) && rawInvalid;
  const submitDisabled =
    submitting || expired || checkFailed || releasing || validationLocked;

  const visibleErrors = BOOKING_VALIDATION_ORDER.map((key) => ({
    key,
    message: displayedError(key),
  })).filter((entry): entry is { key: BookingFieldKey; message: string } => Boolean(entry.message));

  const selectedType = values.type ? TYPE_LABELS[values.type] : null;
  const statusLabel = expired
    ? 'Expired'
    : checkFailed
      ? 'Hold status needs checking'
      : submitting
        ? 'Confirming appointment'
        : releasing
          ? 'Releasing slot'
          : expiringSoon
            ? 'Expiring soon'
            : 'Slot reserved';

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || expired || checkFailed || releasing) return;

    const nextErrors = validateAll(values);
    setAttempted(true);
    setTouched({ type: true, appointmentDate: true, name: true, email: true, contact: true });
    setErrors(nextErrors);

    const invalidKeys = BOOKING_VALIDATION_ORDER.filter((key) => nextErrors[key]);
    if (invalidKeys.length > 0) {
      focusField(invalidKeys[0]!);
      return;
    }

    onSubmit({
      type: values.type as AppointmentType,
      appointmentDate: date.trim(),
      patient: {
        name: values.name.trim(),
        email: values.email.trim(),
        contact: values.contact.trim(),
      },
    });
  }

  const typeError = displayedError('type');
  const dateError = displayedError('appointmentDate');
  const nameError = displayedError('name');
  const emailError = displayedError('email');
  const contactError = displayedError('contact');

  function describedBy(hintId: string, errorId: string, message: string | null): string {
    return message ? `${hintId} ${errorId}` : hintId;
  }

  return (
    <section className="booking-panel booking-panel-premium" aria-labelledby="booking-title">
      <div className="booking-head">
        <div>
          <p className="dashboard-eyebrow">Secure booking</p>
          <h2 id="booking-title">Complete your booking</h2>
          <p className="booking-subtitle">
            Check your details and confirm. Every booking is validated again on the server.
          </p>
        </div>
        <span className={`booking-status-chip booking-status-${expired ? 'expired' : expiringSoon ? 'warning' : 'active'}`}>
          <span className="booking-status-dot" aria-hidden="true" />
          {statusLabel}
        </span>
      </div>

      {expired && (
        <Alert variant="error" title="Your reservation has expired">
          Your reservation has expired. Please select another slot.
        </Alert>
      )}

      <div className="booking-layout">
        <div className="booking-form-column">
          {error && (
            <Alert variant="error" title="Booking could not be completed">
              <p>{error}</p>
              {checkFailed && (
                <button type="button" className="btn btn-secondary btn-sm alert-action" onClick={onCheckStatus}>
                  Check hold status
                </button>
              )}
            </Alert>
          )}

          {visibleErrors.length > 1 && (
            <div className="booking-error-summary" role="alert">
              <p className="booking-error-summary-title">
                <span className="field-error-icon" aria-hidden="true">!</span>
                Please check the highlighted fields.
              </p>
              <ul>
                {visibleErrors.map((entry) => (
                  <li key={entry.key}>{entry.message}</li>
                ))}
              </ul>
            </div>
          )}

          <form className="booking-form" onSubmit={handleSubmit} noValidate>
            <section className="booking-section" aria-labelledby="booking-type-heading">
              <div className="booking-section-head">
                <h3 id="booking-type-heading">Appointment type</h3>
                <p>Choose how you would like to meet the doctor.</p>
              </div>
              <fieldset
                className={`booking-type-group${typeError ? ' field-invalid' : ''}`}
                aria-describedby={describedBy('booking-type-hint', 'booking-type-error', typeError)}
              >
                <legend className="field-label booking-legend">
                  Appointment type <span className="field-required" aria-hidden="true">*</span>
                  <span className="sr-only">(required)</span>
                </legend>
                <div className="booking-type-options">
                  {TYPE_OPTIONS.map((option) => (
                    <label
                      key={option.value}
                      className={`booking-type-card${values.type === option.value ? ' is-selected' : ''}${typeError ? ' has-error' : ''}`}
                    >
                      <input
                        type="radio"
                        id={`booking-type-${option.value}`}
                        name="appointmentType"
                        value={option.value}
                        className="booking-type-radio"
                        checked={values.type === option.value}
                        onChange={(event) => updateField('type', event.target.value)}
                        onBlur={() => handleBlur('type')}
                        disabled={!editable}
                        aria-invalid={typeError ? true : undefined}
                        aria-describedby={describedBy('booking-type-hint', 'booking-type-error', typeError)}
                        required
                      />
                      <span className="booking-type-icon" aria-hidden="true">{option.icon}</span>
                      <span className="booking-type-text">
                        <strong>{option.title}</strong>
                        <span>{option.description}</span>
                      </span>
                      <span className="booking-type-check" aria-hidden="true">✓</span>
                    </label>
                  ))}
                </div>
                <p id="booking-type-hint" className="field-hint">
                  Only supported appointment types are shown. You can change this choice until you confirm.
                </p>
                <ValidationMessage id="booking-type-error" message={typeError} />
              </fieldset>
            </section>

            <section className="booking-section" aria-labelledby="booking-schedule-heading">
              <div className="booking-section-head">
                <h3 id="booking-schedule-heading">Appointment date and time</h3>
                <p>These details come from your held slot and cannot be changed here.</p>
              </div>
              <div className="booking-datetime-grid">
                <div className={`booking-field${dateError ? ' has-error' : ''}`}>
                  <label htmlFor="booking-date" className="field-label">
                    Appointment date <span className="field-required" aria-hidden="true">*</span>
                    <span className="sr-only">(required)</span>
                  </label>
                  <div className="booking-input-wrap">
                    <span className="booking-input-icon" aria-hidden="true"><CalendarIcon /></span>
                    <input
                      id="booking-date"
                      name="appointmentDate"
                      type="text"
                      className="field-input booking-input"
                      value={date ? formatDisplayDate(date) : ''}
                      readOnly
                      aria-readonly="true"
                      aria-invalid={dateError ? true : undefined}
                      aria-describedby={describedBy('booking-date-hint', 'booking-date-error', dateError)}
                    />
                  </div>
                  <p id="booking-date-hint" className="field-hint">
                    Set by your held slot. Release the slot to change the date.
                  </p>
                  <ValidationMessage id="booking-date-error" message={dateError} />
                </div>
                <div className="booking-field">
                  <label htmlFor="booking-time" className="field-label">
                    Appointment time <span className="field-required" aria-hidden="true">*</span>
                    <span className="sr-only">(required)</span>
                  </label>
                  <div className="booking-input-wrap">
                    <span className="booking-input-icon" aria-hidden="true"><ClockIcon /></span>
                    <input
                      id="booking-time"
                      name="appointmentTime"
                      type="text"
                      className="field-input booking-input"
                      value={`${timeRange} (${timeZone})`}
                      readOnly
                      aria-readonly="true"
                      aria-describedby="booking-time-hint"
                    />
                  </div>
                  <p id="booking-time-hint" className="field-hint">
                    Shown in your local timezone.
                  </p>
                </div>
              </div>
            </section>

            <section className="booking-section" aria-labelledby="booking-patient-heading">
              <div className="booking-section-head">
                <h3 id="booking-patient-heading">Patient information</h3>
                <p>We filled this from your account. Correct anything that is out of date for this visit.</p>
              </div>

              <div className={`booking-field${nameError ? ' has-error' : ''}${touched.name && !nameError && values.name.trim() ? ' is-valid' : ''}`}>
                <label htmlFor="booking-patient-name" className="field-label">
                  Full name <span className="field-required" aria-hidden="true">*</span>
                  <span className="sr-only">(required)</span>
                </label>
                <div className="booking-input-wrap">
                  <span className="booking-input-icon" aria-hidden="true"><UserIcon /></span>
                  <input
                    id="booking-patient-name"
                    name="patientName"
                    type="text"
                    className="field-input booking-input"
                    value={values.name}
                    onChange={(event) => updateField('name', event.target.value)}
                    onBlur={() => handleBlur('name')}
                    disabled={!editable}
                    autoComplete="name"
                    maxLength={120}
                    placeholder="Your full name"
                    aria-invalid={nameError ? true : undefined}
                    aria-describedby={describedBy('booking-patient-name-hint', 'booking-patient-name-error', nameError)}
                    required
                  />
                  {touched.name && !nameError && values.name.trim() && (
                    <span className="booking-valid-mark" aria-hidden="true">✓</span>
                  )}
                </div>
                <p id="booking-patient-name-hint" className="field-hint">
                  Use the name the clinic should use for your visit.
                </p>
                <ValidationMessage id="booking-patient-name-error" message={nameError} />
              </div>

              <div className="booking-patient-grid">
                <div className={`booking-field${emailError ? ' has-error' : ''}${touched.email && !emailError && values.email.trim() ? ' is-valid' : ''}`}>
                  <label htmlFor="booking-patient-email" className="field-label">
                    Email address <span className="field-required" aria-hidden="true">*</span>
                    <span className="sr-only">(required)</span>
                  </label>
                  <div className="booking-input-wrap">
                    <span className="booking-input-icon" aria-hidden="true"><MailIcon /></span>
                    <input
                      id="booking-patient-email"
                      name="patientEmail"
                      type="email"
                      className="field-input booking-input"
                      value={values.email}
                      onChange={(event) => updateField('email', event.target.value)}
                      onBlur={() => handleBlur('email')}
                      disabled={!editable}
                      autoComplete="email"
                      inputMode="email"
                      maxLength={254}
                      placeholder="name@example.com"
                      aria-invalid={emailError ? true : undefined}
                      aria-describedby={describedBy('booking-patient-email-hint', 'booking-patient-email-error', emailError)}
                      required
                    />
                    {touched.email && !emailError && values.email.trim() && (
                      <span className="booking-valid-mark" aria-hidden="true">✓</span>
                    )}
                  </div>
                  <p id="booking-patient-email-hint" className="field-hint">
                    Used for the booking confirmation reference.
                  </p>
                  <ValidationMessage id="booking-patient-email-error" message={emailError} />
                </div>

                <div className={`booking-field${contactError ? ' has-error' : ''}${touched.contact && !contactError && values.contact.trim() ? ' is-valid' : ''}`}>
                  <label htmlFor="booking-patient-contact" className="field-label">
                    Contact number <span className="field-required" aria-hidden="true">*</span>
                    <span className="sr-only">(required)</span>
                  </label>
                  <div className="booking-input-wrap">
                    <span className="booking-input-icon" aria-hidden="true"><PhoneIcon /></span>
                    <input
                      id="booking-patient-contact"
                      name="patientContact"
                      type="tel"
                      className="field-input booking-input"
                      value={values.contact}
                      onChange={(event) => updateField('contact', event.target.value)}
                      onBlur={() => handleBlur('contact')}
                      disabled={!editable}
                      autoComplete="tel"
                      inputMode="tel"
                      maxLength={30}
                      placeholder="+91 98765 43210"
                      aria-invalid={contactError ? true : undefined}
                      aria-describedby={describedBy('booking-patient-contact-hint', 'booking-patient-contact-error', contactError)}
                      required
                    />
                    {touched.contact && !contactError && values.contact.trim() && (
                      <span className="booking-valid-mark" aria-hidden="true">✓</span>
                    )}
                  </div>
                  <p id="booking-patient-contact-hint" className="field-hint">
                    Include the country code. Use 7 to 15 digits.
                  </p>
                  <ValidationMessage id="booking-patient-contact-error" message={contactError} />
                </div>
              </div>
            </section>

            <div className="booking-actions">
              <button
                type="submit"
                className="btn btn-primary booking-submit"
                disabled={submitDisabled}
                aria-busy={submitting || undefined}
              >
                {submitting ? (
                  <>
                    <span className="booking-spinner" aria-hidden="true" />
                    Booking appointment...
                  </>
                ) : (
                  'Confirm booking'
                )}
              </button>
              <button
                type="button"
                className="btn btn-secondary booking-release"
                onClick={onRelease}
                disabled={submitting || releasing}
              >
                {releasing ? 'Releasing slot...' : 'Release slot'}
              </button>
            </div>
            <p className="booking-safe-note">
              <ShieldIcon /> Your slot stays reserved only while the timer is running. The server checks expiry again when you confirm.
            </p>
          </form>
        </div>

        <aside className="booking-summary" aria-label="Appointment summary">
          <div className="booking-summary-head">
            <p className="dashboard-eyebrow">Selected slot</p>
            <h3>Appointment summary</h3>
          </div>

          <div className={`hold-countdown-card${expired ? ' is-expired' : ''}${expiringSoon ? ' is-warning' : ''}`}>
            <div className="hold-countdown-ring" aria-hidden="true">
              <svg viewBox="0 0 72 72" width="72" height="72">
                <circle className="hold-ring-track" cx="36" cy="36" r="30" />
                <circle
                  className="hold-ring-progress"
                  cx="36"
                  cy="36"
                  r="30"
                  strokeDasharray={`${ringCircumference} ${ringCircumference}`}
                  strokeDashoffset={ringOffset}
                />
              </svg>
              <span className="hold-ring-value">{formatRemaining(remainingMs)}</span>
            </div>
            <div className="hold-countdown-copy">
              <p
                className="hold-countdown"
                role="timer"
                aria-label={`Time remaining to complete booking: ${formatRemaining(remainingMs)}`}
              >
                <span className="hold-countdown-label">Time remaining:</span>{' '}
                <strong className="hold-countdown-value">{formatRemaining(remainingMs)}</strong>
              </p>
              <p className="hold-countdown-note">
                {expired
                  ? 'Your reservation has expired. Please select another slot.'
                  : expiringSoon
                    ? 'Less than one minute remains. Complete your booking soon.'
                    : 'This slot is reserved for you for five minutes. The timer does not pause or reset.'}
              </p>
            </div>
          </div>

          <div className="booking-doctor-mini">
            <DoctorAvatar name={doctor.name} imageUrl={doctor.profileImageUrl} size="md" />
            <div>
              <strong>{doctor.name}</strong>
              <span>{doctor.specialty}</span>
              {doctor.clinicLocation && <span className="booking-clinic">{doctor.clinicLocation}</span>}
            </div>
          </div>

          <dl className="booking-summary-list">
            <div>
              <dt>Doctor</dt>
              <dd>{doctor.name}</dd>
            </div>
            <div>
              <dt>Specialty</dt>
              <dd>{doctor.specialty}</dd>
            </div>
            <div>
              <dt>Date</dt>
              <dd>{date ? formatDisplayDate(date) : 'Not available'}</dd>
            </div>
            <div>
              <dt>Time</dt>
              <dd>
                {timeRange} <span className="booking-summary-muted">({timeZone})</span>
              </dd>
            </div>
            <div>
              <dt>Appointment type</dt>
              <dd>{selectedType ?? 'Not selected'}</dd>
            </div>
            <div>
              <dt>Consultation fee</dt>
              <dd>{doctor.fees.toLocaleString()}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>
                <span className={`booking-status-chip booking-status-${expired ? 'expired' : expiringSoon ? 'warning' : 'active'}`}>
                  <span className="booking-status-dot" aria-hidden="true" />
                  {statusLabel}
                </span>
              </dd>
            </div>
          </dl>

          <p className="booking-summary-note">
            Booking success is shown only after the server confirms your appointment. The hold stays active until it is used, released or expired.
          </p>
        </aside>
      </div>
    </section>
  );
}
