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
  getAdminAppointments,
  type AdminAppointmentsParams,
} from '../services/appointmentService';
import { isRequestCanceled, parseApiError } from '../services/apiClient';
import { listDoctors } from '../services/doctorService';
import type {
  AdminAppointment,
  AdminAppointmentsResult,
  AppointmentStatus,
  AppointmentType,
} from '../types/appointment';
import {
  APPOINTMENT_STATUS_LABEL,
  APPOINTMENT_TYPE_LABEL,
  CANCELLATION_REASON_LABEL,
} from '../utils/appointmentLabels';
import { formatLocalDate, formatLocalTimeRange } from '../utils/date';

const SORT_OPTIONS = [
  { value: 'startTime:desc', label: 'Appointment date: newest first' },
  { value: 'startTime:asc', label: 'Appointment date: oldest first' },
  { value: 'createdAt:desc', label: 'Recently booked' },
  { value: 'status:asc', label: 'Status' },
];

const REALTIME_EVENTS = ['appointment:updated'] as const;

/** Admin dashboard: real-time platform appointment metrics, filters and table. */
export default function AdminDashboardPage() {
  const { user } = useAuth();
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | AppointmentStatus>('');
  const [doctorFilter, setDoctorFilter] = useState('');
  const [specialtyFilter, setSpecialtyFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState<'' | AppointmentType>('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortValue, setSortValue] = useState('startTime:desc');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AdminAppointmentsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [filterOptions, setFilterOptions] = useState<{
    doctors: Array<{ id: string; name: string; specialty: string }>;
    specialties: string[];
  }>({ doctors: [], specialties: [] });

  const refresh = useCallback(() => setRefreshTick((tick) => tick + 1), []);
  useRealtimeRefresh(REALTIME_EVENTS, refresh);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const controller = new AbortController();
    listDoctors({ limit: 50 }, controller.signal)
      .then((result) => {
        setFilterOptions({
          doctors: result.doctors.map((doctor) => ({
            id: doctor.id,
            name: doctor.name,
            specialty: doctor.specialty,
          })),
          specialties: result.specialties,
        });
      })
      .catch(() => {
        // Filter suggestions are optional; the appointment list still works.
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const [sortBy, sortOrder] = sortValue.split(':') as [
      'startTime' | 'createdAt' | 'status',
      'asc' | 'desc',
    ];
    const params: AdminAppointmentsParams = {
      search: debouncedSearch,
      status: statusFilter,
      doctorId: doctorFilter,
      specialty: specialtyFilter,
      type: typeFilter,
      dateFrom,
      dateTo,
      sortBy,
      sortOrder,
      page,
      limit: 8,
    };
    getAdminAppointments(params, controller.signal)
      .then((result) => {
        setData(result);
        setLoading(false);
      })
      .catch((requestError: unknown) => {
        if (isRequestCanceled(requestError)) return;
        setError(parseApiError(requestError, 'We could not load appointments. Please try again.').message);
        setLoading(false);
      });
    return () => controller.abort();
  }, [
    debouncedSearch,
    statusFilter,
    doctorFilter,
    specialtyFilter,
    typeFilter,
    dateFrom,
    dateTo,
    sortValue,
    page,
    refreshTick,
  ]);

  const summary = data?.summary ?? {
    total: 0,
    pending: 0,
    confirmed: 0,
    cancelled: 0,
    completed: 0,
    today: 0,
  };
  const appointments = useMemo(() => data?.appointments ?? [], [data?.appointments]);
  const specialtyOptions = useMemo(() => {
    const values = new Set(filterOptions.specialties);
    for (const doctor of filterOptions.doctors) if (doctor.specialty) values.add(doctor.specialty);
    return [...values].sort((a, b) => a.localeCompare(b));
  }, [filterOptions]);

  const hasFilters = Boolean(
    searchInput ||
      statusFilter ||
      doctorFilter ||
      specialtyFilter ||
      typeFilter ||
      dateFrom ||
      dateTo,
  );

  function clearFilters() {
    setSearchInput('');
    setDebouncedSearch('');
    setStatusFilter('');
    setDoctorFilter('');
    setSpecialtyFilter('');
    setTypeFilter('');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  }

  return (
    <DashboardLayout>
      <section className="dashboard-content appt-page admin-page" aria-labelledby="admin-dashboard-title">
        <div className="appt-page-head">
          <div>
            <p className="dashboard-eyebrow">Admin dashboard</p>
            <h1 id="admin-dashboard-title">Welcome, {user?.name}</h1>
            <p className="dashboard-lead">
              Monitor appointments across all doctors and filter the live schedule.
            </p>
          </div>
          <div className="appt-head-actions">
            <Button variant="secondary" loading={loading} loadingLabel="Refreshing..." onClick={refresh}>
              Refresh
            </Button>
          </div>
        </div>

        <div className="appt-stats appt-stats-admin" aria-label="Platform appointment summary">
          <article className="appt-stat-card appt-stat-total">
            <p className="appt-stat-label">Total appointments</p>
            <p className="appt-stat-value">{summary.total}</p>
            <p className="appt-stat-hint">{summary.pending} pending confirmation</p>
          </article>
          <article className="appt-stat-card appt-stat-upcoming">
            <p className="appt-stat-label">Confirmed</p>
            <p className="appt-stat-value">{summary.confirmed}</p>
            <p className="appt-stat-hint">Active confirmed visits</p>
          </article>
          <article className="appt-stat-card appt-stat-cancelled">
            <p className="appt-stat-label">Cancelled</p>
            <p className="appt-stat-value">{summary.cancelled}</p>
            <p className="appt-stat-hint">Cancelled by patients</p>
          </article>
          <article className="appt-stat-card appt-stat-past">
            <p className="appt-stat-label">Completed</p>
            <p className="appt-stat-value">{summary.completed}</p>
            <p className="appt-stat-hint">Completed visits</p>
          </article>
          <article className="appt-stat-card appt-stat-today">
            <p className="appt-stat-label">Today</p>
            <p className="appt-stat-value">{summary.today}</p>
            <p className="appt-stat-hint">Appointments today</p>
          </article>
        </div>

        <section className="appt-management-panel" aria-labelledby="admin-appointments-title">
          <div className="section-heading-row">
            <div>
              <h2 id="admin-appointments-title">All appointments</h2>
              <p className="dashboard-muted">
                Search by doctor, patient or booking reference. Use the filters to narrow the list.
              </p>
            </div>
            {hasFilters && (
              <Button variant="secondary" onClick={clearFilters}>
                Clear filters
              </Button>
            )}
          </div>

          <div className="admin-filters" role="search" aria-label="Appointment filters">
            <div className="field admin-search-field">
              <label className="field-label" htmlFor="admin-search">
                Search appointments
              </label>
              <input
                id="admin-search"
                type="search"
                className="field-input"
                placeholder="Doctor, patient or booking reference"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="admin-status-filter">
                Status
              </label>
              <select
                id="admin-status-filter"
                className="field-input"
                value={statusFilter}
                onChange={(event) => {
                  setStatusFilter(event.target.value as '' | AppointmentStatus);
                  setPage(1);
                }}
              >
                <option value="">All statuses</option>
                {Object.entries(APPOINTMENT_STATUS_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="admin-doctor-filter">
                Doctor
              </label>
              <select
                id="admin-doctor-filter"
                className="field-input"
                value={doctorFilter}
                onChange={(event) => {
                  setDoctorFilter(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">All doctors</option>
                {filterOptions.doctors.map((doctor) => (
                  <option key={doctor.id} value={doctor.id}>
                    {doctor.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="admin-specialty-filter">
                Specialty
              </label>
              <select
                id="admin-specialty-filter"
                className="field-input"
                value={specialtyFilter}
                onChange={(event) => {
                  setSpecialtyFilter(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">All specialties</option>
                {specialtyOptions.map((specialty) => (
                  <option key={specialty} value={specialty}>
                    {specialty}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="admin-type-filter">
                Appointment type
              </label>
              <select
                id="admin-type-filter"
                className="field-input"
                value={typeFilter}
                onChange={(event) => {
                  setTypeFilter(event.target.value as '' | AppointmentType);
                  setPage(1);
                }}
              >
                <option value="">All types</option>
                <option value="IN_PERSON">In person</option>
                <option value="VIDEO">Video consultation</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="admin-date-from">
                From date
              </label>
              <input
                id="admin-date-from"
                type="date"
                className="field-input"
                value={dateFrom}
                onChange={(event) => {
                  setDateFrom(event.target.value);
                  setPage(1);
                }}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="admin-date-to">
                To date
              </label>
              <input
                id="admin-date-to"
                type="date"
                className="field-input"
                value={dateTo}
                onChange={(event) => {
                  setDateTo(event.target.value);
                  setPage(1);
                }}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="admin-sort">
                Sort by
              </label>
              <select
                id="admin-sort"
                className="field-input"
                value={sortValue}
                onChange={(event) => {
                  setSortValue(event.target.value);
                  setPage(1);
                }}
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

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
              <LoadingIndicator label="Loading appointments..." />
            </div>
          )}

          {loading && data && (
            <p className="appt-refreshing" role="status">
              <LoadingIndicator label="Refreshing appointments..." hideLabel />
              <span>Refreshing appointments...</span>
            </p>
          )}

          {data && !error && appointments.length === 0 && !loading && (
            <div className="appt-empty">
              <span className="appt-empty-icon" aria-hidden="true">
                📋
              </span>
              <h3>No appointments found</h3>
              <p>No appointments match the current filters. Try clearing or changing them.</p>
              {hasFilters && (
                <Button variant="secondary" onClick={clearFilters}>
                  Clear filters
                </Button>
              )}
            </div>
          )}

          {data && appointments.length > 0 && (
            <>
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <caption className="sr-only">Platform appointments</caption>
                  <thead>
                    <tr>
                      <th scope="col">Patient</th>
                      <th scope="col">Doctor</th>
                      <th scope="col">Date and time</th>
                      <th scope="col">Type</th>
                      <th scope="col">Status</th>
                      <th scope="col">Reference</th>
                    </tr>
                  </thead>
                  <tbody>
                    {appointments.map((appointment: AdminAppointment) => (
                      <tr key={appointment.id}>
                        <td data-label="Patient">
                          <span className="admin-cell-strong">
                            {appointment.patient?.name ?? 'Patient'}
                          </span>
                        </td>
                        <td data-label="Doctor">
                          <span className="admin-cell-strong">
                            {appointment.doctor?.name ?? 'Doctor'}
                          </span>
                          <span className="admin-cell-muted">
                            {appointment.doctor?.specialty || '—'}
                          </span>
                        </td>
                        <td data-label="Date and time">
                          <span className="admin-cell-strong">
                            {formatLocalDate(appointment.startTime)}
                          </span>
                          <span className="admin-cell-muted">
                            {formatLocalTimeRange(appointment.startTime, appointment.endTime)}
                          </span>
                        </td>
                        <td data-label="Type">{APPOINTMENT_TYPE_LABEL[appointment.type]}</td>
                        <td data-label="Status">
                          <StatusBadge status={appointment.status} />
                          {appointment.status === 'CANCELLED' && appointment.cancellationReason && (
                            <span className="admin-cell-muted">
                              {CANCELLATION_REASON_LABEL[appointment.cancellationReason]}
                            </span>
                          )}
                        </td>
                        <td data-label="Reference">
                          <span className="booking-reference">{appointment.reference}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {data.pagination.totalPages > 1 && (
                <Pagination
                  pagination={data.pagination}
                  onPageChange={(nextPage) => setPage(nextPage)}
                  ariaLabel="Admin appointment pages"
                />
              )}
            </>
          )}
        </section>
      </section>
    </DashboardLayout>
  );
}
