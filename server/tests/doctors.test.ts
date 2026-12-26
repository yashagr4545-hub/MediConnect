import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

// Environment must be set before the app and config modules load.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-only-jwt-secret-with-at-least-32-characters';
process.env.JWT_EXPIRES_IN = '1h';
process.env.COOKIE_SAME_SITE = 'lax';
process.env.API_RATE_LIMIT_MAX = '100000';
process.env.AUTH_RATE_LIMIT_MAX = '10000';
process.env.REGISTER_RATE_LIMIT_MAX = '10000';

const { createApp } = await import('../src/app.js');
const { Doctor, User, Appointment, SlotHold } = await import('../src/models/index.js');
const { generateSlots } = await import('../src/services/slot.service.js');
const { useTestDatabase } = await import('./helpers/testDatabase.js');
const { uniqueEmail, createPatient } = await import('./helpers/fixtures.js');

useTestDatabase();

let server: Server;
let baseUrl: string;

before(async () => {
  server = createApp().listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

const DAY_MS = 86_400_000;

function utcDay(offsetDays: number): Date {
  const now = new Date();
  const base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(base + offsetDays * DAY_MS);
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** A future date used for availability tests. */
const FUTURE_DATE = utcDay(14);
const FUTURE_WEEKDAY = FUTURE_DATE.getUTCDay();
const TODAY = utcDay(0);
const TODAY_WEEKDAY = TODAY.getUTCDay();

function atUtc(date: Date, hours: number, minutes = 0): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hours, minutes));
}

function defaultAvailability() {
  return [
    { dayOfWeek: FUTURE_WEEKDAY, startTime: '09:00', endTime: '11:00', slotDurationMinutes: 30, isActive: true },
  ];
}

interface DoctorSeed {
  name?: string;
  email?: string;
  specialty?: string;
  experience?: number;
  fees?: number;
  availability?: Array<Record<string, unknown>>;
  biography?: string;
  qualifications?: string[];
  languages?: string[];
  clinicLocation?: string;
  profileImageUrl?: string;
  isActive?: boolean;
  role?: string;
}

async function seedDoctor(overrides: DoctorSeed = {}) {
  const email = overrides.email ?? uniqueEmail('doctor');
  const user = await User.create({
    name: overrides.name ?? 'Dr. Test Doctor',
    email,
    role: overrides.role ?? 'DOCTOR',
    isActive: overrides.isActive ?? true,
  });
  const doctor = await Doctor.create({
    userId: user._id,
    specialty: overrides.specialty ?? 'General Medicine',
    experience: overrides.experience ?? 5,
    fees: overrides.fees ?? 500,
    availability: overrides.availability ?? defaultAvailability(),
    ...(overrides.biography !== undefined ? { biography: overrides.biography } : {}),
    ...(overrides.qualifications !== undefined ? { qualifications: overrides.qualifications } : {}),
    ...(overrides.languages !== undefined ? { languages: overrides.languages } : {}),
    ...(overrides.clinicLocation !== undefined ? { clinicLocation: overrides.clinicLocation } : {}),
    ...(overrides.profileImageUrl !== undefined ? { profileImageUrl: overrides.profileImageUrl } : {}),
  });
  return { user, doctor };
}

interface ApiResult {
  status: number;
  body: Record<string, any>;
}

async function api(path: string): Promise<ApiResult> {
  const response = await fetch(`${baseUrl}/api${path}`);
  const body = (await response.json().catch(() => ({}))) as Record<string, any>;
  return { status: response.status, body };
}

async function bookSlot(
  doctorId: unknown,
  start: Date,
  end: Date,
  options: { status?: string; patientId?: unknown } = {},
) {
  const patient = options.patientId ? null : await createPatient();
  return Appointment.create({
    doctorId,
    patientId: options.patientId ?? patient!._id,
    startTime: start,
    endTime: end,
    type: 'IN_PERSON',
    status: options.status ?? 'PENDING',
  });
}

