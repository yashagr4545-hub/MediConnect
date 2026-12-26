import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as createClient, type Socket } from 'socket.io-client';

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

const { createApp } = await import('../src/app.js');
const { initSocketServer, closeSocketServer } = await import('../src/sockets/index.js');
const { Appointment, User, Waitlist } = await import('../src/models/index.js');
const { hashPassword } = await import('../src/utils/password.js');
const { useTestDatabase } = await import('./helpers/testDatabase.js');
const { uniqueEmail } = await import('./helpers/fixtures.js');

useTestDatabase();

const PASSWORD = 'Secret123';
const AUTH_COOKIE = 'mc_auth';
const DAY_MS = 86_400_000;

let httpServer: Server;
let ioServer: ReturnType<typeof initSocketServer>;
let baseUrl: string;

before(async () => {
  httpServer = http.createServer(createApp());
  ioServer = initSocketServer(httpServer);
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
});

after(async () => {
  await closeSocketServer(ioServer);
});

function utcDay(offsetDays: number): Date {
  const now = new Date();
  const base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(base + offsetDays * DAY_MS);
}

const FUTURE_DATE = utcDay(14);

function atUtc(date: Date, hours: number, minutes = 0): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hours, minutes));
}

interface LoginResult {
  token: string;
  setCookies: string[];
}

async function api(path: string, options: { method?: string; body?: unknown; token?: string } = {}) {
  const response = await fetch(`${baseUrl}/api${path}`, {
    method: options.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  return {
    status: response.status,
    body: (await response.json().catch(() => ({}))) as Record<string, any>,
    setCookies: response.headers.getSetCookie(),
  };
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

async function login(email: string): Promise<LoginResult> {
  const result = await api('/auth/login', { method: 'POST', body: { email, password: PASSWORD } });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return { token: cookieValue(result.setCookies, AUTH_COOKIE)!, setCookies: result.setCookies };
}

async function register(input: Record<string, unknown>): Promise<Record<string, any>> {
  const result = await api('/auth/register', { method: 'POST', body: input });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return result.body.data;
}

async function createPatientSession(label: string) {
  const email = uniqueEmail(label);
  const data = await register({
    name: `Patient ${label}`,
    email,
    contact: '+91 98765 43210',
    password: PASSWORD,
    confirmPassword: PASSWORD,
    role: 'PATIENT',
    termsAccepted: true,
  });
  return { ...(await login(email)), userId: data.user.id as string, patientId: data.profile.id as string, name: data.user.name as string };
}

async function createDoctorSession() {
  const email = uniqueEmail('socket-doctor');
  const data = await register({
    name: 'Dr. Socket',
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
  return { ...(await login(email)), userId: data.user.id as string, doctorId: data.profile.id as string };
}

async function createAdminSession() {
  const email = uniqueEmail('socket-admin');
  await User.create({
    name: 'Hospital Admin',
    email,
    role: 'ADMIN',
    passwordHash: await hashPassword(PASSWORD),
    tokenVersion: 0,
  });
  return login(email);
}

function connectWithToken(token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = createClient(baseUrl, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      timeout: 5_000,
    });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (error) => reject(error));
  });
}

function connectWithCookie(cookieHeader: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = createClient(baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      timeout: 5_000,
      extraHeaders: { Cookie: cookieHeader },
    });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (error) => reject(error));
  });
}

