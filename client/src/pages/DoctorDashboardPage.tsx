import { useCallback, useEffect, useMemo, useState } from 'react';
import Alert from '../components/Alert';
import Button from '../components/Button';
import DashboardLayout from '../components/DashboardLayout';
import LoadingIndicator from '../components/LoadingIndicator';
import Pagination from '../components/Pagination';
import StatusBadge from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { useRealtimeRefresh } from '../hooks/useRealtimeRefresh';
import {
  getDoctorAppointments,
  type DoctorAppointmentsParams,
} from '../services/appointmentService';
import { isRequestCanceled, parseApiError } from '../services/apiClient';
import type { DoctorProfile } from '../types/auth';
import type {
  DoctorScheduleAppointment,
  DoctorScheduleFilter,
  DoctorScheduleResult,
} from '../types/appointment';
import {
  APPOINTMENT_TYPE_LABEL,
  CANCELLATION_REASON_LABEL,
} from '../utils/appointmentLabels';
import { formatDisplayDate, formatLocalDate, formatLocalTimeRange } from '../utils/date';

const TABS: Array<{ id: DoctorScheduleFilter; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'past', label: 'Past' },
  { id: 'cancelled', label: 'Cancelled' },
  { id: 'all', label: 'All' },
];

const REALTIME_EVENTS = ['appointment:updated'] as const;

function tabCount(data: DoctorScheduleResult | null, tab: DoctorScheduleFilter): number {
  if (!data) return 0;
  if (tab === 'today') return data.summary.today;
  if (tab === 'upcoming') return data.summary.upcoming;
  if (tab === 'past') return data.summary.past;
  if (tab === 'cancelled') return data.summary.cancelled;
  return data.summary.total;
}

