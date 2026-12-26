import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-only-jwt-secret-with-at-least-32-characters';
process.env.JWT_EXPIRES_IN = '1h';
process.env.COOKIE_SAME_SITE = 'lax';
process.env.API_RATE_LIMIT_MAX = '100000';
process.env.AUTH_RATE_LIMIT_MAX = '10000';
process.env.REGISTER_RATE_LIMIT_MAX = '10000';
process.env.SLOT_HOLD_RATE_LIMIT_MAX = '100000';
process.env.APPOINTMENT_RATE_LIMIT_MAX = '100000';
process.env.CANCELLATION_CUTOFF_MINUTES = '60';
process.env.WAITLIST_OFFER_WINDOW_MINUTES = '30';

const { default: mongoose } = await import('mongoose');
const { createApp } = await import('../src/app.js');
const { Appointment, Doctor, SlotHold, User, Waitlist } = await import('../src/models/index.js');
const { hashPassword } = await import('../src/utils/password.js');
const { processReleasedSlot } = await import('../src/services/waitlist.service.js');
const { useTestDatabase } = await import('./helpers/testDatabase.js');
const { uniqueEmail } = await import('./helpers/fixtures.js');

useTestDatabase();

const PASSWORD = 'Secret123';
const AUTH_COOKIE = 'mc_auth';
const DAY_MS = 86_400_000;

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

function utcDay(offsetDays: number): Date {
  const now = new Date();
  const base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(base + offsetDays * DAY_MS);
}

const FUTURE_DATE = utcDay(14);
const FUTURE_WEEKDAY = FUTURE_DATE.getUTCDay();

function atUtc(date: Date, hours: number, minutes = 0): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hours, minutes));
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function defaultAvailability() {
  return [
    { dayOfWeek: FUTURE_WEEKDAY, startTime: '09:00', endTime: '11:00', slotDurationMinutes: 30, isActive: true },
  ];
}

interface ApiOptions {
  method?: string;
  body?: unknown;
  token?: string;
  headers?: Record<string, string>;
}

interface ApiResult {
  status: number;
  body: Record<string, any>;
  setCookies: string[];
}

