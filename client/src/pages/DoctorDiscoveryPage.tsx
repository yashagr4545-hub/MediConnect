import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import Alert from '../components/Alert';
import DoctorCard from '../components/DoctorCard';
import DoctorCardSkeleton from '../components/DoctorCardSkeleton';
import DoctorFilters, { type DoctorFilterValues } from '../components/DoctorFilters';
import LoadingIndicator from '../components/LoadingIndicator';
import Pagination from '../components/Pagination';
import { isRequestCanceled, parseApiError } from '../services/apiClient';
import { listDoctors } from '../services/doctorService';
import type { DoctorListParams, DoctorListResult, SortOrder } from '../types/doctor';
import { formatShortDate, isPastIsoDate, isValidIsoDate } from '../utils/date';

export const PAGE_SIZE = 9;
const SEARCH_DEBOUNCE_MS = 350;

const SORT_OPTIONS: Array<{ value: string; label: string; sortBy: DoctorListParams['sortBy']; sortOrder: SortOrder }> = [
  { value: 'recommended', label: 'Recommended', sortBy: 'recommended', sortOrder: 'desc' },
  { value: 'experience_desc', label: 'Experience: High to Low', sortBy: 'experience', sortOrder: 'desc' },
  { value: 'fees_asc', label: 'Fees: Low to High', sortBy: 'fees', sortOrder: 'asc' },
  { value: 'fees_desc', label: 'Fees: High to Low', sortBy: 'fees', sortOrder: 'desc' },
  { value: 'name_asc', label: 'Name: A to Z', sortBy: 'name', sortOrder: 'asc' },
];

interface DiscoveryQuery {
  search: string;
  specialty: string;
  date: string;
  availability: '' | 'available' | 'unavailable';
  minFees: string;
  maxFees: string;
  minExperience: string;
  sort: string;
  page: number;
}

function parseNumberText(value: string | null, max: number): string {
  if (!value) return '';
  const trimmed = value.trim();
  if (trimmed === '') return '';
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > max) return '';
  return trimmed;
}

/** Read the discovery state from the URL. The URL is the single source of truth. */
export function readDiscoveryQuery(params: URLSearchParams): DiscoveryQuery {
  const rawDate = params.get('date') ?? '';
  const date = isValidIsoDate(rawDate) && !isPastIsoDate(rawDate) ? rawDate : '';
  const rawAvailability = params.get('availability');
  const availability = date && (rawAvailability === 'available' || rawAvailability === 'unavailable') ? rawAvailability : '';
  const rawSort = params.get('sort') ?? '';
  const sort = SORT_OPTIONS.some((option) => option.value === rawSort) ? rawSort : 'recommended';
  const pageNumber = Number.parseInt(params.get('page') ?? '1', 10);
  const page = Number.isFinite(pageNumber) && pageNumber >= 1 ? pageNumber : 1;

  return {
    search: (params.get('search') ?? '').trim(),
    specialty: (params.get('specialty') ?? '').trim(),
    date,
    availability,
    minFees: parseNumberText(params.get('minFees'), 1_000_000),
    maxFees: parseNumberText(params.get('maxFees'), 1_000_000),
    minExperience: parseNumberText(params.get('minExperience'), 80),
    sort,
    page,
  };
}

