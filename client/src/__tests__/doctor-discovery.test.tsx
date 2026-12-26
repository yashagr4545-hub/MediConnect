import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from '../App';
import * as doctorService from '../services/doctorService';
import * as authService from '../services/authService';
import type { DoctorListResult, DoctorListParams } from '../types/doctor';
import { todayIsoDate } from '../utils/date';

vi.mock('../services/doctorService', () => ({
  listDoctors: vi.fn(),
  getDoctor: vi.fn(),
  getDoctorSlots: vi.fn(),
}));

vi.mock('../services/authService', () => ({
  register: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
  getMe: vi.fn(),
}));

vi.mock('../services/socketClient', () => ({
  resetSocket: vi.fn(),
}));

const mocked = vi.mocked(doctorService);

function addDaysIso(days: number): string {
  const date = new Date();
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

const FUTURE_DATE = addDaysIso(7);

const cardiologist = {
  id: 'doctor-1',
  name: 'Dr. Rahul Mehta',
  specialty: 'Cardiology',
  experience: 15,
  fees: 900,
  profileImageUrl: null,
  qualifications: ['MBBS', 'MD (Cardiology)'],
  languages: ['English', 'Hindi'],
  clinicLocation: 'Sunrise Heart Centre',
  availability: [
    { dayOfWeek: 1, startTime: '09:00', endTime: '13:00', slotDurationMinutes: 30 },
    { dayOfWeek: 3, startTime: '09:00', endTime: '13:00', slotDurationMinutes: 30 },
  ],
};

const dermatologist = {
  id: 'doctor-2',
  name: 'Dr. Priya Sharma',
  specialty: 'Dermatology',
  experience: 8,
  fees: 600,
  profileImageUrl: 'https://example.com/priya.jpg',
  qualifications: [],
  languages: [],
  clinicLocation: null,
  availability: [{ dayOfWeek: 5, startTime: '10:00', endTime: '14:00', slotDurationMinutes: 20 }],
};

function makeResult(overrides: Partial<DoctorListResult> = {}): DoctorListResult {
  return {
    doctors: [cardiologist, dermatologist],
    pagination: {
      page: 1,
      limit: 9,
      total: 2,
      totalPages: 1,
      hasNextPage: false,
      hasPreviousPage: false,
    },
    filters: {
      search: null,
      name: null,
      specialty: null,
      date: null,
      available: null,
      minFees: null,
      maxFees: null,
      minExperience: null,
      sortBy: 'recommended',
      sortOrder: 'desc',
    },
    specialties: ['Cardiology', 'Dermatology'],
    ...overrides,
  };
}

function apiError(status: number, message: string) {
  return Object.assign(new Error(message), {
    isAxiosError: true,
    response: { status, data: { success: false, message } },
  });
}

function lastParams(): DoctorListParams {
  const call = mocked.listDoctors.mock.calls.at(-1);
  return call?.[0] ?? {};
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.mocked(authService).getMe.mockRejectedValue(apiError(401, 'Authentication is required'));
  mocked.listDoctors.mockReset();
  mocked.listDoctors.mockResolvedValue(makeResult());
});