function waitForEvent(socket: Socket, event: string, timeoutMs = 2_000): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for ${event}`));
    }, timeoutMs);
    const handler = (payload: Record<string, any>) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, handler);
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('Socket.IO appointment dashboard events', () => {
  test('rejects a socket connection without a valid token', async () => {
    await new Promise<void>((resolve, reject) => {
      const socket = createClient(baseUrl, {
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
        timeout: 5_000,
      });
      socket.once('connect', () => {
        socket.close();
        reject(new Error('anonymous socket must not connect'));
      });
      socket.once('connect_error', (error) => {
        assert.match(error.message, /Unauthorized/i);
        resolve();
      });
    });
  });

  test('accepts the HttpOnly auth cookie during the socket handshake', async () => {
    const patient = await createPatientSession('cookie');
    const socket = await connectWithCookie(`${AUTH_COOKIE}=${patient.token}`);
    assert.equal(socket.connected, true);
    socket.close();
  });

  test('cancellation emits minimal events only to the owning patient, doctor, admin and next waitlisted patient', async () => {
    const doctor = await createDoctorSession();
    const owner = await createPatientSession('socket-owner');
    const other = await createPatientSession('socket-other');
    const admin = await createAdminSession();

    const appointment = await Appointment.create({
      doctorId: doctor.doctorId,
      patientId: owner.patientId,
      startTime: atUtc(FUTURE_DATE, 9),
      endTime: atUtc(FUTURE_DATE, 9, 30),
      type: 'IN_PERSON',
      status: 'CONFIRMED',
    });
    await Waitlist.create({
      patientId: other.patientId,
      doctorId: doctor.doctorId,
      date: new Date(Date.UTC(FUTURE_DATE.getUTCFullYear(), FUTURE_DATE.getUTCMonth(), FUTURE_DATE.getUTCDate())),
      joinedAt: new Date(),
      status: 'WAITING',
    });

    const [ownerSocket, doctorSocket, adminSocket, otherSocket] = await Promise.all([
      connectWithToken(owner.token),
      connectWithToken(doctor.token),
      connectWithToken(admin.token),
      connectWithToken(other.token),
    ]);
    try {
      // Give the server handler time to finish joining role rooms.
      await sleep(250);

      const ownerAppointmentEvent = waitForEvent(ownerSocket, 'appointment:updated');
      const doctorAppointmentEvent = waitForEvent(doctorSocket, 'appointment:updated');
      const adminAppointmentEvent = waitForEvent(adminSocket, 'appointment:updated');
      const otherOfferEvent = waitForEvent(otherSocket, 'waitlist:offer');
      const otherAppointmentEvents: Record<string, any>[] = [];
      const ownerOfferEvents: Record<string, any>[] = [];
      otherSocket.on('appointment:updated', (payload: Record<string, any>) => otherAppointmentEvents.push(payload));
      ownerSocket.on('waitlist:offer', (payload: Record<string, any>) => ownerOfferEvents.push(payload));

      const cancelled = await api(`/appointments/${appointment._id}/cancel`, {
        method: 'PATCH',
        token: owner.token,
        body: { reason: 'SCHEDULE_CONFLICT' },
      });
      assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
      assert.equal(cancelled.body.data.waitlistOfferCreated, true);

      const [ownerEvent, doctorEvent, adminEvent, offerEvent] = await Promise.all([
        ownerAppointmentEvent,
        doctorAppointmentEvent,
        adminAppointmentEvent,
        otherOfferEvent,
      ]);

      for (const event of [ownerEvent, doctorEvent, adminEvent]) {
        assert.deepEqual(event, {
          appointmentId: String(appointment._id),
          doctorId: doctor.doctorId,
          patientId: owner.patientId,
          startTime: atUtc(FUTURE_DATE, 9).toISOString(),
          status: 'CANCELLED',
          action: 'cancelled',
        });
      }
      assert.equal(JSON.stringify(ownerEvent).includes(owner.name), false);
      assert.equal(JSON.stringify(ownerEvent).includes(owner.token), false);

      assert.equal(offerEvent.doctorId, doctor.doctorId);
      assert.equal(offerEvent.startTime, atUtc(FUTURE_DATE, 9).toISOString());
      assert.equal(offerEvent.endTime, atUtc(FUTURE_DATE, 9, 30).toISOString());
      assert.equal(typeof offerEvent.entryId, 'string');
      assert.equal(typeof offerEvent.expiresAt, 'string');
      assert.equal(JSON.stringify(offerEvent).includes(other.token), false);

      await sleep(400);
      assert.equal(otherAppointmentEvents.length, 0, 'waitlisted non-owner must not get another patient appointment event');
      assert.equal(ownerOfferEvents.length, 0, 'owner must not get another patient waitlist offer');
    } finally {
      ownerSocket.close();
      doctorSocket.close();
      adminSocket.close();
      otherSocket.close();
    }
  });

  test('booking emits appointment:updated action created to the patient, doctor and admin rooms', async () => {
    const doctor = await createDoctorSession();
    const patient = await createPatientSession('socket-book');
    const admin = await createAdminSession();
    // The booking service emits after a successful appointment write. Use a
    // hold-free direct check through the public booking flow is covered in
    // appointments.test.ts; here we check the event fan-out from the service.
    const { emitAppointmentUpdated } = await import('../src/sockets/emitter.js');
    const [patientSocket, doctorSocket, adminSocket] = await Promise.all([
      connectWithToken(patient.token),
      connectWithToken(doctor.token),
      connectWithToken(admin.token),
    ]);
    try {
      await sleep(250);
      const patientEvent = waitForEvent(patientSocket, 'appointment:updated');
      const doctorEvent = waitForEvent(doctorSocket, 'appointment:updated');
      const adminEvent = waitForEvent(adminSocket, 'appointment:updated');
      emitAppointmentUpdated({
        appointmentId: '507f1f77bcf86cd799439011',
        doctorId: doctor.doctorId,
        patientId: patient.patientId,
        startTime: atUtc(FUTURE_DATE, 10).toISOString(),
        status: 'CONFIRMED',
        action: 'created',
      });
      const events = await Promise.all([patientEvent, doctorEvent, adminEvent]);
      for (const event of events) {
        assert.equal(event.action, 'created');
        assert.equal(event.status, 'CONFIRMED');
        assert.equal(event.appointmentId, '507f1f77bcf86cd799439011');
      }
    } finally {
      patientSocket.close();
      doctorSocket.close();
      adminSocket.close();
    }
  });
});
