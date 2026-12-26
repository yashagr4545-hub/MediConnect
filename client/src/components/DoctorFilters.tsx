import { useEffect, useState, type FormEvent } from 'react';
import { isPastIsoDate, isValidIsoDate, todayIsoDate } from '../utils/date';

export interface DoctorFilterValues {
  specialty: string;
  date: string;
  availability: '' | 'available' | 'unavailable';
  minFees: string;
  maxFees: string;
  minExperience: string;
}

export const EMPTY_FILTER_VALUES: DoctorFilterValues = {
  specialty: '',
  date: '',
  availability: '',
  minFees: '',
  maxFees: '',
  minExperience: '',
};

type FieldName = keyof DoctorFilterValues;
type FilterErrors = Partial<Record<FieldName, string>>;

interface DoctorFiltersProps {
  id: string;
  specialties: string[];
  values: DoctorFilterValues;
  open: boolean;
  onApply: (values: DoctorFilterValues) => void;
  onClear: () => void;
}

const MAX_FEE = 1_000_000;
const MAX_EXPERIENCE = 80;

function parseOptionalNumber(value: string): number | null {
  if (value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : NaN;
}

/** Validate the filter form before it changes the URL. */
function validateFilters(values: DoctorFilterValues): FilterErrors {
  const errors: FilterErrors = {};

  if (values.date) {
    if (!isValidIsoDate(values.date)) {
      errors.date = 'Enter a valid date.';
    } else if (isPastIsoDate(values.date)) {
      errors.date = 'Choose today or a later date.';
    }
  }

  if (values.availability && !values.date) {
    errors.date = 'Choose a date to filter by availability.';
  }

  const minFees = parseOptionalNumber(values.minFees);
  if (minFees !== null) {
    if (Number.isNaN(minFees)) errors.minFees = 'Enter the minimum fee as a number.';
    else if (minFees < 0) errors.minFees = 'Minimum fee cannot be negative.';
    else if (minFees > MAX_FEE) errors.minFees = `Minimum fee cannot be more than ${MAX_FEE}.`;
  }

  const maxFees = parseOptionalNumber(values.maxFees);
  if (maxFees !== null) {
    if (Number.isNaN(maxFees)) errors.maxFees = 'Enter the maximum fee as a number.';
    else if (maxFees < 0) errors.maxFees = 'Maximum fee cannot be negative.';
    else if (maxFees > MAX_FEE) errors.maxFees = `Maximum fee cannot be more than ${MAX_FEE}.`;
  }

  if (
    minFees !== null &&
    maxFees !== null &&
    !Number.isNaN(minFees) &&
    !Number.isNaN(maxFees) &&
    minFees > maxFees
  ) {
    errors.minFees = 'Minimum fee cannot be more than the maximum fee.';
  }

  const minExperience = parseOptionalNumber(values.minExperience);
  if (minExperience !== null) {
    if (Number.isNaN(minExperience)) errors.minExperience = 'Enter experience as a number.';
    else if (minExperience < 0) errors.minExperience = 'Experience cannot be negative.';
    else if (minExperience > MAX_EXPERIENCE) errors.minExperience = `Experience cannot be more than ${MAX_EXPERIENCE} years.`;
  }

  return errors;
}

/**
 * Filter sidebar for doctor discovery. On small screens it is shown inside a
 * collapsible panel controlled by the parent page.
 */
export default function DoctorFilters({ id, specialties, values, open, onApply, onClear }: DoctorFiltersProps) {
  const [draft, setDraft] = useState<DoctorFilterValues>(values);
  const [errors, setErrors] = useState<FilterErrors>({});
  const valuesKey = JSON.stringify(values);

  useEffect(() => {
    setDraft(values);
    setErrors({});
  }, [valuesKey]); // eslint-disable-line react-hooks/exhaustive-deps

  function update<K extends FieldName>(field: K, value: DoctorFilterValues[K]) {
    setDraft((current) => {
      const next = { ...current, [field]: value };
      // Availability only makes sense with a selected date.
      if (field === 'date' && !next.date) next.availability = '';
      return next;
    });
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors = validateFilters(draft);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    onApply({
      specialty: draft.specialty,
      date: draft.date,
      availability: draft.date ? draft.availability : '',
      minFees: draft.minFees.trim(),
      maxFees: draft.maxFees.trim(),
      minExperience: draft.minExperience.trim(),
    });
  }

  function handleClear() {
    setDraft(EMPTY_FILTER_VALUES);
    setErrors({});
    onClear();
  }

  const errorList = Object.entries(errors).filter(([, message]) => Boolean(message));

  return (
    <form
      id={id}
      className={`filters-panel${open ? ' is-open' : ''}`}
      onSubmit={handleSubmit}
      noValidate
      aria-label="Filter doctors"
    >
      <div className="filters-panel-head">
        <h2>Filter doctors</h2>
        <p>Narrow the list to match what you need.</p>
      </div>

      {errorList.length > 0 && (
        <div className="alert alert-error" role="alert">
          <span className="alert-icon" aria-hidden="true">
            !
          </span>
          <div className="alert-body">
            <p className="alert-title">Check the filters</p>
            <ul className="filter-error-list">
              {errorList.map(([field, message]) => (
                <li key={field}>{message}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="filter-field">
        <label htmlFor="filter-specialty" className="field-label">
          Specialty
        </label>
        <select
          id="filter-specialty"
          className="field-input filter-select"
          value={draft.specialty}
          onChange={(event) => update('specialty', event.target.value)}
        >
          <option value="">All specialties</option>
          {specialties.map((specialty) => (
            <option key={specialty} value={specialty}>
              {specialty}
            </option>
          ))}
        </select>
      </div>

      <div className="filter-field">
        <label htmlFor="filter-date" className="field-label">
          Appointment date
        </label>
        <input
          id="filter-date"
          type="date"
          className="field-input"
          min={todayIsoDate()}
          value={draft.date}
          onChange={(event) => update('date', event.target.value)}
          aria-invalid={errors.date ? true : undefined}
          aria-describedby={errors.date ? 'filter-date-error' : 'filter-date-hint'}
        />
        <p id="filter-date-hint" className="field-hint">
          Choose a date to see real slot availability.
        </p>
        {errors.date && (
          <p id="filter-date-error" className="field-error">
            <span className="field-error-icon" aria-hidden="true">
              !
            </span>
            <span>{errors.date}</span>
          </p>
        )}
      </div>

      <div className="filter-field">
        <label htmlFor="filter-availability" className="field-label">
          Availability
        </label>
        <select
          id="filter-availability"
          className="field-input filter-select"
          value={draft.availability}
          onChange={(event) =>
            update('availability', event.target.value as DoctorFilterValues['availability'])
          }
          disabled={!draft.date}
          aria-describedby={!draft.date ? 'filter-availability-hint' : undefined}
        >
          <option value="">All doctors</option>
          <option value="available">Available on the selected date</option>
          <option value="unavailable">Not available on the selected date</option>
        </select>
        {!draft.date && (
          <p id="filter-availability-hint" className="field-hint">
            Select an appointment date first.
          </p>
        )}
      </div>

      <div className="filter-field">
        <span className="field-label" id="filter-fees-label">
          Consultation fee
        </span>
        <div className="filter-fee-row" role="group" aria-labelledby="filter-fees-label">
          <div className="filter-fee-input">
            <label htmlFor="filter-min-fees" className="filter-sublabel">
              Minimum
            </label>
            <input
              id="filter-min-fees"
              type="number"
              className="field-input"
              inputMode="numeric"
              min={0}
              step={50}
              placeholder="Any"
              value={draft.minFees}
              onChange={(event) => update('minFees', event.target.value)}
              aria-invalid={errors.minFees ? true : undefined}
              aria-describedby={errors.minFees ? 'filter-min-fees-error' : undefined}
            />
          </div>
          <div className="filter-fee-input">
            <label htmlFor="filter-max-fees" className="filter-sublabel">
              Maximum
            </label>
            <input
              id="filter-max-fees"
              type="number"
              className="field-input"
              inputMode="numeric"
              min={0}
              step={50}
              placeholder="Any"
              value={draft.maxFees}
              onChange={(event) => update('maxFees', event.target.value)}
              aria-invalid={errors.maxFees ? true : undefined}
              aria-describedby={errors.maxFees ? 'filter-max-fees-error' : undefined}
            />
          </div>
        </div>
        {errors.minFees && (
          <p id="filter-min-fees-error" className="field-error">
            <span className="field-error-icon" aria-hidden="true">
              !
            </span>
            <span>{errors.minFees}</span>
          </p>
        )}
        {errors.maxFees && (
          <p id="filter-max-fees-error" className="field-error">
            <span className="field-error-icon" aria-hidden="true">
              !
            </span>
            <span>{errors.maxFees}</span>
          </p>
        )}
      </div>

      <div className="filter-field">
        <label htmlFor="filter-min-experience" className="field-label">
          Minimum experience (years)
        </label>
        <input
          id="filter-min-experience"
          type="number"
          className="field-input"
          inputMode="numeric"
          min={0}
          max={MAX_EXPERIENCE}
          step={1}
          placeholder="Any"
          value={draft.minExperience}
          onChange={(event) => update('minExperience', event.target.value)}
          aria-invalid={errors.minExperience ? true : undefined}
          aria-describedby={errors.minExperience ? 'filter-min-experience-error' : undefined}
        />
        {errors.minExperience && (
          <p id="filter-min-experience-error" className="field-error">
            <span className="field-error-icon" aria-hidden="true">
              !
            </span>
            <span>{errors.minExperience}</span>
          </p>
        )}
      </div>

      <div className="filter-actions">
        <button type="submit" className="btn btn-primary btn-block">
          Apply Filters
        </button>
        <button type="button" className="btn btn-ghost btn-block" onClick={handleClear}>
          Clear All Filters
        </button>
      </div>
    </form>
  );
}