async function holdSlot(doctorId: unknown, start: Date, end: Date, lockedUntil?: Date) {
  const patient = await createPatient();
  return SlotHold.create({
    doctorId,
    patientId: patient._id,
    startTime: start,
    endTime: end,
    // The model requires lockedUntil to be later than startTime.
    lockedUntil: lockedUntil ?? new Date(start.getTime() + 60 * 60 * 1000),
  });
}

describe('GET /api/doctors - listing and privacy', () => {
  test('lists only active doctors and never exposes private fields', async () => {
    const active = await seedDoctor({ name: 'Dr. Active One', specialty: 'Cardiology' });
    await seedDoctor({ name: 'Dr. Inactive User', isActive: false });
    await seedDoctor({ name: 'Dr. Wrong Role', role: 'PATIENT' });

    const result = await api('/doctors');
    assert.equal(result.status, 200);
    assert.equal(result.body.success, true);
    assert.equal(result.body.data.doctors.length, 1);
    assert.equal(result.body.data.doctors[0].id, String(active.doctor._id));
    assert.equal(result.body.data.doctors[0].name, 'Dr. Active One');
    assert.equal(result.body.data.pagination.total, 1);

    const raw = JSON.stringify(result.body);
    assert.equal(raw.includes('passwordHash'), false);
    assert.equal(raw.includes('tokenVersion'), false);
    assert.equal(raw.includes(active.user.email), false, 'email must not be exposed');
    assert.equal(raw.includes('userId'), false);
    assert.equal(raw.includes('__v'), false);

    const doctor = result.body.data.doctors[0];
    assert.deepEqual(Object.keys(doctor).sort(), [
      'availability',
      'clinicLocation',
      'experience',
      'fees',
      'id',
      'languages',
      'name',
      'profileImageUrl',
      'qualifications',
      'specialty',
    ]);
  });

  test('handles doctors with incomplete optional profiles', async () => {
    const { doctor } = await seedDoctor({ name: 'Dr. Minimal', specialty: 'Dentistry' });
    const result = await api('/doctors');
    assert.equal(result.status, 200);
    const item = result.body.data.doctors.find((entry: { id: string }) => entry.id === String(doctor._id));
    assert.ok(item);
    assert.equal(item.biography, undefined);
    assert.equal(item.clinicLocation, null);
    assert.equal(item.profileImageUrl, null);
    assert.deepEqual(item.qualifications, []);
    assert.deepEqual(item.languages, []);
  });

  test('returns pagination metadata and respects page and limit', async () => {
    for (let i = 0; i < 12; i += 1) {
      await seedDoctor({ name: `Dr. Page ${String(i).padStart(2, '0')}`, experience: i });
    }

    const first = await api('/doctors?page=1&limit=5');
    assert.equal(first.status, 200);
    assert.equal(first.body.data.doctors.length, 5);
    assert.deepEqual(first.body.data.pagination, {
      page: 1,
      limit: 5,
      total: 12,
      totalPages: 3,
      hasNextPage: true,
      hasPreviousPage: false,
    });

    const last = await api('/doctors?page=3&limit=5');
    assert.equal(last.body.data.doctors.length, 2);
    assert.equal(last.body.data.pagination.hasNextPage, false);
    assert.equal(last.body.data.pagination.hasPreviousPage, true);

    const beyond = await api('/doctors?page=9&limit=5');
    assert.equal(beyond.status, 200);
    assert.equal(beyond.body.data.doctors.length, 0);
    assert.equal(beyond.body.data.pagination.total, 12);
    assert.equal(beyond.body.data.pagination.totalPages, 3);
  });

  test('returns sorted distinct specialties of active doctors', async () => {
    await seedDoctor({ specialty: 'Neurology' });
    await seedDoctor({ specialty: 'Cardiology' });
    await seedDoctor({ specialty: 'Cardiology' });
    await seedDoctor({ specialty: 'Dentistry', isActive: false });

    const result = await api('/doctors');
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.data.specialties, ['Cardiology', 'Neurology']);
  });

  test('rejects invalid query parameters with 422', async () => {
    const cases = [
      '/doctors?page=0',
      '/doctors?page=abc',
      '/doctors?limit=0',
      '/doctors?limit=51',
      '/doctors?limit=abc',
      '/doctors?minFees=-1',
      '/doctors?maxFees=abc',
      '/doctors?minExperience=-5',
      '/doctors?minFees=900&maxFees=100',
      '/doctors?date=2026-02-30',
      '/doctors?date=not-a-date',
      '/doctors?available=true',
      '/doctors?available=maybe&date=' + isoDate(FUTURE_DATE),
      '/doctors?sortBy=passwordHash',
      '/doctors?sortOrder=sideways',
    ];
    for (const path of cases) {
      const result = await api(path);
      assert.equal(result.status, 422, `${path} should be rejected with 422`);
      assert.equal(result.body.success, false);
    }
  });

  test('rejects a past date filter with 422', async () => {
    const result = await api(`/doctors?date=${isoDate(utcDay(-2))}`);
    assert.equal(result.status, 422);
    assert.equal(result.body.errors[0].field, 'date');
  });
});