async function api(path: string, options: ApiOptions = {}): Promise<ApiResult> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options.headers ?? {}),
  };
  const response = await fetch(`${baseUrl}/api${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, any>;
  return { status: response.status, body, setCookies: response.headers.getSetCookie() };
}

function cookieValue(setCookies: string[], name: string): string | undefined {
  for (const cookie of setCookies) {
    const pair = cookie.split(';')[0] ?? '';
    const index = pair.indexOf('=');
    if (index === -1) continue;
    if (pair.slice(0, index).trim() === name) return pair.slice(index + 1).trim();
  }
  return undefined;
}

async function login(email: string): Promise<string> {
  const result = await api('/auth/login', { method: 'POST', body: { email, password: PASSWORD } });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return cookieValue(result.setCookies, AUTH_COOKIE)!;
}

async function register(input: Record<string, unknown>): Promise<ApiResult> {
  return api('/auth/register', { method: 'POST', body: input });
}

let counter = 0;

interface PatientSession {
  token: string;
  userId: string;
  patientId: string;
  name: string;
  email: string;
  contact: string;
}

async function createPatientSession(prefix = 'mgmt-patient'): Promise<PatientSession> {
  counter += 1;
  const name = `Patient ${prefix} ${counter}`;
  const email = uniqueEmail(prefix);
  const contact = '+91 98765 43210';
  const registered = await register({
    name,
    email,
    contact,
    password: PASSWORD,
    confirmPassword: PASSWORD,
    role: 'PATIENT',
    termsAccepted: true,
  });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  return {
    token: await login(email),
    userId: registered.body.data.user.id,
    patientId: registered.body.data.profile.id,
    name,
    email,
    contact,
  };
}

interface DoctorSession {
  token: string;
  userId: string;
  doctorId: string;
  name: string;
  specialty: string;
}

async function createDoctorSession(
  options: { name?: string; specialty?: string; availability?: unknown[]; isActive?: boolean } = {},
): Promise<DoctorSession> {
  counter += 1;
  const name = options.name ?? `Dr. Schedule ${counter}`;
  const email = uniqueEmail('mgmt-doctor');
  const specialty = options.specialty ?? 'Cardiology';
  const registered = await register({
    name,
    email,
    contact: '+91 98765 43210',
    password: PASSWORD,
    confirmPassword: PASSWORD,
    role: 'DOCTOR',
    specialty,
    experience: 10,
    fees: 750,
    termsAccepted: true,
  });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  const doctorId = registered.body.data.profile.id as string;
  await Doctor.updateOne(
    { _id: doctorId },
    {
      $set: {
        availability: options.availability ?? defaultAvailability(),
        profileImageUrl: 'https://example.com/doctor.jpg',
        clinicLocation: 'Sunrise Heart Centre',
      },
    },
  );
  if (options.isActive === false) {
    await User.updateOne({ email }, { isActive: false });
  }
  const token = options.isActive === false ? '' : await login(email);
  return { token, userId: registered.body.data.user.id, doctorId, name, specialty };
}

async function createAdminToken(): Promise<string> {
  const email = uniqueEmail('mgmt-admin');
  await User.create({
    name: 'Hospital Admin',
    email,
    role: 'ADMIN',
    passwordHash: await hashPassword(PASSWORD),
    tokenVersion: 0,
  });
  return login(email);
}

async function createAppointment(overrides: Record<string, unknown> = {}) {
  const doctor = overrides.doctorId ? null : await createDoctorSession();
  const patient = overrides.patientId ? null : await createPatientSession();
  return Appointment.create({
    doctorId: overrides.doctorId ?? doctor!.doctorId,
    patientId: overrides.patientId ?? patient!.patientId,
    startTime: overrides.startTime ?? atUtc(FUTURE_DATE, 9),
    endTime: overrides.endTime ?? atUtc(FUTURE_DATE, 9, 30),
    type: overrides.type ?? 'IN_PERSON',
    status: overrides.status ?? 'CONFIRMED',
    ...overrides,
  });
}

async function cancelAppointmentApi(
  patient: PatientSession,
  appointmentId: string,
  body: unknown = {},
): Promise<ApiResult> {
  return api(`/appointments/${appointmentId}/cancel`, {
    method: 'PATCH',
    token: patient.token,
    body,
  });
}

async function holdAndBook(patient: PatientSession, doctorId: string, start: Date): Promise<ApiResult> {
  const hold = await api('/slots/hold', {
    method: 'POST',
    token: patient.token,
    body: { doctorId, startTime: start.toISOString() },
  });
  assert.equal(hold.status, 201, JSON.stringify(hold.body));
  const holdId = hold.body.data.hold.id as string;
  return api('/appointments', {
    method: 'POST',
    token: patient.token,
    body: {
      holdId,
      doctorId,
      appointmentDate: isoDate(start),
      type: 'IN_PERSON',
      patient: { name: patient.name, email: patient.email, contact: patient.contact },
    },
    headers: { 'Idempotency-Key': `key-${holdId}` },
  });
}

describe('GET /api/doctors/:id/availability', () => {
  test('returns AVAILABLE, BOOKED, HELD and summary counts with UTC timestamps', async () => {
    const doctor = await createDoctorSession();
    const patientA = await createPatientSession();
    const patientB = await createPatientSession();
    const date = isoDate(FUTURE_DATE);

    await Appointment.create({
      doctorId: doctor.doctorId,
      patientId: patientA.patientId,
      startTime: atUtc(FUTURE_DATE, 9),
      endTime: atUtc(FUTURE_DATE, 9, 30),
      type: 'IN_PERSON',
      status: 'CONFIRMED',
    });
    await SlotHold.create({
      doctorId: doctor.doctorId,
      patientId: patientB.patientId,
      startTime: atUtc(FUTURE_DATE, 9, 30),
      endTime: atUtc(FUTURE_DATE, 10),
      lockedUntil: new Date(Date.now() + 120_000),
      active: true,
    });
    // A cancelled appointment must not block the slot.
    await Appointment.create({
      doctorId: doctor.doctorId,
      patientId: patientA.patientId,
      startTime: atUtc(FUTURE_DATE, 10),
      endTime: atUtc(FUTURE_DATE, 10, 30),
      type: 'VIDEO',
      status: 'CANCELLED',
    });

    const result = await api(`/doctors/${doctor.doctorId}/availability?date=${date}`);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.data.timezone, 'UTC');
    assert.equal(result.body.data.from, date);
    assert.equal(result.body.data.to, date);
    const day = result.body.data.days[0];
    assert.equal(day.date, date);
    const statuses = Object.fromEntries(
      day.slots.map((slot: { startTime: string; status: string }) => [slot.startTime.slice(11, 16), slot.status]),
    );
    assert.deepEqual(statuses, {
      '09:00': 'BOOKED',
      '09:30': 'HELD',
      '10:00': 'AVAILABLE',
      '10:30': 'AVAILABLE',
    });
    assert.equal(day.slots[0].startTime, atUtc(FUTURE_DATE, 9).toISOString());
    assert.deepEqual(day.summary, { total: 4, available: 2, booked: 1, held: 1, unavailable: 0 });
    assert.deepEqual(result.body.data.summary, day.summary);
    assert.equal(JSON.stringify(result.body).includes(patientA.name), false);
    assert.equal(JSON.stringify(result.body).includes(patientA.email), false);
  });

  test('supports a date range in one request and rejects invalid ranges', async () => {
    const doctor = await createDoctorSession();
    const from = isoDate(FUTURE_DATE);
    const to = isoDate(new Date(FUTURE_DATE.getTime() + DAY_MS));
    const range = await api(`/doctors/${doctor.doctorId}/availability?from=${from}&to=${to}`);
    assert.equal(range.status, 200, JSON.stringify(range.body));
    assert.equal(range.body.data.days.length, 2);
    assert.equal(range.body.data.days[0].date, from);
    assert.equal(range.body.data.days[1].date, to);

    const tooLong = await api(
      `/doctors/${doctor.doctorId}/availability?from=${from}&to=${isoDate(new Date(FUTURE_DATE.getTime() + 40 * DAY_MS))}`,
    );
    assert.equal(tooLong.status, 422);

    const reversed = await api(`/doctors/${doctor.doctorId}/availability?from=${to}&to=${from}`);
    assert.equal(reversed.status, 422);

    const past = await api(`/doctors/${doctor.doctorId}/availability?date=${isoDate(utcDay(-1))}`);
    assert.equal(past.status, 422);

    const both = await api(`/doctors/${doctor.doctorId}/availability?date=${from}&from=${from}&to=${to}`);
    assert.equal(both.status, 422);

    const missingOnly = await api(`/doctors/${doctor.doctorId}/availability?to=${to}`);
    assert.equal(missingOnly.status, 422);
  });

  test('validates doctor ID and rejects missing or inactive doctors', async () => {
    const badId = await api('/doctors/not-valid/availability');
    assert.equal(badId.status, 422);

    const missing = await api('/doctors/507f1f77bcf86cd799439011/availability');
    assert.equal(missing.status, 404);

    const inactive = await createDoctorSession({ isActive: false });
    const inactiveResult = await api(`/doctors/${inactive.doctorId}/availability?date=${isoDate(FUTURE_DATE)}`);
    assert.equal(inactiveResult.status, 404);
  });

  test('keeps the existing /slots route compatible and excludes past slots', async () => {
    const doctor = await createDoctorSession();
    const result = await api(`/doctors/${doctor.doctorId}/slots?date=${isoDate(FUTURE_DATE)}`);
    assert.equal(result.status, 200);
    assert.equal(result.body.data.summary.total, 4);
    assert.equal(result.body.data.slots[0].status, 'AVAILABLE');

    // Today's already-passed slots are not returned.
    const now = new Date();
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const doctorToday = await createDoctorSession({
      availability: [
        { dayOfWeek: today.getUTCDay(), startTime: '00:00', endTime: '23:59', slotDurationMinutes: 30, isActive: true },
      ],
    });
    const todayResult = await api(`/doctors/${doctorToday.doctorId}/availability?date=${isoDate(today)}`);
    assert.equal(todayResult.status, 200);
    for (const slot of todayResult.body.data.days[0].slots) {
      assert.ok(Date.parse(slot.startTime) > Date.now());
    }
  });
});

describe('GET /api/appointments/me - patient history', () => {
  test('returns only the authenticated patient appointments with doctor details and filters', async () => {
    const doctor = await createDoctorSession({ name: 'Dr. History One', specialty: 'Neurology' });
    const patient = await createPatientSession('history-owner');
    const other = await createPatientSession('history-other');
    const now = Date.now();

    const past = await createAppointment({
      doctorId: doctor.doctorId,
      patientId: patient.patientId,
      startTime: new Date(now - 3 * DAY_MS),
      endTime: new Date(now - 3 * DAY_MS + 30 * 60_000),
      status: 'COMPLETED',
    });
    const upcoming = await createAppointment({
      doctorId: doctor.doctorId,
      patientId: patient.patientId,
      startTime: atUtc(FUTURE_DATE, 10),
      endTime: atUtc(FUTURE_DATE, 10, 30),
      type: 'VIDEO',
      status: 'CONFIRMED',
    });
    const cancelled = await createAppointment({
      doctorId: doctor.doctorId,
      patientId: patient.patientId,
      startTime: atUtc(FUTURE_DATE, 9),
      endTime: atUtc(FUTURE_DATE, 9, 30),
      status: 'CANCELLED',
    });
    const otherAppointment = await createAppointment({
      doctorId: doctor.doctorId,
      patientId: other.patientId,
      startTime: atUtc(FUTURE_DATE, 9, 30),
      endTime: atUtc(FUTURE_DATE, 10),
    });

    const all = await api('/appointments/me?filter=all', { token: patient.token });
    assert.equal(all.status, 200, JSON.stringify(all.body));
    assert.deepEqual(
      all.body.data.appointments.map((item: { id: string }) => item.id).sort(),
      [String(past._id), String(upcoming._id), String(cancelled._id)].sort(),
    );
    assert.equal(all.body.data.appointments.some((item: { id: string }) => item.id === String(otherAppointment._id)), false);
    assert.equal(all.body.data.pagination.total, 3);
    assert.equal(all.body.data.policy.cutoffMinutes, 60);
    assert.deepEqual(all.body.data.summary, { total: 3, upcoming: 1, past: 1, cancelled: 1, completed: 1 });

    const upcomingResult = await api('/appointments/me?filter=upcoming', { token: patient.token });
    assert.equal(upcomingResult.status, 200);
    assert.equal(upcomingResult.body.data.appointments.length, 1);
    const view = upcomingResult.body.data.appointments[0];
    assert.equal(view.id, String(upcoming._id));
    assert.equal(view.reference, String(upcoming._id));
    assert.equal(view.status, 'CONFIRMED');
    assert.equal(view.type, 'VIDEO');
    assert.equal(view.canCancel, true);
    assert.equal(view.doctor.name, 'Dr. History One');
    assert.equal(view.doctor.specialty, 'Neurology');
    assert.equal(view.doctor.profileImageUrl, 'https://example.com/doctor.jpg');
    assert.equal(view.doctor.clinicLocation, 'Sunrise Heart Centre');
    assert.equal(view.doctor.fees, 750);
    assert.equal(JSON.stringify(all.body).includes(patient.email), false);
    assert.equal(JSON.stringify(all.body).includes(patient.contact), false);
    assert.equal(JSON.stringify(all.body).includes('passwordHash'), false);

    const pastResult = await api('/appointments/me?filter=past', { token: patient.token });
    assert.deepEqual(pastResult.body.data.appointments.map((item: { id: string }) => item.id), [String(past._id)]);
    const cancelledResult = await api('/appointments/me?filter=cancelled', { token: patient.token });
    assert.deepEqual(cancelledResult.body.data.appointments.map((item: { id: string }) => item.id), [String(cancelled._id)]);
    assert.equal(cancelledResult.body.data.appointments[0].canCancel, false);

    const ordered = await api('/appointments/me?filter=upcoming&sort=desc', { token: patient.token });
    assert.equal(ordered.body.data.appointments.length, 1);
    const allSorted = await api('/appointments/me?filter=all&sort=asc', { token: patient.token });
    const times = allSorted.body.data.appointments.map((item: { startTime: string }) => Date.parse(item.startTime));
    assert.deepEqual(times, [...times].sort((a, b) => a - b));

    const byType = await api('/appointments/me?filter=all&type=VIDEO', { token: patient.token });
    assert.deepEqual(byType.body.data.appointments.map((item: { id: string }) => item.id), [String(upcoming._id)]);
    const bySearch = await api('/appointments/me?filter=all&search=neurology', { token: patient.token });
    assert.equal(bySearch.body.data.appointments.length, 3);
    const noSearch = await api('/appointments/me?filter=all&search=cardiology', { token: patient.token });
    assert.equal(noSearch.body.data.appointments.length, 0);
  });

  test('upcoming appointments are returned chronologically and support pagination', async () => {
    const doctor = await createDoctorSession();
    const patient = await createPatientSession('paging');
    for (const hour of [10, 9, 9.5]) {
      const start = atUtc(FUTURE_DATE, Math.floor(hour), Math.round((hour % 1) * 60));
      await createAppointment({
        doctorId: doctor.doctorId,
        patientId: patient.patientId,
        startTime: start,
        endTime: new Date(start.getTime() + 30 * 60_000),
      });
    }
    const firstPage = await api('/appointments/me?filter=upcoming&limit=2&page=1', { token: patient.token });
    assert.equal(firstPage.status, 200, JSON.stringify(firstPage.body));
    assert.equal(firstPage.body.data.appointments.length, 2);
    const times = firstPage.body.data.appointments.map((item: { startTime: string }) => Date.parse(item.startTime));
    assert.ok(times[0] < times[1]);
    assert.equal(firstPage.body.data.pagination.total, 3);
    assert.equal(firstPage.body.data.pagination.totalPages, 2);
    assert.equal(firstPage.body.data.pagination.hasNextPage, true);

    const secondPage = await api('/appointments/me?filter=upcoming&limit=2&page=2', { token: patient.token });
    assert.equal(secondPage.body.data.appointments.length, 1);
    assert.equal(secondPage.body.data.pagination.hasPreviousPage, true);
  });

  test('rejects invalid IDs, filters, pagination and wrong roles', async () => {
    const patient = await createPatientSession();
    assert.equal((await api('/appointments/me')).status, 401);
    assert.equal((await api('/appointments/me?filter=unknown', { token: patient.token })).status, 422);
    assert.equal((await api('/appointments/me?limit=100', { token: patient.token })).status, 422);
    assert.equal((await api('/appointments/me?page=0', { token: patient.token })).status, 422);
    assert.equal((await api('/appointments/me?type=PHONE', { token: patient.token })).status, 422);

    const doctor = await createDoctorSession();
    assert.equal((await api('/appointments/me', { token: doctor.token })).status, 403);
    const adminToken = await createAdminToken();
    assert.equal((await api('/appointments/me', { token: adminToken })).status, 403);
  });
});

describe('PATCH /api/appointments/:id/cancel', () => {
  test('cancels an eligible appointment, keeps the record and releases the slot', async () => {
    const doctor = await createDoctorSession();
    const patient = await createPatientSession();
    const other = await createPatientSession();
    const appointment = await createAppointment({
      doctorId: doctor.doctorId,
      patientId: patient.patientId,
      startTime: atUtc(FUTURE_DATE, 9),
      endTime: atUtc(FUTURE_DATE, 9, 30),
    });

    const result = await cancelAppointmentApi(patient, String(appointment._id), {
      reason: 'OTHER',
      note: 'Transport problem',
    });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.data.appointment.status, 'CANCELLED');
    assert.equal(result.body.data.appointment.cancellationReason, 'OTHER');
    assert.equal(result.body.data.appointment.cancellationNote, 'Transport problem');
    assert.equal(result.body.data.appointment.canCancel, false);
    assert.equal(result.body.data.slotReleased, true);
    assert.equal(typeof result.body.data.waitlistOfferCreated, 'boolean');
    assert.equal(result.body.data.policy.cutoffMinutes, 60);

    const stored = await Appointment.findById(appointment._id).lean();
    assert.ok(stored, 'cancelled appointment must be kept for history');
    assert.equal(stored.status, 'CANCELLED');
    assert.ok(stored.cancelledAt instanceof Date);
    assert.equal(String(stored.cancelledBy), patient.userId);
    assert.equal(stored.cancellationReason, 'OTHER');
    assert.equal(stored.cancellationNote, 'Transport problem');

    const slots = await api(`/doctors/${doctor.doctorId}/availability?date=${isoDate(FUTURE_DATE)}`);
    const released = slots.body.data.days[0].slots.find(
      (slot: { startTime: string }) => slot.startTime === atUtc(FUTURE_DATE, 9).toISOString(),
    );
    assert.equal(released.status, 'AVAILABLE');

    // Another patient can now hold the released slot.
    const newHold = await api('/slots/hold', {
      method: 'POST',
      token: other.token,
      body: { doctorId: doctor.doctorId, startTime: atUtc(FUTURE_DATE, 9).toISOString() },
    });
    assert.equal(newHold.status, 201, JSON.stringify(newHold.body));
  });

  test('records an optional reason and rejects malformed bodies', async () => {
    const doctor = await createDoctorSession();
    const patient = await createPatientSession();

    const first = await createAppointment({ doctorId: doctor.doctorId, patientId: patient.patientId });
    const noReason = await cancelAppointmentApi(patient, String(first._id), {});
    assert.equal(noReason.status, 200, JSON.stringify(noReason.body));
    assert.equal(noReason.body.data.appointment.cancellationReason, null);
    assert.equal(noReason.body.data.appointment.cancellationNote, null);

    const second = await createAppointment({
      doctorId: doctor.doctorId,
      patientId: patient.patientId,
      startTime: atUtc(FUTURE_DATE, 9, 30),
      endTime: atUtc(FUTURE_DATE, 10),
    });
    const invalidReason = await cancelAppointmentApi(patient, String(second._id), { reason: 'BORED' });
    assert.equal(invalidReason.status, 422);
    assert.equal(invalidReason.body.errors[0].field, 'reason');

    const noteWithoutOther = await cancelAppointmentApi(patient, String(second._id), {
      reason: 'PERSONAL_REASONS',
      note: 'Not allowed here',
    });
    assert.equal(noteWithoutOther.status, 422);
    assert.equal(noteWithoutOther.body.errors[0].field, 'note');

    const longNote = await cancelAppointmentApi(patient, String(second._id), {
      reason: 'OTHER',
      note: 'x'.repeat(301),
    });
    assert.equal(longNote.status, 422);

    const extraField = await cancelAppointmentApi(patient, String(second._id), {
      reason: 'OTHER',
      status: 'COMPLETED',
    });
    assert.equal(extraField.status, 422);

    const stored = await Appointment.findById(second._id).lean();
    assert.equal(stored?.status, 'CONFIRMED', 'failed validation must not cancel the appointment');
  });

  test('validates appointment ID, existence and ownership', async () => {
    const doctor = await createDoctorSession();
    const owner = await createPatientSession();
    const other = await createPatientSession();
    const appointment = await createAppointment({ doctorId: doctor.doctorId, patientId: owner.patientId });

    const badId = await cancelAppointmentApi(owner, 'not-an-id');
    assert.equal(badId.status, 422);
    assert.equal(badId.body.errors[0].field, 'appointmentId');

    const missing = await cancelAppointmentApi(owner, '507f1f77bcf86cd799439011');
    assert.equal(missing.status, 404);

    const forbidden = await cancelAppointmentApi(other, String(appointment._id), { reason: 'FEELING_BETTER' });
    assert.equal(forbidden.status, 403);
    const stillConfirmed = await Appointment.findById(appointment._id).lean();
    assert.equal(stillConfirmed?.status, 'CONFIRMED');
    assert.equal(stillConfirmed?.cancelledAt ?? null, null);

    assert.equal((await api(`/appointments/${appointment._id}/cancel`, { method: 'PATCH', body: {} })).status, 401);
    const doctorToken = await login((await User.findById(doctor.userId).lean())!.email!);
    assert.equal(
      (await api(`/appointments/${appointment._id}/cancel`, { method: 'PATCH', token: doctorToken, body: {} })).status,
      403,
    );
    const adminToken = await createAdminToken();
    const asAdmin = await api(`/appointments/${appointment._id}/cancel`, {
      method: 'PATCH',
      token: adminToken,
      body: {},
    });
    assert.equal(asAdmin.status, 403);
  });

  test('rejects cancellation of already cancelled or completed appointments', async () => {
    const doctor = await createDoctorSession();
    const patient = await createPatientSession();

    const completed = await createAppointment({
      doctorId: doctor.doctorId,
      patientId: patient.patientId,
      startTime: atUtc(utcDay(10), 9),
      endTime: atUtc(utcDay(10), 9, 30),
      status: 'COMPLETED',
    });
    const completedResult = await cancelAppointmentApi(patient, String(completed._id));
    assert.equal(completedResult.status, 409);
    assert.match(completedResult.body.message, /completed/i);

    const noShow = await createAppointment({
      doctorId: doctor.doctorId,
      patientId: patient.patientId,
      startTime: atUtc(utcDay(10), 9, 30),
      endTime: atUtc(utcDay(10), 10),
      status: 'NO_SHOW',
    });
    assert.equal((await cancelAppointmentApi(patient, String(noShow._id))).status, 409);

    const active = await createAppointment({
      doctorId: doctor.doctorId,
      patientId: patient.patientId,
      startTime: atUtc(FUTURE_DATE, 9),
      endTime: atUtc(FUTURE_DATE, 9, 30),
    });
    const first = await cancelAppointmentApi(patient, String(active._id), { reason: 'SCHEDULE_CONFLICT' });
    assert.equal(first.status, 200);
    const second = await cancelAppointmentApi(patient, String(active._id), { reason: 'SCHEDULE_CONFLICT' });
    assert.equal(second.status, 409);
    assert.match(second.body.message, /already cancelled/i);
    const stored = await Appointment.findById(active._id).lean();
    assert.equal(stored?.status, 'CANCELLED');
    assert.equal(stored?.cancellationReason, 'SCHEDULE_CONFLICT');
  });

  test('enforces the configurable cancellation cutoff using server time', async () => {
    const doctor = await createDoctorSession();
    const patient = await createPatientSession();

    const tooSoon = await createAppointment({
      doctorId: doctor.doctorId,
      patientId: patient.patientId,
      startTime: new Date(Date.now() + 30 * 60_000),
      endTime: new Date(Date.now() + 60 * 60_000),
    });
    const blocked = await cancelAppointmentApi(patient, String(tooSoon._id));
    assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
    assert.match(blocked.body.message, /less than 60 minutes/i);
    assert.equal((await Appointment.findById(tooSoon._id).lean())?.status, 'CONFIRMED');

    const justEnough = await createAppointment({
      doctorId: doctor.doctorId,
      patientId: patient.patientId,
      startTime: new Date(Date.now() + 90 * 60_000),
      endTime: new Date(Date.now() + 120 * 60_000),
    });
    const allowed = await cancelAppointmentApi(patient, String(justEnough._id));
    assert.equal(allowed.status, 200, JSON.stringify(allowed.body));

    const started = await createAppointment({
      doctorId: doctor.doctorId,
      patientId: patient.patientId,
      startTime: new Date(Date.now() - 5 * 60_000),
      endTime: new Date(Date.now() + 25 * 60_000),
    });
    const startedResult = await cancelAppointmentApi(patient, String(started._id));
    assert.equal(startedResult.status, 409);
    assert.match(startedResult.body.message, /started|cannot be cancelled/i);
  });

  test('concurrent cancellation attempts do not corrupt state', async () => {
    const doctor = await createDoctorSession();
    const patient = await createPatientSession();
    const appointment = await createAppointment({ doctorId: doctor.doctorId, patientId: patient.patientId });

    const [a, b] = await Promise.all([
      cancelAppointmentApi(patient, String(appointment._id), { reason: 'PERSONAL_REASONS' }),
      cancelAppointmentApi(patient, String(appointment._id), { reason: 'SCHEDULE_CONFLICT' }),
    ]);
    const statuses = [a.status, b.status].sort((x, y) => x - y);
    assert.deepEqual(statuses, [200, 409]);
    const stored = await Appointment.findById(appointment._id).lean();
    assert.equal(stored?.status, 'CANCELLED');
    assert.ok(stored?.cancelledAt instanceof Date);
    assert.equal(await Appointment.countDocuments({ _id: appointment._id }), 1);
  });
});

describe('Waitlist integration with cancellation', () => {
  test('offers a cancelled slot to one eligible patient without auto-confirming', async () => {
    const doctor = await createDoctorSession();
    const owner = await createPatientSession('cancel-owner');
    const p1 = await createPatientSession('wait-p1');
    const p2 = await createPatientSession('wait-p2');
    const p3 = await createPatientSession('wait-p3');
    const date = isoDate(FUTURE_DATE);

    for (const patient of [p1, p2, p3]) {
      const joined = await api('/waitlist', {
        method: 'POST',
        token: patient.token,
        body: { doctorId: doctor.doctorId, date },
      });
      assert.equal(joined.status, 201, JSON.stringify(joined.body));
    }
    // p2 has higher priority; p1 must win over p3 by creation order.
    await Waitlist.updateOne({ patientId: p2.patientId, doctorId: doctor.doctorId }, { $set: { priority: 5 } });

    const appointment = await createAppointment({
      doctorId: doctor.doctorId,
      patientId: owner.patientId,
      startTime: atUtc(FUTURE_DATE, 9),
      endTime: atUtc(FUTURE_DATE, 9, 30),
    });
    const before = Date.now();
    const cancelled = await cancelAppointmentApi(owner, String(appointment._id), { reason: 'SCHEDULE_CONFLICT' });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal(cancelled.body.data.waitlistOfferCreated, true);
    assert.equal(JSON.stringify(cancelled.body).includes(p2.patientId), false);
    assert.equal(JSON.stringify(cancelled.body).includes(p2.name), false);

    const entries = await Waitlist.find({ doctorId: doctor.doctorId }).lean();
    const byPatient = new Map(entries.map((entry) => [String(entry.patientId), entry]));
    const offered = byPatient.get(p2.patientId)!;
    assert.equal(offered.status, 'NOTIFIED');
    assert.equal(offered.offeredSlotStart?.toISOString(), atUtc(FUTURE_DATE, 9).toISOString());
    assert.equal(offered.offeredSlotEnd?.toISOString(), atUtc(FUTURE_DATE, 9, 30).toISOString());
    assert.ok(offered.notifiedAt instanceof Date);
    assert.ok(offered.processedAt instanceof Date);
    assert.ok(offered.offerExpiresAt instanceof Date);
    const windowMinutes = (offered.offerExpiresAt!.getTime() - before) / 60_000;
    assert.ok(windowMinutes > 29 && windowMinutes <= 31, 'offer window must use configured minutes');
    assert.equal(byPatient.get(p1.patientId)?.status, 'WAITING');
    assert.equal(byPatient.get(p3.patientId)?.status, 'WAITING');

    // No automatic appointment and no automatic hold were created.
    assert.equal(await Appointment.countDocuments({ status: { $in: ['PENDING', 'CONFIRMED'] } }), 0);
    assert.equal(await SlotHold.countDocuments({}), 0);

    const mine = await api('/waitlist/me', { token: p2.token });
    assert.equal(mine.status, 200);
    const offer = mine.body.data.entries.find((entry: { status: string }) => entry.status === 'NOTIFIED');
    assert.ok(offer);
    assert.equal(offer.offerStartTime, atUtc(FUTURE_DATE, 9).toISOString());
    assert.equal(offer.offerExpiresAt, offered.offerExpiresAt!.toISOString());
    assert.equal(offer.doctor.name, doctor.name);
    assert.equal(mine.body.data.offerWindowMinutes, 30);

    // Calling processing again or concurrently cannot create a second offer.
    const duplicate = await processReleasedSlot(doctor.doctorId, atUtc(FUTURE_DATE, 9), atUtc(FUTURE_DATE, 9, 30));
    assert.equal(duplicate, null);
    assert.equal(await Waitlist.countDocuments({ status: 'NOTIFIED', doctorId: doctor.doctorId }), 1);
  });

  test('declining an offer passes it to the next patient in priority and creation order', async () => {
    const doctor = await createDoctorSession();
    const owner = await createPatientSession();
    const p1 = await createPatientSession('decline-p1');
    const p2 = await createPatientSession('decline-p2');
    const p3 = await createPatientSession('decline-p3');
    const date = isoDate(FUTURE_DATE);

    for (const patient of [p1, p2, p3]) {
      const joined = await api('/waitlist', {
        method: 'POST',
        token: patient.token,
        body: { doctorId: doctor.doctorId, date },
      });
      assert.equal(joined.status, 201);
    }
    await Waitlist.updateOne({ patientId: p2.patientId, doctorId: doctor.doctorId }, { $set: { priority: 5 } });
    const appointment = await createAppointment({ doctorId: doctor.doctorId, patientId: owner.patientId });
    await cancelAppointmentApi(owner, String(appointment._id));

    const p2Entry = await Waitlist.findOne({ patientId: p2.patientId }).lean();
    assert.equal(p2Entry?.status, 'NOTIFIED');

    const foreignDecline = await api(`/waitlist/entries/${p2Entry!._id}/decline`, {
      method: 'PATCH',
      token: p1.token,
    });
    assert.equal(foreignDecline.status, 403);

    const declined = await api(`/waitlist/entries/${p2Entry!._id}/decline`, {
      method: 'PATCH',
      token: p2.token,
    });
    assert.equal(declined.status, 200, JSON.stringify(declined.body));
    assert.equal(declined.body.data.entry.status, 'CANCELLED');
    assert.ok(declined.body.data.entry.processedAt);

    const entries = await Waitlist.find({ doctorId: doctor.doctorId }).lean();
    const byPatient = new Map(entries.map((entry) => [String(entry.patientId), entry]));
    assert.equal(byPatient.get(p2.patientId)?.status, 'CANCELLED');
    assert.equal(byPatient.get(p1.patientId)?.status, 'NOTIFIED');
    assert.equal(byPatient.get(p3.patientId)?.status, 'WAITING');
    assert.equal(await Waitlist.countDocuments({ status: 'NOTIFIED', doctorId: doctor.doctorId }), 1);

    // Repeating the decline is safe and does not create another offer.
    const repeat = await api(`/waitlist/entries/${p2Entry!._id}/decline`, {
      method: 'PATCH',
      token: p2.token,
    });
    assert.equal(repeat.status, 200);
    assert.equal(await Waitlist.countDocuments({ status: 'NOTIFIED', doctorId: doctor.doctorId }), 1);
  });

  test('expired offers are closed and passed to the next eligible patient', async () => {
    const doctor = await createDoctorSession();
    const owner = await createPatientSession();
    const p1 = await createPatientSession('expire-p1');
    const p2 = await createPatientSession('expire-p2');
    const p3 = await createPatientSession('expire-p3');
    const date = isoDate(FUTURE_DATE);

    for (const patient of [p1, p2, p3]) {
      assert.equal(
        (
          await api('/waitlist', {
            method: 'POST',
            token: patient.token,
            body: { doctorId: doctor.doctorId, date },
          })
        ).status,
        201,
      );
    }
    await Waitlist.updateOne({ patientId: p2.patientId, doctorId: doctor.doctorId }, { $set: { priority: 5 } });
    const appointment = await createAppointment({ doctorId: doctor.doctorId, patientId: owner.patientId });
    await cancelAppointmentApi(owner, String(appointment._id));

    const p2Entry = await Waitlist.findOne({ patientId: p2.patientId }).lean();
    assert.equal(p2Entry?.status, 'NOTIFIED');
    await Waitlist.updateOne({ _id: p2Entry!._id }, { $set: { offerExpiresAt: new Date(Date.now() - 60_000) } });

    // Listing waitlist entries triggers expiry processing.
    const mine = await api('/waitlist/me', { token: p3.token });
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    const entries = await Waitlist.find({ doctorId: doctor.doctorId }).lean();
    const byPatient = new Map(entries.map((entry) => [String(entry.patientId), entry]));
    const expired = byPatient.get(p2.patientId)!;
    assert.equal(expired.status, 'EXPIRED');
    assert.ok(expired.processedAt instanceof Date);
    assert.equal(byPatient.get(p1.patientId)?.status, 'NOTIFIED');
    assert.equal(byPatient.get(p3.patientId)?.status, 'WAITING');

    const p1Entry = byPatient.get(p1.patientId)!;
    assert.equal(p1Entry.offeredSlotStart?.toISOString(), atUtc(FUTURE_DATE, 9).toISOString());
    assert.equal(await Waitlist.countDocuments({ status: 'NOTIFIED', doctorId: doctor.doctorId }), 1);
  });

  test('declining an already expired offer returns 409 and advances the queue', async () => {
    const doctor = await createDoctorSession();
    const owner = await createPatientSession();
    const p1 = await createPatientSession();
    const p2 = await createPatientSession();
    const date = isoDate(FUTURE_DATE);
    for (const patient of [p1, p2]) {
      await api('/waitlist', { method: 'POST', token: patient.token, body: { doctorId: doctor.doctorId, date } });
    }
    const appointment = await createAppointment({ doctorId: doctor.doctorId, patientId: owner.patientId });
    await cancelAppointmentApi(owner, String(appointment._id));

    const first = await Waitlist.findOne({ doctorId: doctor.doctorId, status: 'NOTIFIED' }).lean();
    assert.ok(first);
    await Waitlist.updateOne({ _id: first._id }, { $set: { offerExpiresAt: new Date(Date.now() - 60_000) } });
    const ownerSession =
      String(first.patientId) === p1.patientId ? p1 : p2;
    const otherSession = ownerSession === p1 ? p2 : p1;

    const result = await api(`/waitlist/entries/${first._id}/decline`, {
      method: 'PATCH',
      token: ownerSession.token,
    });
    assert.equal(result.status, 409);
    assert.match(result.body.message, /expired/i);
    const expired = await Waitlist.findById(first._id).lean();
    assert.equal(expired?.status, 'EXPIRED');
    const next = await Waitlist.findOne({ doctorId: doctor.doctorId, status: 'NOTIFIED' }).lean();
    assert.ok(next);
    assert.equal(String(next.patientId), otherSession.patientId);
  });

  test('accepting an offer uses the existing hold and booking workflow and marks the entry BOOKED', async () => {
    const doctor = await createDoctorSession();
    const owner = await createPatientSession();
    const waiting = await createPatientSession('accept-p');
    const date = isoDate(FUTURE_DATE);
    await api('/waitlist', { method: 'POST', token: waiting.token, body: { doctorId: doctor.doctorId, date } });

    const appointment = await createAppointment({ doctorId: doctor.doctorId, patientId: owner.patientId });
    const cancelled = await cancelAppointmentApi(owner, String(appointment._id));
    assert.equal(cancelled.body.data.waitlistOfferCreated, true);

    const booked = await holdAndBook(waiting, doctor.doctorId, atUtc(FUTURE_DATE, 9));
    assert.equal(booked.status, 201, JSON.stringify(booked.body));
    assert.equal(booked.body.data.appointment.status, 'CONFIRMED');

    const entry = await Waitlist.findOne({ patientId: waiting.patientId, doctorId: doctor.doctorId }).lean();
    assert.equal(entry?.status, 'BOOKED');
    assert.ok(entry?.processedAt instanceof Date);

    const slots = await api(`/doctors/${doctor.doctorId}/availability?date=${date}`);
    const slot = slots.body.data.days[0].slots.find(
      (item: { startTime: string }) => item.startTime === atUtc(FUTURE_DATE, 9).toISOString(),
    );
    assert.equal(slot.status, 'BOOKED');
  });

  test('waitlist join validates input, prevents duplicates and requires a patient', async () => {
    const doctor = await createDoctorSession();
    const patient = await createPatientSession();
    const date = isoDate(FUTURE_DATE);

    const joined = await api('/waitlist', {
      method: 'POST',
      token: patient.token,
      body: { doctorId: doctor.doctorId, date },
    });
    assert.equal(joined.status, 201);
    assert.equal(joined.body.data.entry.status, 'WAITING');
    assert.equal(joined.body.data.entry.doctor.name, doctor.name);

    const duplicate = await api('/waitlist', {
      method: 'POST',
      token: patient.token,
      body: { doctorId: doctor.doctorId, date },
    });
    assert.equal(duplicate.status, 409);
    assert.match(duplicate.body.message, /already on the waitlist/i);
    assert.equal(await Waitlist.countDocuments({}), 1);

    assert.equal(
      (await api('/waitlist', { method: 'POST', token: patient.token, body: { doctorId: 'bad', date } })).status,
      422,
    );
    assert.equal(
      (
        await api('/waitlist', {
          method: 'POST',
          token: patient.token,
          body: { doctorId: doctor.doctorId, date: '2026-02-30' },
        })
      ).status,
      422,
    );
    assert.equal(
      (
        await api('/waitlist', {
          method: 'POST',
          token: patient.token,
          body: { doctorId: doctor.doctorId, date: isoDate(utcDay(-1)) },
        })
      ).status,
      422,
    );
    assert.equal(
      (
        await api('/waitlist', {
          method: 'POST',
          token: patient.token,
          body: { doctorId: doctor.doctorId, date, extra: true },
        })
      ).status,
      422,
    );
    assert.equal(
      (await api('/waitlist', { method: 'POST', body: { doctorId: doctor.doctorId, date } })).status,
      401,
    );
    const doctorToken = await login((await User.findById(doctor.userId).lean())!.email!);
    assert.equal(
      (await api('/waitlist', { method: 'POST', token: doctorToken, body: { doctorId: doctor.doctorId, date } }))
        .status,
      403,
    );
    assert.equal((await api('/waitlist/me')).status, 401);
    assert.equal((await api('/waitlist/me', { token: doctorToken })).status, 403);
  });
});

describe('GET /api/doctor/appointments - doctor schedule', () => {
  test('returns only the authenticated doctor appointments with patient display names', async () => {
    const doctorA = await createDoctorSession({ name: 'Dr. Alpha' });
    const doctorB = await createDoctorSession({ name: 'Dr. Beta' });
    const patient = await createPatientSession('doctor-schedule');
    const other = await createPatientSession('doctor-other');
    const now = Date.now();

    const upcoming = await createAppointment({
      doctorId: doctorA.doctorId,
      patientId: patient.patientId,
      startTime: atUtc(FUTURE_DATE, 10),
      endTime: atUtc(FUTURE_DATE, 10, 30),
      type: 'VIDEO',
    });
    const past = await createAppointment({
      doctorId: doctorA.doctorId,
      patientId: patient.patientId,
      startTime: new Date(now - 2 * DAY_MS),
      endTime: new Date(now - 2 * DAY_MS + 30 * 60_000),
      status: 'COMPLETED',
    });
    const cancelled = await createAppointment({
      doctorId: doctorA.doctorId,
      patientId: patient.patientId,
      startTime: atUtc(FUTURE_DATE, 9),
      endTime: atUtc(FUTURE_DATE, 9, 30),
      status: 'CANCELLED',
    });
    const otherDoctorAppointment = await createAppointment({
      doctorId: doctorB.doctorId,
      patientId: other.patientId,
      startTime: atUtc(FUTURE_DATE, 9),
      endTime: atUtc(FUTURE_DATE, 9, 30),
    });

    const all = await api('/doctor/appointments?filter=all', { token: doctorA.token });
    assert.equal(all.status, 200, JSON.stringify(all.body));
    const ids = all.body.data.appointments.map((item: { id: string }) => item.id);
    assert.deepEqual(ids.sort(), [String(upcoming._id), String(past._id), String(cancelled._id)].sort());
    assert.equal(ids.includes(String(otherDoctorAppointment._id)), false);
    assert.equal(all.body.data.appointments[0].doctorId, doctorA.doctorId);
    const upcomingView = all.body.data.appointments.find((item: { id: string }) => item.id === String(upcoming._id));
    assert.equal(upcomingView.patient.name, patient.name);
    assert.equal(upcomingView.reference, String(upcoming._id));
    assert.equal(JSON.stringify(all.body).includes(patient.email), false);
    assert.equal(JSON.stringify(all.body).includes(patient.contact), false);
    assert.equal(JSON.stringify(all.body).includes('passwordHash'), false);
    assert.deepEqual(all.body.data.summary, {
      total: 3,
      today: 0,
      upcoming: 1,
      past: 1,
      completed: 1,
      cancelled: 1,
    });

    const upcomingResult = await api('/doctor/appointments?filter=upcoming', { token: doctorA.token });
    assert.deepEqual(upcomingResult.body.data.appointments.map((item: { id: string }) => item.id), [String(upcoming._id)]);
    const pastResult = await api('/doctor/appointments?filter=past', { token: doctorA.token });
    assert.deepEqual(pastResult.body.data.appointments.map((item: { id: string }) => item.id), [String(past._id)]);
    const cancelledResult = await api('/doctor/appointments?filter=cancelled', { token: doctorA.token });
    assert.deepEqual(
      cancelledResult.body.data.appointments.map((item: { id: string }) => item.id),
      [String(cancelled._id)],
    );

    const dateOnly = await api(`/doctor/appointments?filter=all&dateFrom=${isoDate(FUTURE_DATE)}&dateTo=${isoDate(FUTURE_DATE)}`, {
      token: doctorA.token,
    });
    assert.equal(dateOnly.body.data.appointments.every((item: { startTime: string }) => item.startTime.startsWith(isoDate(FUTURE_DATE))), true);
    assert.equal(dateOnly.body.data.appointments.length, 2);

    // Doctor B sees only its own appointment.
    const doctorBResult = await api('/doctor/appointments?filter=all', { token: doctorB.token });
    assert.deepEqual(
      doctorBResult.body.data.appointments.map((item: { id: string }) => item.id),
      [String(otherDoctorAppointment._id)],
    );
  });

  test('supports today filter, sorting, pagination and role restrictions', async () => {
    const doctor = await createDoctorSession();
    const patient = await createPatientSession();
    const today = utcDay(0);
    const now = new Date();
    // Use a time later today when possible; if the day is nearly over, still expect the filter query to succeed.
    const laterToday = new Date(Math.min(atUtc(today, 23, 30).getTime(), now.getTime() + 30 * 60_000));
    const appointmentToday = await createAppointment({
      doctorId: doctor.doctorId,
      patientId: patient.patientId,
      startTime: laterToday,
      endTime: new Date(laterToday.getTime() + 30 * 60_000),
      status: 'CONFIRMED',
    });
    const todayResult = await api('/doctor/appointments?filter=today', { token: doctor.token });
    assert.equal(todayResult.status, 200);
    assert.ok(todayResult.body.data.appointments.some((item: { id: string }) => item.id === String(appointmentToday._id)));

    const patientToken = patient.token;
    assert.equal((await api('/doctor/appointments?filter=all', { token: patientToken })).status, 403);
    const adminToken = await createAdminToken();
    assert.equal((await api('/doctor/appointments?filter=all', { token: adminToken })).status, 403);
    assert.equal((await api('/doctor/appointments?filter=all')).status, 401);
    assert.equal((await api('/doctor/appointments?filter=unknown', { token: doctor.token })).status, 422);
    assert.equal((await api('/doctor/appointments?limit=500', { token: doctor.token })).status, 422);
    assert.equal(
      (await api(`/doctor/appointments?dateFrom=${isoDate(FUTURE_DATE)}&dateTo=${isoDate(utcDay(1))}`, { token: doctor.token })).status,
      422,
    );
  });
});

describe('GET /api/admin/appointments - admin management', () => {
  test('returns all doctors appointments with filters, search, sorting and pagination', async () => {
    const doctorA = await createDoctorSession({ name: 'Dr. Admin Alpha', specialty: 'Cardiology' });
    const doctorB = await createDoctorSession({ name: 'Dr. Admin Beta', specialty: 'Dermatology' });
    const p1 = await createPatientSession('admin-p1');
    const p2 = await createPatientSession('admin-p2');
    const adminToken = await createAdminToken();

    const a1 = await createAppointment({
      doctorId: doctorA.doctorId,
      patientId: p1.patientId,
      startTime: atUtc(FUTURE_DATE, 9),
      endTime: atUtc(FUTURE_DATE, 9, 30),
      type: 'IN_PERSON',
      status: 'CONFIRMED',
    });
    const a2 = await createAppointment({
      doctorId: doctorB.doctorId,
      patientId: p2.patientId,
      startTime: atUtc(FUTURE_DATE, 9, 30),
      endTime: atUtc(FUTURE_DATE, 10),
      type: 'VIDEO',
      status: 'CANCELLED',
    });
    const a3 = await createAppointment({
      doctorId: doctorA.doctorId,
      patientId: p2.patientId,
      startTime: new Date(Date.now() - 2 * DAY_MS),
      endTime: new Date(Date.now() - 2 * DAY_MS + 30 * 60_000),
      status: 'COMPLETED',
    });

    const all = await api('/admin/appointments', { token: adminToken });
    assert.equal(all.status, 200, JSON.stringify(all.body));
    assert.equal(all.body.data.appointments.length, 3);
    assert.equal(all.body.data.pagination.total, 3);
    assert.equal(all.body.data.summary.total, 3);
    assert.equal(all.body.data.summary.confirmed, 1);
    assert.equal(all.body.data.summary.cancelled, 1);
    assert.equal(all.body.data.summary.completed, 1);
    const row = all.body.data.appointments.find((item: { id: string }) => item.id === String(a1._id));
    assert.equal(row.doctor.name, 'Dr. Admin Alpha');
    assert.equal(row.doctor.specialty, 'Cardiology');
    assert.equal(row.patient.name, p1.name);
    assert.equal(row.reference, String(a1._id));
    assert.equal(JSON.stringify(all.body).includes(p1.email), false);
    assert.equal(JSON.stringify(all.body).includes(p1.contact), false);
    assert.equal(JSON.stringify(all.body).includes('passwordHash'), false);

    const byStatus = await api('/admin/appointments?status=CANCELLED', { token: adminToken });
    assert.deepEqual(byStatus.body.data.appointments.map((item: { id: string }) => item.id), [String(a2._id)]);
    const byType = await api('/admin/appointments?type=VIDEO', { token: adminToken });
    assert.deepEqual(byType.body.data.appointments.map((item: { id: string }) => item.id), [String(a2._id)]);
    const byDoctor = await api(`/admin/appointments?doctorId=${doctorB.doctorId}`, { token: adminToken });
    assert.deepEqual(byDoctor.body.data.appointments.map((item: { id: string }) => item.id), [String(a2._id)]);
    const byPatient = await api(`/admin/appointments?patientId=${p2.patientId}`, { token: adminToken });
    assert.deepEqual(
      byPatient.body.data.appointments.map((item: { id: string }) => item.id).sort(),
      [String(a2._id), String(a3._id)].sort(),
    );
    const bySpecialty = await api('/admin/appointments?specialty=Dermatology', { token: adminToken });
    assert.deepEqual(bySpecialty.body.data.appointments.map((item: { id: string }) => item.id), [String(a2._id)]);
    const byDate = await api(`/admin/appointments?dateFrom=${isoDate(FUTURE_DATE)}&dateTo=${isoDate(FUTURE_DATE)}`, {
      token: adminToken,
    });
    assert.equal(byDate.body.data.appointments.length, 2);
    const byDoctorName = await api('/admin/appointments?search=Admin%20Alpha', { token: adminToken });
    assert.deepEqual(byDoctorName.body.data.appointments.map((item: { id: string }) => item.id), [String(a1._id), String(a3._id)]);
    const byPatientName = await api(`/admin/appointments?search=${encodeURIComponent(p2.name)}`, { token: adminToken });
    assert.equal(byPatientName.body.data.appointments.length, 2);
    const byReference = await api(`/admin/appointments?search=${a1._id}`, { token: adminToken });
    assert.deepEqual(byReference.body.data.appointments.map((item: { id: string }) => item.id), [String(a1._id)]);

    const ascending = await api('/admin/appointments?sortBy=startTime&sortOrder=asc', { token: adminToken });
    const times = ascending.body.data.appointments.map((item: { startTime: string }) => Date.parse(item.startTime));
    assert.deepEqual(times, [...times].sort((x: number, y: number) => x - y));

    const page1 = await api('/admin/appointments?limit=2&page=1&sortBy=startTime&sortOrder=asc', { token: adminToken });
    assert.equal(page1.body.data.appointments.length, 2);
    assert.equal(page1.body.data.pagination.totalPages, 2);
    assert.equal(page1.body.data.pagination.hasNextPage, true);
    const page2 = await api('/admin/appointments?limit=2&page=2&sortBy=startTime&sortOrder=asc', { token: adminToken });
    assert.equal(page2.body.data.appointments.length, 1);
    assert.equal(page2.body.data.pagination.hasPreviousPage, true);
    // Summary always describes the whole platform, not just the filtered page.
    assert.equal(page2.body.data.summary.total, 3);
  });

  test('rejects non-admin roles and invalid filters', async () => {
    const adminToken = await createAdminToken();
    const patient = await createPatientSession();
    const doctor = await createDoctorSession();
    assert.equal((await api('/admin/appointments')).status, 401);
    assert.equal((await api('/admin/appointments', { token: patient.token })).status, 403);
    assert.equal((await api('/admin/appointments', { token: doctor.token })).status, 403);

    for (const query of [
      'status=UNKNOWN',
      'type=PHONE',
      'doctorId=not-an-id',
      'patientId=bad',
      'page=0',
      'limit=100',
      'sortBy=passwordHash',
      `dateFrom=${isoDate(FUTURE_DATE)}&dateTo=${isoDate(utcDay(1))}`,
    ]) {
      const result = await api(`/admin/appointments?${query}`, { token: adminToken });
      assert.equal(result.status, 422, `query ${query} must be rejected`);
    }
  });
});
