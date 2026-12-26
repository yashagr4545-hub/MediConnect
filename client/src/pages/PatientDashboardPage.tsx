import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import Alert from '../components/Alert';
import Button from '../components/Button';
import CancellationModal, { AppointmentDetailsModal } from '../components/CancellationModal';
import DashboardLayout from '../components/DashboardLayout';
import DoctorAvatar from '../components/DoctorAvatar';
import LoadingIndicator from '../components/LoadingIndicator';
import Pagination from '../components/Pagination';
import StatusBadge from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { useRealtimeRefresh } from '../hooks/useRealtimeRefresh';
import {
  cancelAppointment,
  getMyAppointments,
  type PatientAppointmentsParams,
} from '../services/appointmentService';
import { isRequestCanceled, parseApiError } from '../services/apiClient';
import { declineWaitlistOffer, getMyWaitlist } from '../services/waitlistService';
import { ROUTES, doctorPath } from '../routes/paths';
import type {
  CancelAppointmentPayload,
  PatientAppointment,
  PatientAppointmentFilter,
  PatientAppointmentsResult,
  WaitlistEntry,
} from '../types/appointment';
import {
  APPOINTMENT_TYPE_LABEL,
  CANCELLATION_REASON_LABEL,
} from '../utils/appointmentLabels';
import { formatDisplayDate, formatLocalDate, formatLocalDateTime, formatLocalTimeRange } from '../utils/date';

const TABS: Array<{ id: PatientAppointmentFilter; label: string }> = [
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'past', label: 'Past' },
  { id: 'cancelled', label: 'Cancelled' },
  { id: 'all', label: 'All' },
];

const REALTIME_EVENTS = ['appointment:updated', 'waitlist:offer'] as const;

function tabCount(data: PatientAppointmentsResult | null, tab: PatientAppointmentFilter): number {
  if (!data) return 0;
  if (tab === 'upcoming') return data.summary.upcoming;
  if (tab === 'past') return data.summary.past;
  if (tab === 'cancelled') return data.summary.cancelled;
  return data.summary.total;
}