function localDayKey(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** Doctor dashboard: today summary and daily appointment schedule timeline. */
export default function DoctorDashboardPage() {
  const { user } = useAuth();
  const profile = user?.profile as DoctorProfile | null;
  const [filter, setFilter] = useState<DoctorScheduleFilter>('today');
  const [dateFilter, setDateFilter] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<DoctorScheduleResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const refresh = useCallback(() => setRefreshTick((tick) => tick + 1), []);
  useRealtimeRefresh(REALTIME_EVENTS, refresh);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const params: DoctorAppointmentsParams = {
      filter: dateFilter ? 'all' : filter,
      ...(dateFilter ? { dateFrom: dateFilter, dateTo: dateFilter } : {}),
      page,
      limit: 8,
      sortOrder: 'asc',
    };
    getDoctorAppointments(params, controller.signal)
      .then((result) => {
        setData(result);
        setLoading(false);
      })
      .catch((requestError: unknown) => {
        if (isRequestCanceled(requestError)) return;
        setError(parseApiError(requestError, 'We could not load your schedule. Please try again.').message);
        setLoading(false);
      });
    return () => controller.abort();
  }, [filter, dateFilter, page, refreshTick]);

  const groups = useMemo(() => {
    const map = new Map<string, DoctorScheduleAppointment[]>();
    for (const appointment of data?.appointments ?? []) {
      const key = localDayKey(appointment.startTime);
      const list = map.get(key) ?? [];
      list.push(appointment);
      map.set(key, list);
    }
    return [...map.values()];
  }, [data?.appointments]);

  function selectTab(tab: DoctorScheduleFilter) {
    setFilter(tab);
    setDateFilter('');
    setPage(1);
  }

  const emptyHeading = dateFilter
    ? 'No appointments on this date'
    : filter === 'today'
      ? "No appointments today"
      : filter === 'upcoming'
        ? 'No upcoming appointments'
        : filter === 'past'
          ? 'No past appointments'
          : filter === 'cancelled'
            ? 'No cancelled appointments'
            : 'No appointments yet';

  return (
    <DashboardLayout>
      <section className="dashboard-content appt-page" aria-labelledby="doctor-dashboard-title">
        <div className="appt-page-head">
          <div>
            <p className="dashboard-eyebrow">Doctor dashboard</p>
            <h1 id="doctor-dashboard-title">Welcome, {user?.name}</h1>
            <p className="dashboard-lead">
              {profile?.specialty ? `${profile.specialty} · ` : ''}Review today's clinic and your appointment
              schedule.
            </p>
          </div>
          <div className="appt-head-actions">
            <Button variant="secondary" loading={loading} loadingLabel="Refreshing..." onClick={refresh}>
              Refresh
            </Button>
          </div>
        </div>

        <div className="appt-stats" aria-label="Schedule summary">
          <article className="appt-stat-card appt-stat-upcoming">
            <p className="appt-stat-label">Today</p>
            <p className="appt-stat-value">{data?.summary.today ?? 0}</p>
            <p className="appt-stat-hint">Appointments scheduled today</p>
          </article>
          <article className="appt-stat-card appt-stat-past">
            <p className="appt-stat-label">Upcoming</p>
            <p className="appt-stat-value">{data?.summary.upcoming ?? 0}</p>
            <p className="appt-stat-hint">Future confirmed visits</p>
          </article>
          <article className="appt-stat-card appt-stat-total">
            <p className="appt-stat-label">Completed</p>
            <p className="appt-stat-value">{data?.summary.completed ?? 0}</p>
            <p className="appt-stat-hint">Visits marked completed</p>
          </article>
          <article className="appt-stat-card appt-stat-cancelled">
            <p className="appt-stat-label">Cancelled</p>
            <p className="appt-stat-value">{data?.summary.cancelled ?? 0}</p>
            <p className="appt-stat-hint">Cancelled visits</p>
          </article>
        </div>

        <section className="appt-management-panel" aria-labelledby="schedule-title">
          <div className="section-heading-row">
            <div>
              <h2 id="schedule-title">Appointment schedule</h2>
              <p className="dashboard-muted">
                {dateFilter
                  ? `Daily schedule for ${formatDisplayDate(dateFilter)}`
                  : 'Your visits sorted by scheduled start time.'}
              </p>
            </div>
            <div className="schedule-date-filter">
              <label className="field-label" htmlFor="doctor-schedule-date">
                View a date
              </label>
              <div className="schedule-date-controls">
                <input
                  id="doctor-schedule-date"
                  type="date"
                  className="field-input"
                  value={dateFilter}
                  onChange={(event) => {
                    setDateFilter(event.target.value);
                    setFilter('all');
                    setPage(1);
                  }}
                />
                {dateFilter && (
                  <Button variant="secondary" onClick={() => setDateFilter('')}>
                    Clear date
                  </Button>
                )}
              </div>
            </div>
          </div>

          <div className="appt-tabs" role="tablist" aria-label="Schedule filters">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`schedule-tab-${tab.id}`}
                aria-selected={!dateFilter && filter === tab.id}
                aria-controls="schedule-panel"
                className={`appt-tab${!dateFilter && filter === tab.id ? ' is-active' : ''}`}
                onClick={() => selectTab(tab.id)}
              >
                {tab.label}
                <span className="appt-tab-count">{tabCount(data, tab.id)}</span>
              </button>
            ))}
          </div>

          <div id="schedule-panel" role="tabpanel" aria-labelledby={dateFilter ? undefined : `schedule-tab-${filter}`}>
            {error && (
              <Alert variant="error" title="Could not load schedule">
                <p>{error}</p>
                <Button variant="secondary" onClick={refresh}>
                  Try again
                </Button>
              </Alert>
            )}

            {loading && !data && (
              <div className="state-card" role="status">
                <LoadingIndicator label="Loading your schedule..." />
              </div>
            )}

            {loading && data && (
              <p className="appt-refreshing" role="status">
                <LoadingIndicator label="Refreshing schedule..." hideLabel />
                <span>Refreshing schedule...</span>
              </p>
            )}

            {data && !error && groups.length === 0 && !loading && (
              <div className="appt-empty">
                <span className="appt-empty-icon" aria-hidden="true">
                  🩺
                </span>
                <h3>{emptyHeading}</h3>
                <p>Appointments booked by patients will appear here automatically.</p>
              </div>
            )}

            {data && groups.length > 0 && (
              <div className="schedule-groups">
                {groups.map((group) => (
                  <section key={group[0]!.id} className="schedule-day-group" aria-label={formatLocalDate(group[0]!.startTime)}>
                    <h3 className="schedule-day-title">{formatLocalDate(group[0]!.startTime)}</h3>
                    <ol className="schedule-timeline">
                      {group.map((appointment) => (
                        <li key={appointment.id}>
                          <article
                            className={`schedule-card schedule-card-${appointment.status.toLowerCase()}`}
                            aria-labelledby={`doctor-appt-${appointment.id}-patient`}
                          >
                            <div className="schedule-time-block">
                              <p className="schedule-time">
                                {formatLocalTimeRange(appointment.startTime, appointment.endTime)}
                              </p>
                              <p className="schedule-duration">
                                {APPOINTMENT_TYPE_LABEL[appointment.type]}
                              </p>
                            </div>
                            <div className="schedule-card-main">
                              <div className="schedule-card-top">
                                <h4 id={`doctor-appt-${appointment.id}-patient`}>
                                  {appointment.patient?.name ?? 'Patient'}
                                </h4>
                                <StatusBadge status={appointment.status} />
                              </div>
                              <p className="schedule-card-meta">
                                <span className="appt-type-pill">
                                  <span aria-hidden="true">{appointment.type === 'VIDEO' ? '🎥' : '🏥'}</span>{' '}
                                  {APPOINTMENT_TYPE_LABEL[appointment.type]}
                                </span>
                                <span className="appt-reference">
                                  Reference: <span className="booking-reference">{appointment.reference}</span>
                                </span>
                              </p>
                              {appointment.status === 'CANCELLED' && appointment.cancellationReason && (
                                <p className="schedule-cancel-reason">
                                  Cancelled · {CANCELLATION_REASON_LABEL[appointment.cancellationReason]}
                                </p>
                              )}
                            </div>
                          </article>
                        </li>
                      ))}
                    </ol>
                  </section>
                ))}
              </div>
            )}

            {data && data.pagination.totalPages > 1 && (
              <Pagination
                pagination={data.pagination}
                onPageChange={(nextPage) => setPage(nextPage)}
                ariaLabel="Doctor schedule pages"
              />
            )}
          </div>
        </section>
      </section>
    </DashboardLayout>
  );
}