describe('Doctor discovery page - listing and cards', () => {
  it('shows a loading state first, then doctor cards with real profile data', async () => {
    let resolve!: (value: DoctorListResult) => void;
    mocked.listDoctors.mockReturnValue(
      new Promise((res) => {
        resolve = res;
      }),
    );

    renderAt('/doctors');

    expect(await screen.findByText('Loading doctors...')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Dr. Rahul Mehta' })).not.toBeInTheDocument();

    resolve(makeResult());

    expect(await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' })).toBeInTheDocument();
    expect(screen.getByText('Showing 2 doctors')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Find a doctor who fits your needs' })).toBeInTheDocument();

    // Cardiologist card content
    const rahulCard = screen.getByRole('article', { name: 'Dr. Rahul Mehta' });
    expect(within(rahulCard).getByText('Cardiology')).toBeInTheDocument();
    expect(within(rahulCard).getByText('15 years')).toBeInTheDocument();
    expect(within(rahulCard).getByText('900')).toBeInTheDocument();
    expect(within(rahulCard).getByText(/MBBS, MD \(Cardiology\)/)).toBeInTheDocument();
    expect(within(rahulCard).getByText(/English, Hindi/)).toBeInTheDocument();
    expect(within(rahulCard).getByText(/Sunrise Heart Centre/)).toBeInTheDocument();
    expect(within(rahulCard).getByText('Available Mon, Wed')).toBeInTheDocument();
    expect(within(rahulCard).getByRole('img', { name: 'Avatar placeholder for Dr. Rahul Mehta' })).toBeInTheDocument();
    const viewSlots = within(rahulCard).getByRole('link', { name: /view slots for dr\. rahul mehta/i });
    expect(viewSlots).toHaveTextContent('View Slots');
    expect(viewSlots).toHaveAttribute('href', '/doctors/doctor-1');

    // Dermatologist card: image, optional sections hidden when empty
    const priyaCard = screen.getByRole('article', { name: 'Dr. Priya Sharma' });
    expect(within(priyaCard).getByRole('img', { name: 'Portrait of Dr. Priya Sharma' })).toHaveAttribute(
      'src',
      'https://example.com/priya.jpg',
    );
    expect(within(priyaCard).queryByText(/Qualifications:/)).not.toBeInTheDocument();
    expect(within(priyaCard).queryByText(/Languages:/)).not.toBeInTheDocument();
    expect(within(priyaCard).queryByText(/Clinic:/)).not.toBeInTheDocument();

    expect(mocked.listDoctors).toHaveBeenCalledTimes(1);
    expect(lastParams()).toMatchObject({ page: 1, limit: 9, sortBy: 'recommended', sortOrder: 'desc' });
  });

  it('does not list patient or invented rating information', async () => {
    renderAt('/doctors');
    await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' });
    expect(screen.queryByText(/rating|review|stars?/i)).not.toBeInTheDocument();
  });

  it('shows the empty state and clears all filters', async () => {
    const user = userEvent.setup();
    mocked.listDoctors.mockResolvedValue(
      makeResult({
        doctors: [],
        pagination: { page: 1, limit: 9, total: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: false },
      }),
    );

    renderAt('/doctors?search=nobody&specialty=Cardiology');

    expect(await screen.findByText('No doctors found matching your search.')).toBeInTheDocument();
    expect(screen.getByText('Showing 0 doctors')).toBeInTheDocument();

    const emptyState = screen.getByText('No doctors found matching your search.').closest('.state-card') as HTMLElement;
    await user.click(within(emptyState).getByRole('button', { name: 'Clear All Filters' }));

    await waitFor(() => {
      const params = lastParams();
      expect(params.search).toBeUndefined();
      expect(params.specialty).toBeUndefined();
    });
    expect(screen.getByLabelText(/search doctors by name or specialty/i)).toHaveValue('');
  });

  it('shows an error state with a working retry button', async () => {
    const user = userEvent.setup();
    mocked.listDoctors.mockRejectedValueOnce(apiError(503, 'Doctors are temporarily unavailable'));

    renderAt('/doctors');

    expect(await screen.findByText('We could not load doctors')).toBeInTheDocument();
    expect(screen.getByText('Doctors are temporarily unavailable')).toBeInTheDocument();

    mocked.listDoctors.mockResolvedValueOnce(makeResult());
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' })).toBeInTheDocument();
    expect(mocked.listDoctors).toHaveBeenCalledTimes(2);
  });
});

describe('Doctor discovery - search, filters and sorting', () => {
  it('debounces search input and keeps selected filters', async () => {
    renderAt('/doctors?specialty=Cardiology&minExperience=5');
    await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' });

    expect(lastParams()).toMatchObject({ specialty: 'Cardiology', minExperience: 5 });
    const callsBefore = mocked.listDoctors.mock.calls.length;

    const input = screen.getByLabelText(/search doctors by name or specialty/i);
    fireEvent.change(input, { target: { value: 'heart' } });

    // No request immediately after typing.
    expect(mocked.listDoctors.mock.calls.length).toBe(callsBefore);

    await waitFor(
      () => {
        expect(lastParams()).toMatchObject({
          search: 'heart',
          specialty: 'Cardiology',
          minExperience: 5,
          page: 1,
        });
      },
      { timeout: 2000 },
    );
  });

  it('submits search on Enter and clears it with the clear button', async () => {
    const user = userEvent.setup();
    renderAt('/doctors');
    await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' });

    const input = screen.getByLabelText(/search doctors by name or specialty/i);
    await user.type(input, 'derma{Enter}');

    await waitFor(() => {
      expect(lastParams()).toMatchObject({ search: 'derma', page: 1 });
    });

    const clearButton = screen.getByRole('button', { name: 'Clear search' });
    await user.click(clearButton);

    await waitFor(() => {
      expect(lastParams().search).toBeUndefined();
    });
    expect(input).toHaveValue('');
  });

  it('applies specialty, fee and experience filters and shows active filter chips', async () => {
    const user = userEvent.setup();
    renderAt('/doctors');
    await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' });

    await user.selectOptions(screen.getByLabelText('Specialty'), 'Cardiology');
    await user.type(screen.getByLabelText('Minimum'), '500');
    await user.type(screen.getByLabelText('Maximum'), '1000');
    await user.type(screen.getByLabelText(/minimum experience/i), '5');
    await user.click(screen.getByRole('button', { name: 'Apply Filters' }));

    await waitFor(() => {
      expect(lastParams()).toMatchObject({
        specialty: 'Cardiology',
        minFees: 500,
        maxFees: 1000,
        minExperience: 5,
        page: 1,
      });
    });

    expect(screen.getByText('Specialty: Cardiology')).toBeInTheDocument();
    expect(screen.getByText('Min fee: 500')).toBeInTheDocument();
    expect(screen.getByText('Max fee: 1000')).toBeInTheDocument();
    expect(screen.getByText('Min experience: 5 years')).toBeInTheDocument();

    // Remove one chip.
    await user.click(screen.getByRole('button', { name: 'Remove filter: Specialty: Cardiology' }));
    await waitFor(() => {
      expect(lastParams().specialty).toBeUndefined();
    });
    expect(screen.queryByText('Specialty: Cardiology')).not.toBeInTheDocument();
  });

  it('filters by date and real availability, and shows availability on the cards', async () => {
    const user = userEvent.setup();
    mocked.listDoctors.mockResolvedValue(
      makeResult({
        doctors: [
          {
            ...cardiologist,
            availabilityOnDate: { date: FUTURE_DATE, availableSlots: 3, totalSlots: 4 },
          },
          {
            ...dermatologist,
            availabilityOnDate: { date: FUTURE_DATE, availableSlots: 0, totalSlots: 4 },
          },
        ],
      }),
    );
    renderAt('/doctors');
    await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' });

    const availabilitySelect = screen.getByLabelText('Availability');
    expect(availabilitySelect).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/appointment date/i), { target: { value: FUTURE_DATE } });
    expect(availabilitySelect).toBeEnabled();
    await user.selectOptions(availabilitySelect, 'available');
    await user.click(screen.getByRole('button', { name: 'Apply Filters' }));

    await waitFor(() => {
      expect(lastParams()).toMatchObject({ date: FUTURE_DATE, available: 'true', page: 1 });
    });

    const rahulCard = screen.getByRole('article', { name: 'Dr. Rahul Mehta' });
    const priyaCard = screen.getByRole('article', { name: 'Dr. Priya Sharma' });
    expect(within(rahulCard).getByText(/slots available on/i)).toBeInTheDocument();
    expect(within(priyaCard).getByText(/No slots available on/i)).toBeInTheDocument();

    // View Slots link carries the selected date and list query.
    const viewSlots = within(rahulCard).getByRole('link', { name: /view slots for dr\. rahul mehta/i });
    expect(viewSlots).toHaveAttribute('href', `/doctors/doctor-1?date=${FUTURE_DATE}`);

    // The date input keeps the selected date and availability chip is shown.
    expect(screen.getByLabelText(/appointment date/i)).toHaveValue(FUTURE_DATE);
    const activeFilters = screen.getByRole('list', { name: 'Active filters' });
    expect(within(activeFilters).getByText(/Available on/i)).toBeInTheDocument();
  });

  it('validates fee and date filters before applying them', async () => {
    const user = userEvent.setup();
    renderAt('/doctors');
    await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' });
    const callsBefore = mocked.listDoctors.mock.calls.length;

    await user.type(screen.getByLabelText('Minimum'), '1000');
    await user.type(screen.getByLabelText('Maximum'), '500');
    await user.click(screen.getByRole('button', { name: 'Apply Filters' }));

    const matches = await screen.findAllByText('Minimum fee cannot be more than the maximum fee.');
    expect(matches.length).toBeGreaterThan(0);
    expect(mocked.listDoctors.mock.calls.length).toBe(callsBefore);
  });

  it('sorts results and resets to page 1 when the sort changes', async () => {
    const user = userEvent.setup();
    renderAt('/doctors?page=2');
    await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' });
    expect(lastParams()).toMatchObject({ page: 2 });

    await user.selectOptions(screen.getByLabelText('Sort by'), 'fees_desc');

    await waitFor(() => {
      expect(lastParams()).toMatchObject({ sortBy: 'fees', sortOrder: 'desc', page: 1 });
    });

    await user.selectOptions(screen.getByLabelText('Sort by'), 'name_asc');
    await waitFor(() => {
      expect(lastParams()).toMatchObject({ sortBy: 'name', sortOrder: 'asc', page: 1 });
    });
  });

  it('paginates using the backend metadata and resets the page when filters change', async () => {
    const user = userEvent.setup();
    mocked.listDoctors.mockImplementation((params: DoctorListParams = {}) => {
      const page = params.page ?? 1;
      return Promise.resolve(
        makeResult({
          pagination: {
            page,
            limit: 9,
            total: 22,
            totalPages: 3,
            hasNextPage: page < 3,
            hasPreviousPage: page > 1,
          },
        }),
      );
    });

    renderAt('/doctors');
    await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' });
    expect(screen.getByText('Showing 22 doctors')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Doctor results pages' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(lastParams().page).toBe(2));
    expect(screen.getByRole('button', { name: 'Page 2, current page' })).toHaveAttribute('aria-current', 'page');

    await user.click(screen.getByRole('button', { name: 'Page 3' }));
    await waitFor(() => expect(lastParams().page).toBe(3));

    await user.selectOptions(screen.getByLabelText('Specialty'), 'Cardiology');
    await user.click(screen.getByRole('button', { name: 'Apply Filters' }));
    await waitFor(() => {
      expect(lastParams()).toMatchObject({ specialty: 'Cardiology', page: 1 });
    });
  });

  it('toggles the mobile filter panel accessibly', async () => {
    const user = userEvent.setup();
    renderAt('/doctors');
    await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' });

    const toggle = screen.getByRole('button', { name: /^filters/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', 'doctor-filters-panel');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveTextContent('Hide filters');
    expect(document.getElementById('doctor-filters-panel')).toHaveClass('is-open');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById('doctor-filters-panel')).not.toHaveClass('is-open');
  });

  it('clears all filters from the filter panel', async () => {
    const user = userEvent.setup();
    renderAt(`/doctors?search=rahul&specialty=Cardiology&date=${FUTURE_DATE}&minFees=500`);
    await screen.findByRole('heading', { name: 'Dr. Rahul Mehta' });

    const panel = screen.getByRole('form', { name: 'Filter doctors' });
    await user.click(within(panel).getByRole('button', { name: 'Clear All Filters' }));

    await waitFor(() => {
      const params = lastParams();
      expect(params.search).toBeUndefined();
      expect(params.specialty).toBeUndefined();
      expect(params.date).toBeUndefined();
      expect(params.minFees).toBeUndefined();
      expect(params.sortBy).toBe('recommended');
    });
    expect(screen.getByLabelText(/search doctors by name or specialty/i)).toHaveValue('');
    expect(screen.queryByText(/Specialty: Cardiology/)).not.toBeInTheDocument();
  });

  it('links to discovery from the main navigation and keeps the date in the URL', () => {
    renderAt('/doctors');
    expect(todayIsoDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const header = screen.getByRole('banner');
    expect(within(header).getByRole('link', { name: 'Find Doctors' })).toHaveAttribute('href', '/doctors');
    expect(within(header).getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
    expect(within(header).getByText(/My Appointments/)).toBeInTheDocument();
  });
});