/** Patient dashboard: appointment history, cancellation flow and waitlist offers. */
export default function PatientDashboardPage() {
  const { user } = useAuth();
  const [activeFilter, setActiveFilter] = useState<PatientAppointmentFilter>('upcoming');
  const [typeFilter, setTypeFilter] = useState<'' | 'IN_PERSON' | 'VIDEO'>('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PatientAppointmentsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const [waitlistEntries, setWaitlistEntries] = useState<WaitlistEntry[]>([]);
  const [offerWindowMinutes, setOfferWindowMinutes] = useState<number | null>(null);
  const [waitlistLoading, setWaitlistLoading] = useState(true);
  const [waitlistError, setWaitlistError] = useState<string | null>(null);
  const [decliningId, setDecliningId] = useState<string | null>(null);
  const [waitlistMessage, setWaitlistMessage] = useState<string | null>(null);

  const [detailsTarget, setDetailsTarget] = useState<PatientAppointment | null>(null);
  const [cancelTarget, setCancelTarget] = useState<PatientAppointment | null>(null);
  const [cancelSubmitting, setCancelSubmitting] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelSuccess, setCancelSuccess] = useState<string | null>(null);

  const refresh = useCallback(() => setRefreshTick((tick) => tick + 1), []);
  useRealtimeRefresh(REALTIME_EVENTS, refresh);

  useEffect(() => {
    const timer = setTimeout(() => {
      const next = searchInput.trim();
      setDebouncedSearch(next);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const params: PatientAppointmentsParams = {
      filter: activeFilter,
      type: typeFilter,
      search: debouncedSearch,
      page,
      limit: 6,
    };
    getMyAppointments(params, controller.signal)
      .then((result) => {
        setData(result);
        setLoading(false);
      })
      .catch((requestError: unknown) => {
        if (isRequestCanceled(requestError)) return;
        setError(parseApiError(requestError, 'We could not load your appointments. Please try again.').message);
        setLoading(false);
      });
    return () => controller.abort();
  }, [activeFilter, typeFilter, debouncedSearch, page, refreshTick]);

  useEffect(() => {
    const controller = new AbortController();
    setWaitlistLoading(true);
    setWaitlistError(null);
    getMyWaitlist(controller.signal)
      .then((result) => {
        setWaitlistEntries(result.entries);
        setOfferWindowMinutes(result.offerWindowMinutes);
        setWaitlistLoading(false);
      })
      .catch((requestError: unknown) => {
        if (isRequestCanceled(requestError)) return;
        setWaitlistError(parseApiError(requestError, 'We could not load your waitlist.').message);
        setWaitlistLoading(false);
      });
    return () => controller.abort();
  }, [refreshTick]);

  const openOffers = useMemo(
    () => waitlistEntries.filter((entry) => entry.status === 'NOTIFIED' && entry.offerStartTime),
    [waitlistEntries],
  );
  const otherWaitlistEntries = useMemo(
    () => waitlistEntries.filter((entry) => entry.status !== 'NOTIFIED' && entry.status !== 'CANCELLED' && entry.status !== 'EXPIRED'),
    [waitlistEntries],
  );

  function selectTab(tab: PatientAppointmentFilter) {
    if (tab === activeFilter) return;
    setActiveFilter(tab);
    setPage(1);
    setCancelSuccess(null);
  }

  async function handleConfirmCancel(payload: CancelAppointmentPayload) {
    if (!cancelTarget || cancelSubmitting) return;
    setCancelSubmitting(true);
    setCancelError(null);
    try {
      const result = await cancelAppointment(cancelTarget.id, payload);
      // Apply the server result immediately, then refresh authoritative history.
      setData((previous) =>
        previous
          ? {
              ...previous,
              appointments: previous.appointments.map((item) =>
                item.id === result.appointment.id ? result.appointment : item,
              ),
            }
          : previous,
      );
      setCancelTarget(null);
      setCancelSuccess(
        result.waitlistOfferCreated
          ? 'Appointment cancelled. The released time was offered to the next patient on the waitlist.'
          : 'Appointment cancelled. The time slot is available again.',
      );
      refresh();
    } catch (requestError: unknown) {
      // Keep the appointment and modal open; show the real server reason.
      setCancelError(
        parseApiError(requestError, 'We could not cancel this appointment. Please try again.').message,
      );
    } finally {
      setCancelSubmitting(false);
    }
  }

  async function handleDeclineOffer(entry: WaitlistEntry) {
    if (decliningId) return;
    setDecliningId(entry.id);
    setWaitlistMessage(null);
    setWaitlistError(null);
    try {
      await declineWaitlistOffer(entry.id);
      setWaitlistMessage('Offer declined. The slot will be offered to the next patient.');
      refresh();
    } catch (requestError: unknown) {
      setWaitlistError(
        parseApiError(requestError, 'We could not decline this offer. Please try again.').message,
      );
      refresh();
    } finally {
      setDecliningId(null);
    }
  }

  const cutoffMinutes = data?.policy.cutoffMinutes ?? 60;
  const appointmentList = data?.appointments ?? [];
  const emptyHeading =
    debouncedSearch || typeFilter
      ? 'No appointments match your filters'
      : activeFilter === 'upcoming'
        ? 'No upcoming appointments'
        : activeFilter === 'past'
          ? 'No past appointments'
          : activeFilter === 'cancelled'
            ? 'No cancelled appointments'
            : 'No appointments yet';

  return (
    <DashboardLayout>
      <section className="dashboard-content appt-page" aria-labelledby="patient-dashboard-title">
        <div className="appt-page-head">
          <div>
            <p className="dashboard-eyebrow">Patient dashboard</p>
            <h1 id="patient-dashboard-title">Welcome, {user?.name}</h1>
            <p className="dashboard-lead">
              Manage your appointments, review your visit history and respond to waitlist offers.
            </p>
          </div>
          <div className="appt-head-actions">
            <Button variant="secondary" loading={loading} loadingLabel="Refreshing..." onClick={refresh}>
              Refresh
            </Button>
            <Link to={ROUTES.DOCTORS} className="btn btn-primary">
              Find a doctor
            </Link>
          </div>
        </div>

        <div className="appt-stats" aria-label="Appointment summary">
          <article className="appt-stat-card appt-stat-upcoming">
            <p className="appt-stat-label">Upcoming</p>
            <p className="appt-stat-value">{data?.summary.upcoming ?? 0}</p>
            <p className="appt-stat-hint">Confirmed visits ahead</p>
          </article>
          <article className="appt-stat-card appt-stat-past">
            <p className="appt-stat-label">Past</p>
            <p className="appt-stat-value">{data?.summary.past ?? 0}</p>
            <p className="appt-stat-hint">Completed or earlier visits</p>
          </article>
          <article className="appt-stat-card appt-stat-cancelled">
            <p className="appt-stat-label">Cancelled</p>
            <p className="appt-stat-value">{data?.summary.cancelled ?? 0}</p>
            <p className="appt-stat-hint">Cancelled visits</p>
          </article>
          <article className="appt-stat-card appt-stat-total">
            <p className="appt-stat-label">Total</p>
            <p className="appt-stat-value">{data?.summary.total ?? 0}</p>
            <p className="appt-stat-hint">All appointments</p>
          </article>
        </div>

        {cancelSuccess && (
          <Alert variant="success" title="Appointment cancelled">
            {cancelSuccess}
          </Alert>
        )}

        {openOffers.length > 0 && (
          <section className="waitlist-panel waitlist-offers-panel" aria-labelledby="waitlist-offers-title">
            <div className="section-heading-row">
              <div>
                <p className="dashboard-eyebrow">Waitlist</p>
                <h2 id="waitlist-offers-title">A slot is available for you</h2>
                <p className="dashboard-muted">
                  Book through the normal booking steps before the offer expires
                  {offerWindowMinutes ? ` (${offerWindowMinutes} minutes to respond)` : ''}.
                </p>
              </div>
            </div>
            <div className="waitlist-offer-list">
              {openOffers.map((entry) => (
                <article key={entry.id} className="waitlist-offer-card" aria-labelledby={`offer-${entry.id}`}>
                  <div className="waitlist-offer-info">
                    <div className="waitlist-offer-head">
                      <DoctorAvatar
                        name={entry.doctor?.name ?? 'Doctor'}
                        imageUrl={entry.doctor?.profileImageUrl}
                        size="md"
                      />
                      <div>
                        <h3 id={`offer-${entry.id}`}>{entry.doctor?.name ?? 'Doctor'}</h3>
                        <p className="dashboard-muted">
                          {entry.doctor?.specialty || 'Doctor'} · {formatDisplayDate(entry.date)}
                        </p>
                      </div>
                    </div>
                    <p className="waitlist-offer-time">
                      {entry.offerStartTime && entry.offerEndTime
                        ? formatLocalTimeRange(entry.offerStartTime, entry.offerEndTime)
                        : 'Time to be confirmed'}
                    </p>
                    <p className="waitlist-offer-expiry">
                      <span aria-hidden="true">⏱</span> Offer expires{' '}
                      {entry.offerExpiresAt ? formatLocalDateTime(entry.offerExpiresAt) : 'soon'}
                    </p>
                  </div>
                  <div className="waitlist-offer-actions">
                    <Link
                      to={doctorPath(entry.doctorId, entry.date)}
                      className="btn btn-primary"
                      aria-label={`Book offered slot with ${entry.doctor?.name ?? 'doctor'}`}
                    >
                      Book this slot
                    </Link>
                    <Button
                      variant="secondary"
                      loading={decliningId === entry.id}
                      loadingLabel="Declining..."
                      onClick={() => void handleDeclineOffer(entry)}
                    >
                      Decline offer
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {waitlistMessage && (
          <Alert variant="info" title="Waitlist updated">
            {waitlistMessage}
          </Alert>
        )}
        {waitlistError && (
          <Alert variant="error" title="Waitlist">
            {waitlistError}
          </Alert>
        )}

        <section className="appt-management-panel" aria-labelledby="appointments-title">
          <div className="section-heading-row">
            <div>
              <h2 id="appointments-title">Your appointments</h2>
              <p className="dashboard-muted">
                Cancellation policy: appointments can be cancelled until {cutoffMinutes} minutes before start.
              </p>
            </div>
          </div>

          <div className="appt-tabs" role="tablist" aria-label="Appointment history filters">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`appt-tab-${tab.id}`}
                aria-selected={activeFilter === tab.id}
                aria-controls="appointments-panel"
                className={`appt-tab${activeFilter === tab.id ? ' is-active' : ''}`}
                onClick={() => selectTab(tab.id)}
              >
                {tab.label}
                <span className="appt-tab-count">{tabCount(data, tab.id)}</span>
              </button>
            ))}
          </div>

          <div className="appt-filters">
            <div className="field appt-search-field">
              <label className="field-label" htmlFor="appt-search">
                Search appointments
              </label>
              <input
                id="appt-search"
                type="search"
                className="field-input"
                placeholder="Doctor, specialty or booking reference"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
              />
            </div>
            <div className="field appt-type-field">
              <label className="field-label" htmlFor="appt-type-filter">
                Appointment type
              </label>
              <select
                id="appt-type-filter"
                className="field-input"
                value={typeFilter}
                onChange={(event) => {
                  setTypeFilter(event.target.value as '' | 'IN_PERSON' | 'VIDEO');
                  setPage(1);
                }}
              >
                <option value="">All types</option>
                <option value="IN_PERSON">In person</option>
                <option value="VIDEO">Video consultation</option>
              </select>
            </div>
          </div>

          <div id="appointments-panel" role="tabpanel" aria-labelledby={`appt-tab-${activeFilter}`}>
            {error && (
              <Alert variant="error" title="Could not load appointments">
                <p>{error}</p>
                <Button variant="secondary" onClick={refresh}>
                  Try again
                </Button>
              </Alert>
            )}

            {loading && !data && (
              <div className="state-card" role="status">
                <LoadingIndicator label="Loading your appointments..." />
              </div>
            )}

            {loading && data && (
              <p className="appt-refreshing" role="status">
                <LoadingIndicator label="Refreshing appointments..." hideLabel />
                <span>Refreshing appointments...</span>
              </p>
            )}

            {data && !error && appointmentList.length === 0 && !loading && (
              <div className="appt-empty">
                <span className="appt-empty-icon" aria-hidden="true">
                  🗓
                </span>
                <h3>{emptyHeading}</h3>
                <p>
                  {debouncedSearch || typeFilter
                    ? 'Try a different search or filter.'
                    : 'When you book a visit, it will appear here with all the details.'}
                </p>
                {!debouncedSearch && !typeFilter && activeFilter !== 'all' && (
                  <Link to={ROUTES.DOCTORS} className="btn btn-primary">
                    Find a doctor
                  </Link>
                )}
              </div>
            )}

            {data && appointmentList.length > 0 && (
              <div className="appt-card-list">
                {appointmentList.map((appointment) => {
                  const doctor = appointment.doctor;
                  const statusClass = appointment.status.toLowerCase();
                  return (
                    <article
                      key={appointment.id}
                      className={`appt-card appt-card-${statusClass}`}
                      aria-labelledby={`appt-${appointment.id}-title`}
                    >
                      <div className="appt-card-head">
                        <div className="appt-card-doctor">
                          <DoctorAvatar
                            name={doctor?.name ?? 'Doctor'}
                            imageUrl={doctor?.profileImageUrl}
                            size="md"
                          />
                          <div>
                            <h3 id={`appt-${appointment.id}-title`}>{doctor?.name ?? 'Doctor'}</h3>
                            <p className="appt-card-specialty">
                              {doctor?.specialty || 'Doctor'}
                              {doctor?.clinicLocation ? ` · ${doctor.clinicLocation}` : ''}
                            </p>
                          </div>
                        </div>
                        <StatusBadge status={appointment.status} />
                      </div>

                      <div className="appt-card-body">
                        <div className="appt-datetime-block">
                          <span className="appt-datetime-icon" aria-hidden="true">
                            📅
                          </span>
                          <div>
                            <p className="appt-date">{formatLocalDate(appointment.startTime)}</p>
                            <p className="appt-time">
                              {formatLocalTimeRange(appointment.startTime, appointment.endTime)}
                            </p>
                          </div>
                        </div>
                        <div className="appt-meta-block">
                          <span className="appt-type-pill">
                            <span aria-hidden="true">{appointment.type === 'VIDEO' ? '🎥' : '🏥'}</span>{' '}
                            {APPOINTMENT_TYPE_LABEL[appointment.type]}
                          </span>
                          <p className="appt-reference">
                            Reference: <span className="booking-reference">{appointment.reference}</span>
                          </p>
                        </div>
                      </div>

                      {appointment.status === 'CANCELLED' && (
                        <p className="appt-cancel-note">
                          Cancelled
                          {appointment.cancellationReason
                            ? ` · ${CANCELLATION_REASON_LABEL[appointment.cancellationReason]}`
                            : ''}
                          {appointment.cancelledAt ? ` · ${formatLocalDate(appointment.cancelledAt)}` : ''}
                        </p>
                      )}

                      <div className="appt-card-actions">
                        <Button variant="secondary" onClick={() => setDetailsTarget(appointment)}>
                          View details
                        </Button>
                        {appointment.canCancel && (
                          <Button
                            variant="secondary"
                            className="appt-cancel-btn"
                            onClick={() => {
                              setCancelError(null);
                              setCancelSuccess(null);
                              setCancelTarget(appointment);
                            }}
                          >
                            Cancel appointment
                          </Button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {data && data.pagination.totalPages > 1 && (
              <Pagination
                pagination={data.pagination}
                onPageChange={(nextPage) => setPage(nextPage)}
                ariaLabel="Patient appointment pages"
              />
            )}
          </div>
        </section>

        <section className="waitlist-panel" aria-labelledby="waitlist-title">
          <div className="section-heading-row">
            <div>
              <h2 id="waitlist-title">Waitlist</h2>
              <p className="dashboard-muted">
                Join a waitlist from a doctor page. If a slot opens, you will receive a time-limited offer.
              </p>
            </div>
          </div>
          {waitlistLoading && waitlistEntries.length === 0 ? (
            <p className="dashboard-muted" role="status">
              Loading waitlist...
            </p>
          ) : otherWaitlistEntries.length === 0 && openOffers.length === 0 ? (
            <p className="dashboard-muted">You have no active waitlist entries.</p>
          ) : (
            <ul className="waitlist-entry-list">
              {otherWaitlistEntries.map((entry) => (
                <li key={entry.id} className="waitlist-entry-row">
                  <div>
                    <p className="waitlist-entry-doctor">{entry.doctor?.name ?? 'Doctor'}</p>
                    <p className="dashboard-muted">
                      {entry.doctor?.specialty || 'Doctor'} · {formatDisplayDate(entry.date)}
                    </p>
                  </div>
                  <StatusBadge status={entry.status} kind="waitlist" />
                </li>
              ))}
            </ul>
          )}
        </section>
      </section>

      {detailsTarget && (
        <AppointmentDetailsModal appointment={detailsTarget} onClose={() => setDetailsTarget(null)} />
      )}

      {cancelTarget && (
        <CancellationModal
          appointment={cancelTarget}
          cutoffMinutes={cutoffMinutes}
          submitting={cancelSubmitting}
          error={cancelError}
          onClose={() => {
            if (cancelSubmitting) return;
            setCancelTarget(null);
            setCancelError(null);
          }}
          onConfirm={(payload) => void handleConfirmCancel(payload)}
        />
      )}
    </DashboardLayout>
  );
}
