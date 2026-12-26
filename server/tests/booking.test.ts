import { after, before, beforeEach, describe, test } from 'node:test';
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
process.env.SLOT_HOLD_RATE_LIMIT_MAX = '100000';
process.env.APPOINTMENT_RATE_LIMIT_MAX = '100000';

const { default: mongoose } = await import('mongoose');
const { createApp } = await import('../src/app.js');
const { Appointment, Doctor, SlotHold, User } = await import('../src/models/index.js');
const { hashPassword } = await import('../src/utils/password.js');
const { useTestDatabase } = await import('./helpers/testDatabase.js');
const { uniqueEmail } = await import('./helpers/fixtures.js');

useTestDatabase();

const PASSWORD = 'Secret123';
const AUTH_COOKIE = 'mc_auth';
const CSRF_COOKIE = 'mc_csrf';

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

const FUTURE_DATE = utcDay(14);
const FUTURE_WEEKDAY = FUTURE_DATE.getUTCDay();

function atUtc(date: Date, hours: number, minutes = 0): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hours, minutes));
}

function defaultAvailability() {
  return [
    { dayOfWeek: FUTURE_WEEKDAY, startTime: '09:00', endTime: '11:00', slotDurationMinutes: 30, isActive: true },
  ];
}

async function seedDoctor(overrides: Record<string, unknown> = {}) {
  const user = await User.create({
    name: 'Dr. Book Test',
    email: uniqueEmail('book-doctor'),
    role: 'DOCTOR',
    isActive: overrides.isActive ?? true,
  });
  const doctor = await Doctor.create({
    userId: user._id,
    specialty: overrides.specialty ?? 'Cardiology',
    experience: 10,
    fees: 700,
    availability: overrides.availability ?? defaultAvailability(),
  });
  return { user, doctor };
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

interface PatientSession {
  token: string;
  userId: string;
  patientId: string;
  name: string;
  email: string;
  contact: string;
}

async function registerUser(input: Record<string, unknown>): Promise<ApiResult> {
  return api('/auth/register', { method: 'POST', body: input });
}

async function login(email: string): Promise<ApiResult> {
  return api('/auth/login', { method: 'POST', body: { email, password: PASSWORD } });
}

let patientCounter = 0;
async function createPatientSession(): Promise<PatientSession> {
  patientCounter += 1;
  const name = `Patient ${patientCounter}`;
  const contact = '+91 98765 43210';
  const email = uniqueEmail(`book-patient-${patientCounter}`);
  const registered = await registerUser({
    name,
    email,
    contact,
    password: PASSWORD,
    confirmPassword: PASSWORD,
    role: 'PATIENT',
    termsAccepted: true,
  });
  assert.equal(registered.status, 201);
  const session = await login(email);
  assert.equal(session.status, 200);
  return {
    token: cookieValue(session.setCookies, AUTH_COOKIE)!,
    userId: registered.body.data.user.id,
    patientId: registered.body.data.profile.id,
    name,
    email,
    contact,
  };
}

async function createDoctorToken(): Promise<string> {
  const email = uniqueEmail('book-doctor-session');
  const registered = await registerUser({
    name: 'Dr. Session',
    email,
    contact: '+91 98765 43210',
    password: PASSWORD,
    confirmPassword: PASSWORD,
    role: 'DOCTOR',
    specialty: 'Cardiology',
    experience: 8,
    fees: 500,
    termsAccepted: true,
  });
  assert.equal(registered.status, 201);
  const session = await login(email);
  return cookieValue(session.setCookies, AUTH_COOKIE)!;
}

async function createAdminToken(): Promise<string> {
  const email = uniqueEmail('book-admin');
  await User.create({
    name: 'Hospital Admin',
    email,
    role: 'ADMIN',
    passwordHash: await hashPassword(PASSWORD),
    tokenVersion: 0,
  });
  const session = await login(email);
  assert.equal(session.status, 200);
  return cookieValue(session.setCookies, AUTH_COOKIE)!;
}

function holdBody(doctorId: unknown, start: Date) {
  return { doctorId: String(doctorId), startTime: start.toISOString() };
}

async function createHold(session: PatientSession, doctorId: unknown, start: Date): Promise<ApiResult> {
  return api('/slots/hold', { method: 'POST', token: session.token, body: holdBody(doctorId, start) });
}

interface BookOptions {
  type?: string;
  key?: string;
  doctorId?: string;
  appointmentDate?: string;
  patient?: unknown;
  omit?: string[];
  extra?: Record<string, unknown>;
}

async function book(session: PatientSession, holdId: string, options: BookOptions = {}): Promise<ApiResult> {
  const hold = mongoose.isValidObjectId(holdId) ? await SlotHold.findById(holdId).lean() : null;
  const start = hold?.startTime ?? new Date();
  const body: Record<string, unknown> = {
    holdId,
    doctorId: options.doctorId ?? (hold ? String(hold.doctorId) : '507f1f77bcf86cd799439011'),
    appointmentDate: options.appointmentDate ?? start.toISOString().slice(0, 10),
    type: options.type ?? 'IN_PERSON',
    patient:
      options.patient ?? { name: session.name, email: session.email, contact: session.contact },
    ...(options.extra ?? {}),
  };
  for (const key of options.omit ?? []) delete body[key];
  return api('/appointments', {
    method: 'POST',
    token: session.token,
    body,
    headers: options.key ? { 'Idempotency-Key': options.key } : {},
  });
}

async function expireHoldDocument(holdId: string): Promise<void> {
  // Simulate a hold whose time has passed while its document is still stored
  // (the TTL monitor runs asynchronously).
  await SlotHold.collection.updateOne({ _id: new mongoose.Types.ObjectId(holdId) }, [
    { $set: { lockedUntil: new Date(Date.now() - 60_000) } },
  ]);
}

describe('POST /api/slots/hold - authentication, roles and validation', () => {
  test('an authenticated patient can create a hold for an open slot', async () => {
    const { doctor } = await seedDoctor();
    const patient = await createPatientSession();
    const start = atUtc(FUTURE_DATE, 9);

    const result = await createHold(patient, doctor._id, start);
    assert.equal(result.status, 201, JSON.stringify(result.body));
    assert.equal(result.body.success, true);
    assert.equal(result.body.data.hold.status, 'ACTIVE');
    assert.equal(result.body.data.hold.doctorId, String(doctor._id));
    assert.equal(result.body.data.hold.startTime, start.toISOString());
    assert.equal(result.body.data.hold.endTime, atUtc(FUTURE_DATE, 9, 30).toISOString());

    const lockedUntilMs = Date.parse(result.body.data.hold.lockedUntil);
    const remainingMinutes = (lockedUntilMs - Date.now()) / 60_000;
    assert.ok(remainingMinutes > 4.5 && remainingMinutes <= 5.1, 'hold must last about five minutes');

    const stored = await SlotHold.findById(result.body.data.hold.id).lean();
    assert.ok(stored);
    assert.equal(stored.active, true);
    assert.equal(String(stored.patientId), patient.patientId);
    assert.equal(String(stored.doctorId), String(doctor._id));
    assert.equal(JSON.stringify(result.body).includes('passwordHash'), false);
    assert.equal(JSON.stringify(result.body).includes(patient.email), false);
  });

  test('unauthenticated users receive 401', async () => {
    const { doctor } = await seedDoctor();
    const result = await api('/slots/hold', {
      method: 'POST',
      body: holdBody(doctor._id, atUtc(FUTURE_DATE, 9)),
    });
    assert.equal(result.status, 401);
    assert.equal(await SlotHold.countDocuments({}), 0);
  });

  test('a doctor cannot create a patient hold', async () => {
    const { doctor } = await seedDoctor();
    const token = await createDoctorToken();
    const result = await api('/slots/hold', {
      method: 'POST',
      token,
      body: holdBody(doctor._id, atUtc(FUTURE_DATE, 9)),
    });
    assert.equal(result.status, 403);
    assert.equal(await SlotHold.countDocuments({}), 0);
  });

  test('an admin cannot create a patient hold', async () => {
    const { doctor } = await seedDoctor();
    const token = await createAdminToken();
    const result = await api('/slots/hold', {
      method: 'POST',
      token,
      body: holdBody(doctor._id, atUtc(FUTURE_DATE, 9)),
    });
    assert.equal(result.status, 403);
    assert.equal(await SlotHold.countDocuments({}), 0);
  });

  test('CSRF protection rejects cookie-authenticated hold requests without the CSRF header', async () => {
    const { doctor } = await seedDoctor();
    const email = uniqueEmail('csrf-patient');
    await registerUser({
      name: 'CSRF Patient',
      email,
      contact: '+91 98765 43210',
      password: PASSWORD,
      confirmPassword: PASSWORD,
      role: 'PATIENT',
      termsAccepted: true,
    });
    const session = await login(email);
    const auth = cookieValue(session.setCookies, AUTH_COOKIE)!;
    const csrf = cookieValue(session.setCookies, CSRF_COOKIE)!;
    const body = holdBody(doctor._id, atUtc(FUTURE_DATE, 9));

    const missing = await api('/slots/hold', {
      method: 'POST',
      headers: { Cookie: `${AUTH_COOKIE}=${auth}; ${CSRF_COOKIE}=${csrf}` },
      body,
    });
    assert.equal(missing.status, 403);

    const withHeader = await api('/slots/hold', {
      method: 'POST',
      headers: { Cookie: `${AUTH_COOKIE}=${auth}; ${CSRF_COOKIE}=${csrf}`, 'X-CSRF-Token': csrf },
      body,
    });
    assert.equal(withHeader.status, 201);
  });

  test('invalid doctor IDs, invalid input and unknown fields are rejected', async () => {
    const patient = await createPatientSession();
    const start = atUtc(FUTURE_DATE, 9).toISOString();

    const malformedDoctor = await api('/slots/hold', {
      method: 'POST',
      token: patient.token,
      body: { doctorId: 'not-an-id', startTime: start },
    });
    assert.equal(malformedDoctor.status, 422);
    assert.equal(malformedDoctor.body.errors[0].field, 'doctorId');

    const missingDoctor = await api('/slots/hold', {
      method: 'POST',
      token: patient.token,
      body: { doctorId: '507f1f77bcf86cd799439011', startTime: start },
    });
    assert.equal(missingDoctor.status, 404);

    const badTime = await api('/slots/hold', {
      method: 'POST',
      token: patient.token,
      body: { doctorId: '507f1f77bcf86cd799439011', startTime: 'tomorrow' },
    });
    assert.equal(badTime.status, 422);
    assert.equal(badTime.body.errors[0].field, 'startTime');

    const extraFields = await api('/slots/hold', {
      method: 'POST',
      token: patient.token,
      body: { doctorId: '507f1f77bcf86cd799439011', startTime: start, available: true, fees: 0 },
    });
    assert.equal(extraFields.status, 422);
    assert.equal(await SlotHold.countDocuments({}), 0);
  });

  test('inactive doctors cannot be held', async () => {
    const { doctor } = await seedDoctor({ isActive: false });
    const patient = await createPatientSession();
    const result = await createHold(patient, doctor._id, atUtc(FUTURE_DATE, 9));
    assert.equal(result.status, 404);
    assert.equal(await SlotHold.countDocuments({}), 0);
  });

  test('past slots are rejected with 422', async () => {
    const yesterday = utcDay(-1);
    const { doctor } = await seedDoctor({
      availability: [
        {
          dayOfWeek: yesterday.getUTCDay(),
          startTime: '09:00',
          endTime: '11:00',
          slotDurationMinutes: 30,
          isActive: true,
        },
      ],
    });
    const patient = await createPatientSession();
    const result = await createHold(patient, doctor._id, atUtc(yesterday, 9));
    assert.equal(result.status, 422);
    assert.equal(result.body.errors[0].field, 'startTime');
    assert.equal(await SlotHold.countDocuments({}), 0);
  });

  test('times outside the schedule or not aligned to a slot are rejected', async () => {
    const { doctor } = await seedDoctor();
    const patient = await createPatientSession();

    const offDay = await createHold(patient, doctor._id, atUtc(utcDay(15), 9));
    assert.equal(offDay.status, 422);

    const outsideHours = await createHold(patient, doctor._id, atUtc(FUTURE_DATE, 14));
    assert.equal(outsideHours.status, 422);

    const unaligned = await createHold(patient, doctor._id, atUtc(FUTURE_DATE, 9, 15));
    assert.equal(unaligned.status, 422);
    assert.equal(await SlotHold.countDocuments({}), 0);
  });
});

describe('slot hold conflicts and concurrency', () => {
  test('the first patient holds a slot and a second patient receives 409', async () => {
    const { doctor } = await seedDoctor();
    const first = await createPatientSession();
    const second = await createPatientSession();
    const start = atUtc(FUTURE_DATE, 9);

    const firstResult = await createHold(first, doctor._id, start);
    assert.equal(firstResult.status, 201);
    const secondResult = await createHold(second, doctor._id, start);
    assert.equal(secondResult.status, 409);
    assert.equal(secondResult.body.success, false);
    assert.equal(await SlotHold.countDocuments({ active: true }), 1);

    // The same patient repeating the request gets the same hold, not a duplicate.
    const retry = await createHold(first, doctor._id, start);
    assert.equal(retry.status, 200);
    assert.equal(retry.body.data.hold.id, firstResult.body.data.hold.id);
    assert.equal(await SlotHold.countDocuments({}), 1);
  });

  test('two genuinely concurrent requests cannot both hold the same slot', async () => {
    const { doctor } = await seedDoctor();
    const first = await createPatientSession();
    const second = await createPatientSession();
    const start = atUtc(FUTURE_DATE, 9);

    const [a, b] = await Promise.all([
      createHold(first, doctor._id, start),
      createHold(second, doctor._id, start),
    ]);
    const statuses = [a.status, b.status].sort((x, y) => x - y);
    assert.deepEqual(statuses, [201, 409]);
    assert.equal(await SlotHold.countDocuments({ active: true }), 1);

    const stored = await SlotHold.findOne({ active: true }).lean();
    assert.ok(stored);
    // The winner is one of the two patients, never both.
    assert.ok(
      [first.patientId, second.patientId].includes(String(stored.patientId)),
      'stored hold must belong to one of the two patients',
    );
  });

  test('concurrent requests for different slots both succeed', async () => {
    const { doctor } = await seedDoctor();
    const first = await createPatientSession();
    const second = await createPatientSession();

    const [a, b] = await Promise.all([
      createHold(first, doctor._id, atUtc(FUTURE_DATE, 9)),
      createHold(second, doctor._id, atUtc(FUTURE_DATE, 9, 30)),
    ]);
    assert.equal(a.status, 201);
    assert.equal(b.status, 201);
    assert.equal(await SlotHold.countDocuments({ active: true }), 2);
  });

  test('overlapping reservations with different start times are prevented', async () => {
    const { doctor } = await seedDoctor({
      availability: [
        // 09:00, 09:30
        { dayOfWeek: FUTURE_WEEKDAY, startTime: '09:00', endTime: '10:00', slotDurationMinutes: 30, isActive: true },
        // 09:15, 09:45 -> 09:15 overlaps the 09:00-09:30 slot
        { dayOfWeek: FUTURE_WEEKDAY, startTime: '09:15', endTime: '10:15', slotDurationMinutes: 30, isActive: true },
      ],
    });
    const first = await createPatientSession();
    const second = await createPatientSession();

    const held = await createHold(first, doctor._id, atUtc(FUTURE_DATE, 9));
    assert.equal(held.status, 201);

    const overlapping = await createHold(second, doctor._id, atUtc(FUTURE_DATE, 9, 15));
    assert.equal(overlapping.status, 409);
    assert.equal(await SlotHold.countDocuments({ active: true }), 1);

    // A concurrent overlapping attempt also fails.
    const third = await createPatientSession();
    const concurrent = await createHold(third, doctor._id, atUtc(FUTURE_DATE, 9, 15));
    assert.equal(concurrent.status, 409);

    // Availability marks the overlapping 09:15 slot as UNAVAILABLE too.
    const slots = await api(
      `/doctors/${doctor._id}/slots?date=${FUTURE_DATE.toISOString().slice(0, 10)}`,
    );
    assert.equal(slots.status, 200);
    const byTime = new Map<string, string>(
      slots.body.data.slots.map((slot: { startTime: string; status: string }) => [
        slot.startTime.slice(11, 16),
        slot.status,
      ]),
    );
    assert.equal(byTime.get('09:00'), 'UNAVAILABLE');
    assert.equal(byTime.get('09:15'), 'UNAVAILABLE');
  });

  test('existing active appointments prevent new holds, cancelled ones do not', async () => {
    const { doctor } = await seedDoctor();
    const patient = await createPatientSession();
    const other = await createPatientSession();

    await Appointment.create({
      doctorId: doctor._id,
      patientId: other.patientId,
      startTime: atUtc(FUTURE_DATE, 9),
      endTime: atUtc(FUTURE_DATE, 9, 30),
      type: 'IN_PERSON',
      status: 'CONFIRMED',
    });

    const blocked = await createHold(patient, doctor._id, atUtc(FUTURE_DATE, 9));
    assert.equal(blocked.status, 409);
    assert.equal(await SlotHold.countDocuments({}), 0);

    await Appointment.create({
      doctorId: doctor._id,
      patientId: other.patientId,
      startTime: atUtc(FUTURE_DATE, 9, 30),
      endTime: atUtc(FUTURE_DATE, 10),
      type: 'IN_PERSON',
      status: 'CANCELLED',
    });
    const allowed = await createHold(patient, doctor._id, atUtc(FUTURE_DATE, 9, 30));
    assert.equal(allowed.status, 201);
  });
});

describe('hold expiry, ownership and release', () => {
  test('an expired hold is reclaimable even while its document still exists', async () => {
    const { doctor } = await seedDoctor();
    const first = await createPatientSession();
    const second = await createPatientSession();
    const start = atUtc(FUTURE_DATE, 9);

    const held = await createHold(first, doctor._id, start);
    assert.equal(held.status, 201);
    const holdId = held.body.data.hold.id as string;

    await expireHoldDocument(holdId);
    const stillStored = await SlotHold.findById(holdId).lean();
    assert.ok(stillStored, 'the expired hold document still exists before TTL cleanup');

    // GET reports the expired state, not active.
    const status = await api(`/slots/hold/${holdId}`, { token: first.token });
    assert.equal(status.status, 200);
    assert.equal(status.body.data.hold.status, 'EXPIRED');

    // Availability shows the slot free again.
    const slots = await api(`/doctors/${doctor._id}/slots?date=${FUTURE_DATE.toISOString().slice(0, 10)}`);
    const firstSlot = slots.body.data.slots.find(
      (slot: { startTime: string }) => slot.startTime === start.toISOString(),
    );
    assert.equal(firstSlot.status, 'AVAILABLE');

    // Another patient can reclaim the same slot.
    const reclaimed = await createHold(second, doctor._id, start);
    assert.equal(reclaimed.status, 201);
    assert.notEqual(reclaimed.body.data.hold.id, holdId);

    const oldHold = await SlotHold.findById(holdId).lean();
    assert.ok(oldHold);
    assert.equal(oldHold.active, false, 'the expired document must no longer be active');
    assert.equal(await SlotHold.countDocuments({ active: true }), 1);
  });

  test('an expired hold cannot be converted into an appointment', async () => {
    const { doctor } = await seedDoctor();
    const patient = await createPatientSession();
    const held = await createHold(patient, doctor._id, atUtc(FUTURE_DATE, 9));
    assert.equal(held.status, 201);
    const holdId = held.body.data.hold.id as string;
    await expireHoldDocument(holdId);

    const result = await book(patient, holdId);
    assert.equal(result.status, 409);
    assert.equal(await Appointment.countDocuments({}), 0);
    const stored = await SlotHold.findById(holdId).lean();
    assert.equal(stored?.active, false);
  });

  test('a patient cannot read, release or book with another patient\'s hold', async () => {
    const { doctor } = await seedDoctor();
    const owner = await createPatientSession();
    const other = await createPatientSession();
    const held = await createHold(owner, doctor._id, atUtc(FUTURE_DATE, 9));
    const holdId = held.body.data.hold.id as string;

    const getOther = await api(`/slots/hold/${holdId}`, { token: other.token });
    assert.equal(getOther.status, 403);

    const releaseOther = await api(`/slots/hold/${holdId}`, { method: 'DELETE', token: other.token });
    assert.equal(releaseOther.status, 403);

    const bookOther = await book(other, holdId);
    assert.equal(bookOther.status, 403);
    assert.equal(await Appointment.countDocuments({}), 0);

    // The owner's hold is still active and intact.
    const stored = await SlotHold.findById(holdId).lean();
    assert.equal(stored?.active, true);
  });

  test('releasing a hold frees the slot immediately and is idempotent', async () => {
    const { doctor } = await seedDoctor();
    const owner = await createPatientSession();
    const other = await createPatientSession();
    const start = atUtc(FUTURE_DATE, 9);
    const held = await createHold(owner, doctor._id, start);
    const holdId = held.body.data.hold.id as string;

    const released = await api(`/slots/hold/${holdId}`, { method: 'DELETE', token: owner.token });
    assert.equal(released.status, 200);
    assert.equal(released.body.data.hold.status, 'RELEASED');

    const again = await api(`/slots/hold/${holdId}`, { method: 'DELETE', token: owner.token });
    assert.equal(again.status, 200);
    assert.equal(again.body.data.hold.status, 'RELEASED');

    const slots = await api(`/doctors/${doctor._id}/slots?date=${FUTURE_DATE.toISOString().slice(0, 10)}`);
    const slot = slots.body.data.slots.find((item: { startTime: string }) => item.startTime === start.toISOString());
    assert.equal(slot.status, 'AVAILABLE');

    const newHold = await createHold(other, doctor._id, start);
    assert.equal(newHold.status, 201);

    // A released hold cannot be booked.
    const attempt = await book(owner, holdId);
    assert.equal(attempt.status, 409);
    assert.equal(await Appointment.countDocuments({}), 0);
  });
});

describe('POST /api/appointments - booking and idempotency', () => {
  test('a valid hold converts into a confirmed appointment and marks the slot unavailable', async () => {
    const { doctor } = await seedDoctor();
    const patient = await createPatientSession();
    const start = atUtc(FUTURE_DATE, 9);
    const held = await createHold(patient, doctor._id, start);
    assert.equal(held.status, 201);
    const holdId = held.body.data.hold.id as string;

    const result = await book(patient, holdId, { key: 'booking-key-1' });
    assert.equal(result.status, 201);
    assert.equal(result.body.success, true);
    const appointment = result.body.data.appointment;
    assert.equal(appointment.doctorId, String(doctor._id));
    assert.equal(appointment.patientId, patient.patientId);
    assert.equal(appointment.startTime, start.toISOString());
    assert.equal(appointment.endTime, atUtc(FUTURE_DATE, 9, 30).toISOString());
    assert.equal(appointment.type, 'IN_PERSON');
    assert.equal(appointment.status, 'CONFIRMED');
    assert.equal(appointment.doctor.name, 'Dr. Book Test');
    assert.equal(appointment.doctor.specialty, 'Cardiology');

    const storedHold = await SlotHold.findById(holdId).lean();
    assert.ok(storedHold);
    assert.equal(storedHold.active, false);
    assert.ok(storedHold.consumedAt instanceof Date);
    assert.equal(String(storedHold.appointmentId), appointment.id);
    assert.equal(storedHold.bookingKey, 'booking-key-1');

    const slots = await api(`/doctors/${doctor._id}/slots?date=${FUTURE_DATE.toISOString().slice(0, 10)}`);
    const slot = slots.body.data.slots.find((item: { startTime: string }) => item.startTime === start.toISOString());
    assert.equal(slot.status, 'BOOKED');

    // No new hold can be placed on the booked slot.
    const other = await createPatientSession();
    const blocked = await createHold(other, doctor._id, start);
    assert.equal(blocked.status, 409);
  });

  test('a consumed hold cannot be reused, and duplicate requests do not create duplicate appointments', async () => {
    const { doctor } = await seedDoctor();
    const patient = await createPatientSession();
    const held = await createHold(patient, doctor._id, atUtc(FUTURE_DATE, 9));
    const holdId = held.body.data.hold.id as string;

    const first = await book(patient, holdId, { key: 'same-key' });
    assert.equal(first.status, 201);
    const appointmentId = first.body.data.appointment.id;

    // Retry with the same idempotency key returns the same appointment.
    const replay = await book(patient, holdId, { key: 'same-key' });
    assert.ok([200, 201].includes(replay.status));
    assert.equal(replay.status, 200);
    assert.equal(replay.body.data.appointment.id, appointmentId);

    // A different request (no key) cannot reuse the consumed hold.
    const reuse = await book(patient, holdId);
    assert.equal(reuse.status, 409);
    assert.equal(await Appointment.countDocuments({}), 1);

    // Releasing a consumed hold is rejected.
    const release = await api(`/slots/hold/${holdId}`, { method: 'DELETE', token: patient.token });
    assert.equal(release.status, 409);
  });

  test('genuinely concurrent duplicate booking requests create one appointment', async () => {
    const { doctor } = await seedDoctor();
    const patient = await createPatientSession();
    const held = await createHold(patient, doctor._id, atUtc(FUTURE_DATE, 9));
    const holdId = held.body.data.hold.id as string;

    const [a, b] = await Promise.all([
      book(patient, holdId, { key: 'concurrent-key' }),
      book(patient, holdId, { key: 'concurrent-key' }),
    ]);
    const statuses = [a.status, b.status].sort((x, y) => x - y);
    assert.deepEqual(statuses, [200, 201]);
    assert.equal(a.body.data.appointment.id, b.body.data.appointment.id);
    assert.equal(await Appointment.countDocuments({}), 1);

    // Without an idempotency key the second concurrent request is a conflict.
    const patient3 = await createPatientSession();
    const held2 = await createHold(patient3, doctor._id, atUtc(FUTURE_DATE, 9, 30));
    const holdId2 = held2.body.data.hold.id as string;
    const [c, d] = await Promise.all([book(patient3, holdId2), book(patient3, holdId2)]);
    const statuses2 = [c.status, d.status].sort((x, y) => x - y);
    assert.deepEqual(statuses2, [201, 409]);
    assert.equal(await Appointment.countDocuments({}), 2);
  });

  test('invalid booking payloads are rejected with 422', async () => {
    const patient = await createPatientSession();
    const missing = await api('/appointments', {
      method: 'POST',
      token: patient.token,
      body: { holdId: 'not-an-id', type: 'IN_PERSON' },
    });
    assert.equal(missing.status, 422);

    const badType = await api('/appointments', {
      method: 'POST',
      token: patient.token,
      body: { holdId: '507f1f77bcf86cd799439011', type: 'PHONE' },
    });
    assert.equal(badType.status, 422);
  });

  test('failed appointment creation leaves the hold active and creates no appointment', async () => {
    const { doctor, user } = await seedDoctor();
    const patient = await createPatientSession();
    const held = await createHold(patient, doctor._id, atUtc(FUTURE_DATE, 9));
    const holdId = held.body.data.hold.id as string;

    // Validation failure before any write.
    const invalidType = await book(patient, holdId, { type: 'PHONE' });
    assert.equal(invalidType.status, 422);
    assert.equal(await Appointment.countDocuments({}), 0);
    let stored = await SlotHold.findById(holdId).lean();
    assert.equal(stored?.active, true);
    assert.equal(stored?.consumedAt ?? null, null);

    // Failure inside the service after the doctor becomes inactive.
    await User.updateOne({ _id: user._id }, { isActive: false });
    const failed = await book(patient, holdId);
    assert.equal(failed.status, 404);
    assert.equal(await Appointment.countDocuments({}), 0);
    stored = await SlotHold.findById(holdId).lean();
    assert.equal(stored?.active, true, 'hold must stay valid after a failed booking');
    assert.equal(stored?.consumedAt ?? null, null);
    assert.equal(stored?.appointmentId ?? null, null);
  });

  test('only patients can book: anonymous 401, doctor and admin 403', async () => {
    const { doctor } = await seedDoctor();
    const patient = await createPatientSession();
    const held = await createHold(patient, doctor._id, atUtc(FUTURE_DATE, 9));
    const holdId = held.body.data.hold.id as string;

    const anonymous = await api('/appointments', {
      method: 'POST',
      body: { holdId, type: 'IN_PERSON' },
    });
    assert.equal(anonymous.status, 401);

    const doctorToken = await createDoctorToken();
    const asDoctor = await api('/appointments', {
      method: 'POST',
      token: doctorToken,
      body: { holdId, type: 'IN_PERSON' },
    });
    assert.equal(asDoctor.status, 403);

    const adminToken = await createAdminToken();
    const asAdmin = await api('/appointments', {
      method: 'POST',
      token: adminToken,
      body: { holdId, type: 'IN_PERSON' },
    });
    assert.equal(asAdmin.status, 403);
    assert.equal(await Appointment.countDocuments({}), 0);
  });
});

describe('POST /api/appointments - Phase 06 form validation', () => {
  async function holdForBooking() {
    const { doctor, user } = await seedDoctor();
    const patient = await createPatientSession();
    const start = atUtc(FUTURE_DATE, 9);
    const held = await createHold(patient, doctor._id, start);
    assert.equal(held.status, 201, JSON.stringify(held.body));
    return { doctor, user, patient, start, holdId: held.body.data.hold.id as string };
  }

  async function assertHoldStillActive(holdId: string): Promise<void> {
    const stored = await SlotHold.findById(holdId).lean();
    assert.ok(stored);
    assert.equal(stored.active, true, 'hold must stay active after validation failure');
    assert.equal(stored.consumedAt ?? null, null);
    assert.equal(stored.appointmentId ?? null, null);
  }

  test('missing appointment type is rejected and does not consume the hold', async () => {
    const { patient, holdId } = await holdForBooking();
    const result = await book(patient, holdId, { omit: ['type'] });
    assert.equal(result.status, 422, JSON.stringify(result.body));
    const error = result.body.errors.find((item: { field: string }) => item.field === 'type');
    assert.ok(error, JSON.stringify(result.body.errors));
    assert.match(error.message, /select an appointment type/i);
    assert.equal(await Appointment.countDocuments({}), 0);
    await assertHoldStillActive(holdId);
  });

  test('unsupported appointment type is rejected', async () => {
    const { patient, holdId } = await holdForBooking();
    const result = await book(patient, holdId, { type: 'PHONE' });
    assert.equal(result.status, 422);
    assert.equal(result.body.errors[0].field, 'type');
    assert.equal(await Appointment.countDocuments({}), 0);
    await assertHoldStillActive(holdId);
  });

  test('missing required patient information is rejected with field errors', async () => {
    const { patient, holdId } = await holdForBooking();
    const missingAll = await book(patient, holdId, { omit: ['patient'] });
    assert.equal(missingAll.status, 422, JSON.stringify(missingAll.body));
    assert.ok(missingAll.body.errors.some((item: { field?: string }) => item.field === 'patient'));

    const missingContact = await book(patient, holdId, {
      patient: { name: patient.name, email: patient.email, contact: '' },
    });
    assert.equal(missingContact.status, 422);
    const contactError = missingContact.body.errors.find(
      (item: { field?: string }) => item.field === 'patient.contact',
    );
    assert.ok(contactError, JSON.stringify(missingContact.body.errors));

    const whitespaceName = await book(patient, holdId, {
      patient: { name: '   ', email: patient.email, contact: patient.contact },
    });
    assert.equal(whitespaceName.status, 422);
    assert.ok(whitespaceName.body.errors.some((item: { field?: string }) => item.field === 'patient.name'));
    assert.equal(await Appointment.countDocuments({}), 0);
    await assertHoldStillActive(holdId);
  });

  test('invalid email is rejected with a field error', async () => {
    const { patient, holdId } = await holdForBooking();
    const result = await book(patient, holdId, {
      patient: { name: patient.name, email: 'not-an-email', contact: patient.contact },
    });
    assert.equal(result.status, 422);
    const error = result.body.errors.find((item: { field?: string }) => item.field === 'patient.email');
    assert.ok(error, JSON.stringify(result.body.errors));
    assert.match(error.message, /valid email/i);
    await assertHoldStillActive(holdId);
  });

  test('invalid phone number is rejected with a field error', async () => {
    const { patient, holdId } = await holdForBooking();
    for (const contact of ['123', 'call-me-maybe', '+00 0000']) {
      const result = await book(patient, holdId, {
        patient: { name: patient.name, email: patient.email, contact },
      });
      assert.equal(result.status, 422, `contact ${contact} must fail`);
      const error = result.body.errors.find((item: { field?: string }) => item.field === 'patient.contact');
      assert.ok(error, JSON.stringify(result.body.errors));
      assert.match(error.message, /valid contact number|phone|digit/i);
    }
    assert.equal(await Appointment.countDocuments({}), 0);
    await assertHoldStillActive(holdId);
  });

  test('invalid or missing appointment date is rejected', async () => {
    const { patient, holdId } = await holdForBooking();
    const missing = await book(patient, holdId, { omit: ['appointmentDate'] });
    assert.equal(missing.status, 422);
    assert.ok(missing.body.errors.some((item: { field?: string }) => item.field === 'appointmentDate'));

    for (const appointmentDate of ['tomorrow', '2026-02-30', '25-12-2026']) {
      const result = await book(patient, holdId, { appointmentDate });
      assert.equal(result.status, 422, appointmentDate);
      const error = result.body.errors.find(
        (item: { field?: string }) => item.field === 'appointmentDate',
      );
      assert.ok(error, JSON.stringify(result.body.errors));
      assert.match(error.message, /valid appointment date/i);
    }
    await assertHoldStillActive(holdId);
  });

  test('past appointment date or start time is rejected', async () => {
    const { doctor, patient, holdId } = await holdForBooking();
    const yesterday = utcDay(-1);
    const abandoned = await createHold(patient, doctor._id, atUtc(FUTURE_DATE, 9, 30));
    assert.equal(abandoned.status, 201);
    const pastHoldId = abandoned.body.data.hold.id as string;
    await SlotHold.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(pastHoldId) },
      {
        $set: {
          startTime: atUtc(yesterday, 9),
          endTime: atUtc(yesterday, 9, 30),
          lockedUntil: new Date(Date.now() + 120_000),
          active: true,
        },
      },
    );
    const pastDate = await book(patient, pastHoldId, {
      appointmentDate: yesterday.toISOString().slice(0, 10),
    });
    assert.equal(pastDate.status, 422, JSON.stringify(pastDate.body));
    const dateError = pastDate.body.errors.find(
      (item: { field?: string }) => item.field === 'appointmentDate',
    );
    assert.ok(dateError, JSON.stringify(pastDate.body.errors));
    assert.match(dateError.message, /today or a later date/i);

    // A hold whose start time already passed cannot be booked either.
    await SlotHold.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(holdId) },
      {
        $set: {
          startTime: new Date(Date.now() - 60_000),
          endTime: new Date(Date.now() + 29 * 60_000),
          lockedUntil: new Date(Date.now() + 120_000),
          active: true,
        },
      },
    );
    const passedStart = await book(patient, holdId);
    assert.equal(passedStart.status, 409, JSON.stringify(passedStart.body));
    assert.equal(await Appointment.countDocuments({}), 0);
  });

  test('invalid doctor ID is rejected', async () => {
    const { patient, holdId } = await holdForBooking();
    const result = await book(patient, holdId, { doctorId: 'not-an-id' });
    assert.equal(result.status, 422);
    assert.equal(result.body.errors[0].field, 'doctorId');
    await assertHoldStillActive(holdId);
  });

  test('missing doctor is rejected', async () => {
    const { doctor, patient, holdId } = await holdForBooking();
    await Doctor.deleteOne({ _id: doctor._id });
    const result = await book(patient, holdId);
    assert.equal(result.status, 404, JSON.stringify(result.body));
    assert.match(result.body.message, /doctor not found/i);
    assert.equal(await Appointment.countDocuments({}), 0);
    await assertHoldStillActive(holdId);
  });

  test('inactive doctor is rejected', async () => {
    const { user, patient, holdId } = await holdForBooking();
    await User.updateOne({ _id: user._id }, { isActive: false });
    const result = await book(patient, holdId);
    assert.equal(result.status, 404, JSON.stringify(result.body));
    assert.equal(await Appointment.countDocuments({}), 0);
    await assertHoldStillActive(holdId);
  });

  test("appointment outside the doctor's schedule is rejected", async () => {
    const { doctor, patient, holdId } = await holdForBooking();
    await Doctor.updateOne(
      { _id: doctor._id },
      {
        $set: {
          availability: [
            {
              dayOfWeek: (FUTURE_WEEKDAY + 1) % 7,
              startTime: '09:00',
              endTime: '11:00',
              slotDurationMinutes: 30,
              isActive: true,
            },
          ],
        },
      },
    );
    const result = await book(patient, holdId);
    assert.equal(result.status, 409, JSON.stringify(result.body));
    assert.match(result.body.message, /schedule/i);
    assert.equal(await Appointment.countDocuments({}), 0);
    await assertHoldStillActive(holdId);
  });

  test('incorrect appointment duration is rejected', async () => {
    const { patient, start, holdId } = await holdForBooking();
    await SlotHold.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(holdId) },
      { $set: { endTime: new Date(start.getTime() + 45 * 60_000) } },
    );
    const result = await book(patient, holdId);
    assert.equal(result.status, 409, JSON.stringify(result.body));
    assert.match(result.body.message, /duration|schedule/i);
    assert.equal(await Appointment.countDocuments({}), 0);
    await assertHoldStillActive(holdId);
  });

  test('zero or negative appointment duration is rejected', async () => {
    const { patient, start, holdId } = await holdForBooking();
    for (const endTime of [start, new Date(start.getTime() - 30 * 60_000)]) {
      await SlotHold.collection.updateOne(
        { _id: new mongoose.Types.ObjectId(holdId) },
        { $set: { endTime } },
      );
      const result = await book(patient, holdId);
      assert.equal(result.status, 409, JSON.stringify(result.body));
      assert.match(result.body.message, /duration|schedule/i);
      assert.equal(await Appointment.countDocuments({}), 0);
      await assertHoldStillActive(holdId);
    }
  });

  test('expired hold is rejected with 409', async () => {
    const { patient, holdId } = await holdForBooking();
    await expireHoldDocument(holdId);
    const result = await book(patient, holdId);
    assert.equal(result.status, 409, JSON.stringify(result.body));
    assert.match(result.body.message, /expired/i);
    assert.equal(await Appointment.countDocuments({}), 0);
    const stored = await SlotHold.findById(holdId).lean();
    assert.equal(stored?.active, false);
  });

  test('released hold is rejected with 409', async () => {
    const { patient, holdId } = await holdForBooking();
    const released = await api(`/slots/hold/${holdId}`, {
      method: 'DELETE',
      token: patient.token,
    });
    assert.equal(released.status, 200);
    const result = await book(patient, holdId);
    assert.equal(result.status, 409, JSON.stringify(result.body));
    assert.match(result.body.message, /released/i);
    assert.equal(await Appointment.countDocuments({}), 0);
  });

  test('consumed hold cannot be reused', async () => {
    const { patient, holdId } = await holdForBooking();
    const first = await book(patient, holdId, { key: 'phase06-consume-key' });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const second = await book(patient, holdId);
    assert.equal(second.status, 409, JSON.stringify(second.body));
    assert.match(second.body.message, /already used/i);
    assert.equal(await Appointment.countDocuments({}), 1);
  });

  test("hold belonging to another patient is rejected with 403", async () => {
    const { patient, holdId } = await holdForBooking();
    const other = await createPatientSession();
    const result = await book(other, holdId);
    assert.equal(result.status, 403, JSON.stringify(result.body));
    assert.equal(await Appointment.countDocuments({}), 0);
    await assertHoldStillActive(holdId);
  });

  test('doctor mismatch with hold is rejected', async () => {
    const { patient, holdId } = await holdForBooking();
    const { doctor: otherDoctor } = await seedDoctor();
    const result = await book(patient, holdId, { doctorId: String(otherDoctor._id) });
    assert.equal(result.status, 422, JSON.stringify(result.body));
    const error = result.body.errors.find((item: { field?: string }) => item.field === 'doctorId');
    assert.ok(error, JSON.stringify(result.body.errors));
    assert.match(error.message, /does not match/i);
    assert.equal(await Appointment.countDocuments({}), 0);
    await assertHoldStillActive(holdId);
  });

  test('appointment date mismatch with hold is rejected', async () => {
    const { patient, holdId } = await holdForBooking();
    const nextDay = utcDay(15).toISOString().slice(0, 10);
    const result = await book(patient, holdId, { appointmentDate: nextDay });
    assert.equal(result.status, 422, JSON.stringify(result.body));
    const error = result.body.errors.find(
      (item: { field?: string }) => item.field === 'appointmentDate',
    );
    assert.ok(error, JSON.stringify(result.body.errors));
    assert.match(error.message, /match your held slot/i);
    assert.equal(await Appointment.countDocuments({}), 0);
    await assertHoldStillActive(holdId);
  });

  test('overlapping active appointment or hold blocks booking', async () => {
    const { doctor, patient, holdId } = await holdForBooking();
    const overlappingPatient = await createPatientSession();
    await Appointment.create({
      doctorId: doctor._id,
      patientId: overlappingPatient.patientId,
      startTime: atUtc(FUTURE_DATE, 9, 15),
      endTime: atUtc(FUTURE_DATE, 9, 45),
      type: 'IN_PERSON',
      status: 'CONFIRMED',
    });
    const blockedByAppointment = await book(patient, holdId);
    assert.equal(blockedByAppointment.status, 409, JSON.stringify(blockedByAppointment.body));
    assert.match(blockedByAppointment.body.message, /already booked/i);
    assert.equal(await Appointment.countDocuments({}), 1);
    await assertHoldStillActive(holdId);

    // Remove the appointment and place an overlapping active hold of another patient.
    await Appointment.deleteMany({});
    await SlotHold.create({
      doctorId: doctor._id,
      patientId: overlappingPatient.patientId,
      startTime: atUtc(FUTURE_DATE, 9, 15),
      endTime: atUtc(FUTURE_DATE, 9, 45),
      lockedUntil: new Date(Date.now() + 180_000),
      active: true,
    });
    const blockedByHold = await book(patient, holdId);
    assert.equal(blockedByHold.status, 409, JSON.stringify(blockedByHold.body));
    assert.match(blockedByHold.body.message, /another patient/i);
    assert.equal(await Appointment.countDocuments({}), 0);
    await assertHoldStillActive(holdId);
  });

  test('successful valid booking works with normalized patient details', async () => {
    const { doctor, patient, start, holdId } = await holdForBooking();
    const result = await book(patient, holdId, {
      type: 'VIDEO',
      patient: {
        name: `  ${patient.name}  `,
        email: `  ${patient.email.toUpperCase()}  `,
        contact: '  +91   98765 43210  ',
      },
    });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    const appointment = result.body.data.appointment;
    assert.equal(appointment.status, 'CONFIRMED');
    assert.equal(appointment.type, 'VIDEO');
    assert.equal(appointment.startTime, start.toISOString());
    assert.equal(appointment.endTime, atUtc(FUTURE_DATE, 9, 30).toISOString());
    assert.equal(appointment.doctorId, String(doctor._id));
    assert.equal(appointment.patientId, patient.patientId);
    const storedHold = await SlotHold.findById(holdId).lean();
    assert.equal(storedHold?.active, false);
    assert.ok(storedHold?.consumedAt instanceof Date);
    assert.equal(String(storedHold?.appointmentId), appointment.id);
  });

  test('unexpected or prohibited fields are rejected', async () => {
    const { patient, holdId, start } = await holdForBooking();
    for (const extra of [
      { startTime: start.toISOString() },
      { endTime: atUtc(FUTURE_DATE, 10).toISOString() },
      { status: 'CONFIRMED' },
      { fees: 0 },
    ]) {
      const result = await book(patient, holdId, { extra });
      assert.equal(result.status, 422, JSON.stringify(extra));
      assert.equal(await Appointment.countDocuments({}), 0);
      await assertHoldStillActive(holdId);
    }
    const extraPatientField = await book(patient, holdId, {
      patient: {
        name: patient.name,
        email: patient.email,
        contact: patient.contact,
        nickname: 'Ashu',
      },
    });
    assert.equal(extraPatientField.status, 422);
    assert.equal(await Appointment.countDocuments({}), 0);
    await assertHoldStillActive(holdId);
  });

  test('failed validation does not consume a valid hold, which can still be booked after correction', async () => {
    const { patient, holdId } = await holdForBooking();
    const badEmail = await book(patient, holdId, {
      patient: { name: patient.name, email: 'bad-email', contact: patient.contact },
    });
    assert.equal(badEmail.status, 422);
    await assertHoldStillActive(holdId);

    const corrected = await book(patient, holdId);
    assert.equal(corrected.status, 201, JSON.stringify(corrected.body));
    assert.equal(corrected.body.data.appointment.status, 'CONFIRMED');
    assert.equal(await Appointment.countDocuments({}), 1);
  });

  test('idempotency protection works with the full validated payload', async () => {
    const { patient, holdId } = await holdForBooking();
    const first = await book(patient, holdId, { key: 'phase06-idempotent-key' });
    assert.equal(first.status, 201);
    const replay = await book(patient, holdId, { key: 'phase06-idempotent-key' });
    assert.equal(replay.status, 200, JSON.stringify(replay.body));
    assert.equal(replay.body.data.appointment.id, first.body.data.appointment.id);
    assert.equal(await Appointment.countDocuments({}), 1);
  });

  test('concurrent validated booking requests still create only one appointment', async () => {
    const { patient, holdId } = await holdForBooking();
    const [a, b] = await Promise.all([
      book(patient, holdId, { key: 'phase06-concurrent-key' }),
      book(patient, holdId, { key: 'phase06-concurrent-key' }),
    ]);
    const statuses = [a.status, b.status].sort((x, y) => x - y);
    assert.deepEqual(statuses, [200, 201]);
    assert.equal(a.body.data.appointment.id, b.body.data.appointment.id);
    assert.equal(await Appointment.countDocuments({}), 1);
  });
});