describe('GET /api/doctors - search, filters and sorting', () => {
  test('searches by name and specialty, partially and case-insensitively', async () => {
    const rahul = await seedDoctor({ name: 'Dr. Rahul Mehta', specialty: 'Cardiology' });
    const priya = await seedDoctor({ name: 'Dr. Priya Sharma', specialty: 'Dermatology' });

    const byName = await api('/doctors?search=rahul');
    assert.equal(byName.status, 200);
    assert.deepEqual(
      byName.body.data.doctors.map((d: { id: string }) => d.id),
      [String(rahul.doctor._id)],
    );

    const byNameUpper = await api('/doctors?search=RAHUL');
    assert.equal(byNameUpper.body.data.doctors.length, 1);

    const bySpecialty = await api('/doctors?search=dermato');
    assert.deepEqual(
      bySpecialty.body.data.doctors.map((d: { id: string }) => d.id),
      [String(priya.doctor._id)],
    );

    const nameFilter = await api('/doctors?name=priya');
    assert.deepEqual(
      nameFilter.body.data.doctors.map((d: { id: string }) => d.id),
      [String(priya.doctor._id)],
    );

    const specialtyFilter = await api('/doctors?specialty=cardiology');
    assert.deepEqual(
      specialtyFilter.body.data.doctors.map((d: { id: string }) => d.id),
      [String(rahul.doctor._id)],
    );

    const combined = await api('/doctors?search=dr&specialty=Dermatology');
    assert.deepEqual(
      combined.body.data.doctors.map((d: { id: string }) => d.id),
      [String(priya.doctor._id)],
    );

    const none = await api('/doctors?search=nobody-matches-this');
    assert.equal(none.status, 200);
    assert.equal(none.body.data.doctors.length, 0);
    assert.equal(none.body.data.pagination.total, 0);
    assert.equal(none.body.data.pagination.totalPages, 0);
  });

  test('treats regular expression characters as literal text', async () => {
    await seedDoctor({ name: 'Dr. Rahul Mehta', specialty: 'Cardiology' });

    const wildcard = await api('/doctors?search=.*');
    assert.equal(wildcard.status, 200);
    assert.equal(wildcard.body.data.doctors.length, 0, '.* must not act as a wildcard');

    const parenthesis = await api('/doctors?search=' + encodeURIComponent('a(b'));
    assert.equal(parenthesis.status, 200);
    assert.equal(parenthesis.body.data.doctors.length, 0);
  });

  test('filters by fees and minimum experience, and echoes applied filters', async () => {
    const low = await seedDoctor({ name: 'Dr. Low', fees: 300, experience: 3 });
    await seedDoctor({ name: 'Dr. Mid', fees: 700, experience: 10 });
    const high = await seedDoctor({ name: 'Dr. High', fees: 1200, experience: 20 });

    const fees = await api('/doctors?minFees=500&maxFees=1000');
    assert.equal(fees.status, 200);
    assert.deepEqual(
      fees.body.data.doctors.map((d: { name: string }) => d.name),
      ['Dr. Mid'],
    );
    assert.equal(fees.body.data.filters.minFees, 500);
    assert.equal(fees.body.data.filters.maxFees, 1000);

    const experience = await api('/doctors?minExperience=15');
    assert.deepEqual(
      experience.body.data.doctors.map((d: { id: string }) => d.id),
      [String(high.doctor._id)],
    );

    const both = await api('/doctors?minFees=200&minExperience=10');
    assert.deepEqual(
      both.body.data.doctors.map((d: { name: string }) => d.name).sort(),
      ['Dr. High', 'Dr. Mid'],
    );

    const lowResult = await api('/doctors?maxFees=300');
    assert.deepEqual(
      lowResult.body.data.doctors.map((d: { id: string }) => d.id),
      [String(low.doctor._id)],
    );
  });

  test('filters by date using active weekly schedules', async () => {
    const working = await seedDoctor({
      name: 'Dr. Working',
      availability: [
        { dayOfWeek: FUTURE_WEEKDAY, startTime: '09:00', endTime: '10:00', slotDurationMinutes: 30, isActive: true },
      ],
    });
    const offDay = await seedDoctor({
      name: 'Dr. Off Day',
      availability: [
        {
          dayOfWeek: (FUTURE_WEEKDAY + 1) % 7,
          startTime: '09:00',
          endTime: '10:00',
          slotDurationMinutes: 30,
          isActive: true,
        },
      ],
    });
    const inactiveSchedule = await seedDoctor({
      name: 'Dr. Inactive Schedule',
      availability: [
        { dayOfWeek: FUTURE_WEEKDAY, startTime: '09:00', endTime: '10:00', slotDurationMinutes: 30, isActive: false },
      ],
    });

    const result = await api(`/doctors?date=${isoDate(FUTURE_DATE)}`);
    assert.equal(result.status, 200);
    const names = result.body.data.doctors.map((d: { name: string }) => d.name).sort();
    assert.deepEqual(names, ['Dr. Working']);
    const item = result.body.data.doctors[0];
    assert.equal(item.availabilityOnDate.date, isoDate(FUTURE_DATE));
    assert.equal(item.availabilityOnDate.totalSlots, 2);
    assert.equal(item.availabilityOnDate.availableSlots, 2);

    assert.ok(working.doctor);
    assert.ok(offDay.doctor);
    assert.ok(inactiveSchedule.doctor);
  });

  test('available=true checks real slot availability and excludes blocked slots', async () => {
    const free = await seedDoctor({ name: 'Dr. Free', specialty: 'Cardiology' });
    const booked = await seedDoctor({ name: 'Dr. Fully Booked', specialty: 'Cardiology' });
    const held = await seedDoctor({ name: 'Dr. Partly Held', specialty: 'Cardiology' });

    // Every slot (09:00-11:00, 30 minutes = 4 slots) of Dr. Booked is taken.
    for (let hour = 9; hour < 11; hour += 0.5) {
      const start = atUtc(FUTURE_DATE, Math.floor(hour), (hour % 1) * 60);
      const end = new Date(start.getTime() + 30 * 60_000);
      await bookSlot(booked.doctor._id, start, end, { status: 'PENDING' });
    }
    // A cancelled appointment does not block.
    await bookSlot(booked.doctor._id, atUtc(FUTURE_DATE, 9), atUtc(FUTURE_DATE, 11), { status: 'CANCELLED' });

    // One active hold blocks one slot of Dr. Held; the other slots stay available.
    await holdSlot(held.doctor._id, atUtc(FUTURE_DATE, 9), atUtc(FUTURE_DATE, 9, 30));

    const available = await api(`/doctors?date=${isoDate(FUTURE_DATE)}&available=true`);
    assert.equal(available.status, 200);
    const names = available.body.data.doctors.map((d: { name: string }) => d.name).sort();
    assert.deepEqual(names, ['Dr. Free', 'Dr. Partly Held']);
    assert.equal(names.includes('Dr. Fully Booked'), false);

    const heldItem = available.body.data.doctors.find((d: { name: string }) => d.name === 'Dr. Partly Held');
    assert.equal(heldItem.availabilityOnDate.availableSlots, 3);
    assert.equal(heldItem.availabilityOnDate.totalSlots, 4);

    const freeItem = available.body.data.doctors.find((d: { name: string }) => d.name === 'Dr. Free');
    assert.equal(freeItem.availabilityOnDate.availableSlots, 4);
  });

  test('available=false returns doctors with no free slot on the date, including off-day doctors', async () => {
    await seedDoctor({ name: 'Dr. Free', specialty: 'Cardiology' });
    const booked = await seedDoctor({ name: 'Dr. Fully Booked', specialty: 'Cardiology' });
    await seedDoctor({
      name: 'Dr. Off Day',
      specialty: 'Cardiology',
      availability: [
        {
          dayOfWeek: (FUTURE_WEEKDAY + 1) % 7,
          startTime: '09:00',
          endTime: '10:00',
          slotDurationMinutes: 30,
          isActive: true,
        },
      ],
    });

    await bookSlot(booked.doctor._id, atUtc(FUTURE_DATE, 9), atUtc(FUTURE_DATE, 11), { status: 'CONFIRMED' });

    const result = await api(`/doctors?date=${isoDate(FUTURE_DATE)}&available=false`);
    assert.equal(result.status, 200);
    const names = result.body.data.doctors.map((d: { name: string }) => d.name).sort();
    assert.deepEqual(names, ['Dr. Fully Booked', 'Dr. Off Day']);
    assert.equal(result.body.data.filters.available, false);
  });

  test('supports safe sorting by experience, fees and name', async () => {
    await seedDoctor({ name: 'Dr. Charlie', experience: 5, fees: 500 });
    await seedDoctor({ name: 'Dr. alice', experience: 15, fees: 300 });
    await seedDoctor({ name: 'Dr. Bravo', experience: 10, fees: 900 });

    const experience = await api('/doctors?sortBy=experience');
    assert.deepEqual(
      experience.body.data.doctors.map((d: { name: string }) => d.name),
      ['Dr. alice', 'Dr. Bravo', 'Dr. Charlie'],
    );

    const feesAsc = await api('/doctors?sortBy=fees');
    assert.deepEqual(
      feesAsc.body.data.doctors.map((d: { fees: number }) => d.fees),
      [300, 500, 900],
    );

    const feesDesc = await api('/doctors?sortBy=fees&sortOrder=desc');
    assert.deepEqual(
      feesDesc.body.data.doctors.map((d: { fees: number }) => d.fees),
      [900, 500, 300],
    );

    const nameAsc = await api('/doctors?sortBy=name&sortOrder=asc');
    assert.deepEqual(
      nameAsc.body.data.doctors.map((d: { name: string }) => d.name),
      ['Dr. alice', 'Dr. Bravo', 'Dr. Charlie'],
    );

    const filtered = await api('/doctors?sortBy=fees&sortOrder=desc&minFees=400');
    assert.deepEqual(
      filtered.body.data.doctors.map((d: { fees: number }) => d.fees),
      [900, 500],
    );
  });
});

