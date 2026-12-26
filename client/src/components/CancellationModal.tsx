import { useEffect, useRef, useState } from 'react';
import Alert from './Alert';
import Button from './Button';
import Modal from './Modal';
import type {
  CancelAppointmentPayload,
  CancellationReason,
  PatientAppointment,
} from '../types/appointment';
import {
  CANCELLATION_REASON_LABEL,
  CANCELLATION_REASON_OPTIONS,
  cancellationPolicyText,
} from '../utils/appointmentLabels';
import { formatLocalDate, formatLocalTimeRange } from '../utils/date';

interface CancellationModalProps {
  appointment: PatientAppointment;
  cutoffMinutes: number;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (payload: CancelAppointmentPayload) => void;
}

/** Confirmation modal with policy copy, reason selector and optional note. */
export default function CancellationModal({
  appointment,
  cutoffMinutes,
  submitting,
  error,
  onClose,
  onConfirm,
}: CancellationModalProps) {
  const [reason, setReason] = useState<CancellationReason | ''>('');
  const [note, setNote] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const reasonRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    reasonRef.current?.focus();
  }, []);

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    if (!reason) {
      setValidationError('Select a reason for cancellation.');
      return;
    }
    if (reason === 'OTHER' && note.trim().length > 300) {
      setValidationError('Explanation must contain at most 300 characters.');
      return;
    }
    setValidationError(null);
    const payload: CancelAppointmentPayload = { reason };
    if (reason === 'OTHER' && note.trim()) payload.note = note.trim();
    onConfirm(payload);
  }

  const doctorName = appointment.doctor?.name ?? 'Doctor';
  const displayError = validationError ?? error;

  return (
    <Modal title="Cancel appointment" onClose={onClose} canClose={!submitting}>
      <form className="mc-form" onSubmit={handleSubmit} noValidate>
        <div className="cancel-appointment-summary">
          <div>
            <p className="cancel-summary-label">Doctor</p>
            <p className="cancel-summary-value">{doctorName}</p>
            {appointment.doctor?.specialty && (
              <p className="cancel-summary-muted">{appointment.doctor.specialty}</p>
            )}
          </div>
          <div>
            <p className="cancel-summary-label">Appointment</p>
            <p className="cancel-summary-value">
              {formatLocalDate(appointment.startTime)}
            </p>
            <p className="cancel-summary-muted">
              {formatLocalTimeRange(appointment.startTime, appointment.endTime)}
            </p>
          </div>
        </div>

        <div className="cancel-policy-note">
          <span aria-hidden="true">i</span>
          <p>{cancellationPolicyText(cutoffMinutes)}</p>
        </div>

        {displayError && (
          <Alert variant="error" title="Could not cancel appointment">
            {displayError}
          </Alert>
        )}

        <div className="field">
          <label className="field-label" htmlFor="cancel-reason">
            Reason for cancellation <span className="required-mark">*</span>
          </label>
          <select
            id="cancel-reason"
            ref={reasonRef}
            className="field-input"
            value={reason}
            onChange={(event) => {
              setReason(event.target.value as CancellationReason | '');
              if (validationError) setValidationError(null);
            }}
            disabled={submitting}
            aria-invalid={validationError && !reason ? true : undefined}
            aria-describedby={validationError && !reason ? 'cancel-reason-error' : undefined}
          >
            <option value="">Select a reason</option>
            {CANCELLATION_REASON_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {validationError && !reason && (
            <p id="cancel-reason-error" className="field-error">
              <span className="field-error-icon" aria-hidden="true">
                !
              </span>
              <span>{validationError}</span>
            </p>
          )}
        </div>

        {reason === 'OTHER' && (
          <div className="field">
            <label className="field-label" htmlFor="cancel-note">
              Explanation (optional)
            </label>
            <textarea
              id="cancel-note"
              className="field-input cancel-note-input"
              rows={3}
              maxLength={300}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              disabled={submitting}
              placeholder="Add a short explanation for your care team"
              aria-describedby="cancel-note-hint"
            />
            <p id="cancel-note-hint" className="field-hint">
              Up to 300 characters. {note.trim().length}/300 used.
            </p>
          </div>
        )}

        <div className="mc-modal-actions">
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Keep appointment
          </Button>
          <Button type="submit" className="btn-danger" loading={submitting} loadingLabel="Cancelling...">
            Confirm cancellation
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Details modal for one appointment. */
export function AppointmentDetailsModal({
  appointment,
  onClose,
}: {
  appointment: PatientAppointment;
  onClose: () => void;
}) {
  const doctor = appointment.doctor;
  return (
    <Modal title="Appointment details" onClose={onClose} size="lg">
      <dl className="appointment-detail-grid">
        <div>
          <dt>Doctor</dt>
          <dd>{doctor?.name ?? 'Doctor'}</dd>
        </div>
        <div>
          <dt>Specialty</dt>
          <dd>{doctor?.specialty || '—'}</dd>
        </div>
        <div>
          <dt>Date</dt>
          <dd>{formatLocalDate(appointment.startTime)}</dd>
        </div>
        <div>
          <dt>Time</dt>
          <dd>{formatLocalTimeRange(appointment.startTime, appointment.endTime)}</dd>
        </div>
        <div>
          <dt>Appointment type</dt>
          <dd>{appointment.type === 'VIDEO' ? 'Video consultation' : 'In person'}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>{appointment.status.replace(/_/g, ' ')}</dd>
        </div>
        {doctor?.clinicLocation && (
          <div>
            <dt>Clinic location</dt>
            <dd>{doctor.clinicLocation}</dd>
          </div>
        )}
        {doctor && (
          <div>
            <dt>Consultation fee</dt>
            <dd>{doctor.fees.toLocaleString()}</dd>
          </div>
        )}
        <div className="appointment-detail-wide">
          <dt>Booking reference</dt>
          <dd className="booking-reference">{appointment.reference}</dd>
        </div>
        {appointment.status === 'CANCELLED' && (
          <>
            <div>
              <dt>Cancelled on</dt>
              <dd>{appointment.cancelledAt ? formatLocalDate(appointment.cancelledAt) : '—'}</dd>
            </div>
            <div>
              <dt>Cancellation reason</dt>
              <dd>
                {appointment.cancellationReason
                  ? CANCELLATION_REASON_LABEL[appointment.cancellationReason]
                  : 'Not provided'}
              </dd>
            </div>
            {appointment.cancellationNote && (
              <div className="appointment-detail-wide">
                <dt>Explanation</dt>
                <dd>{appointment.cancellationNote}</dd>
              </div>
            )}
          </>
        )}
      </dl>
      <div className="mc-modal-actions">
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      </div>
    </Modal>
  );
}