/** Doctor discovery page: search, filters, sorting, pagination and real availability. */
export default function DoctorDiscoveryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = useMemo(() => readDiscoveryQuery(searchParams), [searchParams]);
  const queryKey = searchParams.toString();

  const [searchText, setSearchText] = useState(query.search);
  const [data, setData] = useState<DoctorListResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const resultsTopRef = useRef<HTMLDivElement | null>(null);

  const updateParams = useCallback(
    (updates: Record<string, string | null>, options: { replace?: boolean } = {}) => {
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          for (const [key, value] of Object.entries(updates)) {
            if (value === null || value === '') next.delete(key);
            else next.set(key, value);
          }
          return next;
        },
        { replace: options.replace ?? false },
      );
    },
    [setSearchParams],
  );

  const apiParams = useMemo<DoctorListParams>(() => {
    const sortOption = SORT_OPTIONS.find((option) => option.value === query.sort) ?? SORT_OPTIONS[0]!;
    const params: DoctorListParams = {
      page: query.page,
      limit: PAGE_SIZE,
      sortBy: sortOption.sortBy,
      sortOrder: sortOption.sortOrder,
    };
    if (query.search) params.search = query.search;
    if (query.specialty) params.specialty = query.specialty;
    if (query.date) params.date = query.date;
    if (query.date && query.availability) {
      params.available = query.availability === 'available' ? 'true' : 'false';
    }
    if (query.minFees !== '') params.minFees = Number(query.minFees);
    if (query.maxFees !== '') params.maxFees = Number(query.maxFees);
    if (query.minExperience !== '') params.minExperience = Number(query.minExperience);
    return params;
  }, [query]);

  const apiParamsKey = JSON.stringify(apiParams);

  // Keep the search box in sync when the URL changes (clear filters, back button).
  useEffect(() => {
    setSearchText(query.search);
  }, [query.search]);

  // Debounced search: typing updates the URL after a short pause.
  useEffect(() => {
    const trimmed = searchText.trim();
    if (trimmed === query.search) return;
    const timer = window.setTimeout(() => {
      updateParams({ search: trimmed || null, page: null }, { replace: true });
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchText, query.search, updateParams]);

  // Fetch the listing whenever the URL query changes.
  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    if (data === null) setLoading(true);
    else setRefreshing(true);

    listDoctors(apiParams, controller.signal)
      .then((result) => {
        setData(result);
        setLoading(false);
        setRefreshing(false);
      })
      .catch((requestError: unknown) => {
        if (isRequestCanceled(requestError)) return;
        setError(parseApiError(requestError, 'We could not load doctors. Please try again.').message);
        setLoading(false);
        setRefreshing(false);
      });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiParamsKey, retryTick]);

  const specialties = useMemo(() => {
    const set = new Set(data?.specialties ?? []);
    if (query.specialty) set.add(query.specialty);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [data?.specialties, query.specialty]);

  const filterValues: DoctorFilterValues = {
    specialty: query.specialty,
    date: query.date,
    availability: query.availability,
    minFees: query.minFees,
    maxFees: query.maxFees,
    minExperience: query.minExperience,
  };

  const activeChips: Array<{ key: string; label: string; updates: Record<string, string | null> }> = [];
  if (query.search) {
    activeChips.push({ key: 'search', label: `Search: “${query.search}”`, updates: { search: null, page: null } });
  }
  if (query.specialty) {
    activeChips.push({ key: 'specialty', label: `Specialty: ${query.specialty}`, updates: { specialty: null, page: null } });
  }
  if (query.date) {
    activeChips.push({
      key: 'date',
      label: `Date: ${formatShortDate(query.date)}`,
      updates: { date: null, availability: null, page: null },
    });
  }
  if (query.availability && query.date) {
    activeChips.push({
      key: 'availability',
      label:
        query.availability === 'available'
          ? `Available on ${formatShortDate(query.date)}`
          : `Not available on ${formatShortDate(query.date)}`,
      updates: { availability: null, page: null },
    });
  }
  if (query.minFees) {
    activeChips.push({ key: 'minFees', label: `Min fee: ${query.minFees}`, updates: { minFees: null, page: null } });
  }
  if (query.maxFees) {
    activeChips.push({ key: 'maxFees', label: `Max fee: ${query.maxFees}`, updates: { maxFees: null, page: null } });
  }
  if (query.minExperience) {
    activeChips.push({
      key: 'minExperience',
      label: `Min experience: ${query.minExperience} years`,
      updates: { minExperience: null, page: null },
    });
  }

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = searchText.trim();
    if (trimmed !== query.search) {
      updateParams({ search: trimmed || null, page: null }, { replace: true });
    }
  }

  function handleClearSearch() {
    setSearchText('');
    updateParams({ search: null, page: null }, { replace: true });
  }

  function handleApplyFilters(values: DoctorFilterValues) {
    updateParams({
      specialty: values.specialty || null,
      date: values.date || null,
      availability: values.date && values.availability ? values.availability : null,
      minFees: values.minFees || null,
      maxFees: values.maxFees || null,
      minExperience: values.minExperience || null,
      page: null,
    });
    setFiltersOpen(false);
  }

  function handleClearAll() {
    setSearchText('');
    updateParams(
      {
        search: null,
        specialty: null,
        date: null,
        availability: null,
        minFees: null,
        maxFees: null,
        minExperience: null,
        sort: null,
        page: null,
      },
      { replace: false },
    );
    setFiltersOpen(false);
  }

  function handleSortChange(value: string) {
    updateParams({ sort: value === 'recommended' ? null : value, page: null });
  }

  function handlePageChange(page: number) {
    updateParams({ page: page > 1 ? String(page) : null });
    resultsTopRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }

  const total = data?.pagination.total ?? 0;
  const hasError = Boolean(error);
  const showInitialLoading = loading && data === null && !hasError;
  const showInitialError = hasError && data === null;
  const showEmpty = !showInitialLoading && !showInitialError && data !== null && data.doctors.length === 0;
  const showGrid = data !== null && data.doctors.length > 0;

  return (
    <div className="discovery-page">
      <section className="discovery-hero" aria-labelledby="discovery-title">
        <p className="dashboard-eyebrow">Find care</p>
        <h1 id="discovery-title">Find a doctor who fits your needs</h1>
        <p className="discovery-lead">
          Search by name or specialty, compare experience and fees, and check real appointment slots for the date you
          choose.
        </p>

        <form className="doctor-search" role="search" onSubmit={handleSearchSubmit}>
          <label htmlFor="doctor-search-input" className="sr-only">
            Search doctors by name or specialty
          </label>
          <div className="search-control">
            <span className="search-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="20" height="20" focusable="false" aria-hidden="true">
                <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
                <path d="M16.5 16.5 21 21" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </span>
            <input
              id="doctor-search-input"
              type="search"
              className="field-input search-input"
              placeholder="Search doctors by name or specialty..."
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
              autoComplete="off"
              enterKeyHint="search"
            />
            {searchText && (
              <button type="button" className="search-clear" onClick={handleClearSearch} aria-label="Clear search">
                <span aria-hidden="true">×</span>
              </button>
            )}
          </div>
          <button type="submit" className="btn btn-primary search-submit">
            Search
          </button>
        </form>

        {refreshing && (
          <p className="search-loading" role="status">
            <LoadingIndicator label="Updating results..." />
          </p>
        )}
      </section>

      <div className="discovery-layout">
        <aside className="discovery-sidebar" aria-label="Doctor filters">
          <DoctorFilters
            id="doctor-filters-panel"
            specialties={specialties}
            values={filterValues}
            open={filtersOpen}
            onApply={handleApplyFilters}
            onClear={handleClearAll}
          />
        </aside>

        <div className="discovery-results" ref={resultsTopRef}>
          <div className="results-toolbar">
            <div className="results-toolbar-left">
              <button
                type="button"
                className="btn btn-secondary filters-toggle"
                aria-expanded={filtersOpen}
                aria-controls="doctor-filters-panel"
                onClick={() => setFiltersOpen((current) => !current)}
              >
                {filtersOpen ? 'Hide filters' : 'Filters'}
                {activeChips.length > 0 && <span className="filter-count">{activeChips.length}</span>}
              </button>
              <p className="results-count" role="status" aria-live="polite">
                {showInitialLoading
                  ? 'Loading doctors...'
                  : data
                    ? `Showing ${total} ${total === 1 ? 'doctor' : 'doctors'}`
                    : 'Doctors'}
              </p>
            </div>

            <div className="results-toolbar-right">
              <label htmlFor="doctor-sort" className="sort-label">
                Sort by
              </label>
              <select
                id="doctor-sort"
                className="field-input filter-select sort-select"
                value={query.sort}
                onChange={(event) => handleSortChange(event.target.value)}
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {activeChips.length > 0 && (
            <ul className="active-filters" aria-label="Active filters">
              {activeChips.map((chip) => (
                <li key={chip.key} className="filter-chip">
                  <span>{chip.label}</span>
                  <button
                    type="button"
                    className="filter-chip-remove"
                    aria-label={`Remove filter: ${chip.label}`}
                    onClick={() => updateParams(chip.updates)}
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {error && data !== null && (
            <Alert variant="error" title="We could not load doctors">
              <p>{error}</p>
              <button type="button" className="btn btn-secondary btn-sm alert-action" onClick={() => setRetryTick((tick) => tick + 1)}>
                Try again
              </button>
            </Alert>
          )}

          <div className="discovery-results-list" aria-busy={loading || refreshing || undefined}>
            {showInitialLoading && (
              <div aria-hidden="true">
                <div className="doctor-grid">
                  {Array.from({ length: 6 }, (_, index) => (
                    <DoctorCardSkeleton key={index} />
                  ))}
                </div>
              </div>
            )}

            {showInitialError && (
              <div className="state-card" role="alert">
                <h2>We could not load doctors</h2>
                <p>{error ?? 'Check your connection and try again.'}</p>
                <button type="button" className="btn btn-primary" onClick={() => setRetryTick((tick) => tick + 1)}>
                  Try again
                </button>
              </div>
            )}

            {showEmpty && (
              <div className="state-card">
                <h2>No doctors found matching your search.</h2>
                <p>Try a different name, specialty or filter, or clear the filters to see everyone.</p>
                <button type="button" className="btn btn-primary" onClick={handleClearAll}>
                  Clear All Filters
                </button>
              </div>
            )}

            {showGrid && data && (
              <ul className="doctor-grid">
                {data.doctors.map((doctor) => (
                  <li key={doctor.id} className="doctor-grid-item">
                    <DoctorCard doctor={doctor} selectedDate={query.date || undefined} listSearch={queryKey} />
                  </li>
                ))}
              </ul>
            )}
          </div>

          {data && data.pagination.totalPages > 1 && (
            <Pagination pagination={data.pagination} onPageChange={handlePageChange} />
          )}

        </div>
      </div>
    </div>
  );
}