describe('GET /api/doctors/:doctorId - public profile', () => {
  test('returns the full public profile without private fields', async () => {
    const { doctor, user } = await seedDoctor({
      name: 'Dr. Profile Test',
      specialty: 'Neurology',
      experience: 12,
      fees: 950,
      biography: 'Helps patients with headaches and nerve pain.',
      qualifications: ['MBBS', 'MD (Neurology)'],
      languages: ['English', 'Hindi'],
      clinicLocation: 'City Neuro Clinic',
      profileImageUrl: 'https://example.com/doctor.jpg',
    });

    const result = await api(`/doctors/${doctor._id}`);
    assert.equal(result.status, 200);
    assert.equal(result.body.success, true);
    const profile = result.body.data.doctor;
    assert.equal(profile.id, String(doctor._id));
    assert.equal(profile.name, 'Dr. Profile Test');
    assert.equal(profile.specialty, 'Neurology');
    assert.equal(profile.experience, 12);
    assert.equal(profile.fees, 950);
    assert.equal(profile.biography, 'Helps patients with headaches and nerve pain.');
    assert.deepEqual(profile.qualifications, ['MBBS', 'MD (Neurology)']);
    assert.deepEqual(profile.languages, ['English', 'Hindi']);
    assert.equal(profile.clinicLocation, 'City Neuro Clinic');
    assert.equal(profile.profileImageUrl, 'https://example.com/doctor.jpg');
    assert.equal(profile.availability.length, 1);
    assert.equal(profile.availability[0].dayOfWeek, FUTURE_WEEKDAY);

    const raw = JSON.stringify(result.body);
    assert.equal(raw.includes('passwordHash'), false);
    assert.equal(raw.includes('tokenVersion'), false);
    assert.equal(raw.includes(user.email), false);
  });

  test('returns 404 for missing or inactive doctors and 422 for an invalid id', async () => {
    const missing = await api('/doctors/507f1f77bcf86cd799439011');
    assert.equal(missing.status, 404);

    const { doctor } = await seedDoctor({ isActive: false });
    const inactive = await api(`/doctors/${doctor._id}`);
    assert.equal(inactive.status, 404);

    const invalid = await api('/doctors/not-an-object-id');
    assert.equal(invalid.status, 422);
    assert.equal(invalid.body.success, false);
  });
});

describe('GET /api/doctors/:doctorId/slots - availability', () => {
  test('generates chronological slots from active schedules for the weekday', async () => {
    const { doctor } = await seedDoctor({
      availability: [
        { dayOfWeek: FUTURE_WEEKDAY, startTime: '09:00', endTime: '10:30', slotDurationMinutes: 30, isActive: true },
        // Inactive schedule and other weekday must be ignored.
        { dayOfWeek: FUTURE_WEEKDAY, startTime: '14:00', endTime: '15:00', slotDurationMinutes: 30, isActive: false },
        {
          dayOfWeek: (FUTURE_WEEKDAY + 1) % 7,
          startTime: '16:00',
          endTime: '17:00',
          slotDurationMinutes: 30,
          isActive: true,
        },
      ],
    });

    const result = await api(`/doctors/${doctor._id}/slots?date=${isoDate(FUTURE_DATE)}`);
    assert.equal(result.status, 200);
    assert.equal(result.body.data.date, isoDate(FUTURE_DATE));
    assert.equal(result.body.data.timezone, 'UTC');
    assert.equal(result.body.data.doctor.id, String(doctor._id));
    assert.equal(result.body.data.doctor.name, 'Dr. Test Doctor');

    const slots = result.body.data.slots;
    assert.equal(slots.length, 3);
    assert.deepEqual(
      slots.map((slot: { startTime: string }) => slot.startTime),
      [
        atUtc(FUTURE_DATE, 9).toISOString(),
        atUtc(FUTURE_DATE, 9, 30).toISOString(),
        atUtc(FUTURE_DATE, 10).toISOString(),
      ],
    );
    assert.equal(slots[0].endTime, atUtc(FUTURE_DATE, 9, 30).toISOString());
    assert.ok(slots.every((slot: { status: string }) => slot.status === 'AVAILABLE'));
    assert.deepEqual(result.body.data.summary, { total: 3, available: 3, booked: 0, unavailable: 0 });

    for (const slot of slots) {
      assert.deepEqual(Object.keys(slot).sort(), ['endTime', 'startTime', 'status']);
    }
  });

  test('ignores a trailing partial slot when the schedule does not divide evenly', () => {
    const slots = generateSlots(
      [{ dayOfWeek: FUTURE_WEEKDAY, startTime: '09:00', endTime: '10:10', slotDurationMinutes: 30, isActive: true }],
      FUTURE_DATE,
      [],
      [],
    );
    assert.equal(slots.length, 2);
  });

  test('returns an empty list on a day with no schedule', async () => {
    const otherDay = (FUTURE_WEEKDAY + 3) % 7;
    const { doctor } = await seedDoctor({
      availability: [
        { dayOfWeek: otherDay, startTime: '09:00', endTime: '10:00', slotDurationMinutes: 30, isActive: true },
      ],
    });

    const result = await api(`/doctors/${doctor._id}/slots?date=${isoDate(FUTURE_DATE)}`);
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.data.slots, []);
    assert.deepEqual(result.body.data.summary, { total: 0, available: 0, booked: 0, unavailable: 0 });
  });

  test('marks slots overlapping PENDING or CONFIRMED appointments as BOOKED and ignores other statuses', async () => {
    const { doctor } = await seedDoctor();
    const patient = await createPatient();

    // Blocks the 09:00-09:30 slot and partially overlaps the 09:30-10:00 slot.
    await bookSlot(doctor._id, atUtc(FUTURE_DATE, 9), atUtc(FUTURE_DATE, 9, 45), {
      status: 'PENDING',
      patientId: patient._id,
    });
    await bookSlot(doctor._id, atUtc(FUTURE_DATE, 10), atUtc(FUTURE_DATE, 10, 30), {
      status: 'CONFIRMED',
      patientId: patient._id,
    });
    await bookSlot(doctor._id, atUtc(FUTURE_DATE, 10, 30), atUtc(FUTURE_DATE, 11), {
      status: 'CANCELLED',
      patientId: patient._id,
    });
    await bookSlot(doctor._id, atUtc(FUTURE_DATE, 10, 30), atUtc(FUTURE_DATE, 11), {
      status: 'COMPLETED',
      patientId: patient._id,
    });

    const result = await api(`/doctors/${doctor._id}/slots?date=${isoDate(FUTURE_DATE)}`);
    assert.equal(result.status, 200);
    const statuses = result.body.data.slots.map(
      (slot: { startTime: string; status: string }) => `${slot.startTime.slice(11, 16)}:${slot.status}`,
    );
    assert.deepEqual(statuses, ['09:00:BOOKED', '09:30:BOOKED', '10:00:BOOKED', '10:30:AVAILABLE']);
    assert.deepEqual(result.body.data.summary, { total: 4, available: 1, booked: 3, unavailable: 0 });

    // No patient identity or appointment details are exposed.
    const raw = JSON.stringify(result.body);
    assert.equal(raw.includes(String(patient._id)), false);
    assert.equal(raw.includes(String(patient.name)), false);
    assert.equal(raw.includes('patientId'), false);
    assert.equal(raw.includes('appointment'), false);
  });

  test('marks slots overlapping active holds as UNAVAILABLE and ignores expired holds', async () => {
    const { doctor } = await seedDoctor();
    const activeHold = await holdSlot(doctor._id, atUtc(FUTURE_DATE, 9), atUtc(FUTURE_DATE, 9, 30));
    const expiredHold = await holdSlot(doctor._id, atUtc(FUTURE_DATE, 10), atUtc(FUTURE_DATE, 10, 30));

    // Simulate an expired hold that the TTL monitor has not removed yet.
    await SlotHold.collection.updateOne(
      { _id: expiredHold._id },
      { $set: { lockedUntil: new Date(Date.now() - 60_000) } },
    );

    const result = await api(`/doctors/${doctor._id}/slots?date=${isoDate(FUTURE_DATE)}`);
    assert.equal(result.status, 200);
    const statuses = result.body.data.slots.map(
      (slot: { startTime: string; status: string }) => `${slot.startTime.slice(11, 16)}:${slot.status}`,
    );
    assert.deepEqual(statuses, ['09:00:UNAVAILABLE', '09:30:AVAILABLE', '10:00:AVAILABLE', '10:30:AVAILABLE']);
    assert.deepEqual(result.body.data.summary, { total: 4, available: 3, booked: 0, unavailable: 1 });

    const raw = JSON.stringify(result.body);
    assert.equal(raw.includes(String(activeHold.patientId)), false);
  });

  test('excludes slots that have already passed on today\'s date', async () => {
    const morning = await seedDoctor({
      name: 'Dr. Early Morning',
      availability: [
        { dayOfWeek: TODAY_WEEKDAY, startTime: '00:00', endTime: '00:30', slotDurationMinutes: 30, isActive: true },
      ],
    });
    const firstSlotStart = atUtc(TODAY, 0);
    assert.ok(firstSlotStart.getTime() <= Date.now(), 'the 00:00 UTC slot has started');

    const result = await api(`/doctors/${morning.doctor._id}/slots?date=${isoDate(TODAY)}`);
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.data.slots, []);
    assert.equal(result.body.data.summary.total, 0);

    // A schedule later today shows only future slots.
    const now = new Date();
    const startMinutes = Math.min(now.getUTCHours() * 60 + now.getUTCMinutes() + 60, 22 * 60);
    const startHour = Math.floor(startMinutes / 60);
    const startMinute = startMinutes % 60;
    const endHour = startHour + 1;
    const pad = (value: number) => String(value).padStart(2, '0');
    const later = await seedDoctor({
      name: 'Dr. Later Today',
      availability: [
        {
          dayOfWeek: TODAY_WEEKDAY,
          startTime: `${pad(startHour)}:${pad(startMinute)}`,
          endTime: `${pad(endHour)}:${pad(startMinute)}`,
          slotDurationMinutes: 30,
          isActive: true,
        },
      ],
    });
    const laterResult = await api(`/doctors/${later.doctor._id}/slots?date=${isoDate(TODAY)}`);
    assert.equal(laterResult.status, 200);
    assert.equal(laterResult.body.data.slots.length, 2);
    for (const slot of laterResult.body.data.slots) {
      assert.equal(slot.status, 'AVAILABLE');
      assert.ok(new Date(slot.startTime).getTime() > Date.now());
    }
  });

  test('validates doctor id, date and doctor state', async () => {
    const { doctor } = await seedDoctor();

    assert.equal((await api(`/doctors/${doctor._id}/slots`)).status, 422);
    assert.equal((await api(`/doctors/${doctor._id}/slots?date=2026-13-40`)).status, 422);
    assert.equal((await api(`/doctors/${doctor._id}/slots?date=${isoDate(utcDay(-1))}`)).status, 422);
    assert.equal((await api(`/doctors/${doctor._id}/slots?date=${isoDate(utcDay(400))}`)).status, 422);
    assert.equal((await api(`/doctors/not-valid/slots?date=${isoDate(FUTURE_DATE)}`)).status, 422);
    assert.equal((await api(`/doctors/507f1f77bcf86cd799439011/slots?date=${isoDate(FUTURE_DATE)}`)).status, 404);

    const { doctor: inactiveDoctor } = await seedDoctor({ isActive: false });
    assert.equal((await api(`/doctors/${inactiveDoctor._id}/slots?date=${isoDate(FUTURE_DATE)}`)).status, 404);
  });

  test('has the expected doctor indexes', async () => {
    const indexes = await Doctor.collection.indexes();
    const names = indexes.map((index) => index.name);
    for (const name of ['userId_1', 'specialty_1', 'fees_1', 'experience_-1', 'availability.dayOfWeek_1']) {
      assert.ok(names.includes(name), `doctors must have index ${name}`);
    }
  });
});
