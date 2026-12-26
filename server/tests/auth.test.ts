import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import jwt from 'jsonwebtoken';

// Environment must be set before the app, config and middleware modules load,
// because src/config/env.ts reads process.env once at import time.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-only-jwt-secret-with-at-least-32-characters';
process.env.JWT_EXPIRES_IN = '1h';
process.env.COOKIE_SAME_SITE = 'lax';
process.env.API_RATE_LIMIT_MAX = '10000';
process.env.AUTH_RATE_LIMIT_MAX = '10000';
process.env.REGISTER_RATE_LIMIT_MAX = '10000';

const { default: express } = await import('express');
const { createApp } = await import('../src/app.js');
const { errorHandler } = await import('../src/middleware/errorHandler.js');
const { notFoundHandler } = await import('../src/middleware/notFound.js');
const { authenticate, requireActiveUser } = await import('../src/middleware/auth.js');
const { authorizeRoles } = await import('../src/middleware/authorize.js');
const { ROLES } = await import('../src/constants/roles.js');
const { User, Patient, Doctor } = await import('../src/models/index.js');
const { hashPassword } = await import('../src/utils/password.js');
const { registerAccount } = await import('../src/services/auth.service.js');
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
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

interface ApiOptions {
  method?: string;
  body?: unknown;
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

function fullSetCookie(setCookies: string[], name: string): string | undefined {
  return setCookies.find((cookie) => (cookie.split(';')[0] ?? '').startsWith(`${name}=`));
}

function patientInput(email: string, overrides: Record<string, unknown> = {}) {
  return {
    name: 'Asha Rao',
    email,
    contact: '+91 98765 43210',
    password: PASSWORD,
    confirmPassword: PASSWORD,
    role: 'PATIENT',
    termsAccepted: true,
    ...overrides,
  };
}

function doctorInput(email: string, overrides: Record<string, unknown> = {}) {
  return {
    ...patientInput(email, { role: 'DOCTOR', name: 'Dr. Vikram Shah' }),
    specialty: 'Cardiology',
    experience: 12,
    fees: 800,
    ...overrides,
  };
}

async function registerUser(input: Record<string, unknown>): Promise<ApiResult> {
  return api('/auth/register', { method: 'POST', body: input });
}

async function loginUser(email: string, password = PASSWORD): Promise<ApiResult> {
  return api('/auth/login', { method: 'POST', body: { email, password } });
}

/** Cookie header carrying the auth cookie and, optionally, the CSRF cookie. */
function authCookieHeader(login: ApiResult, includeCsrf = true): string {
  const auth = cookieValue(login.setCookies, AUTH_COOKIE)!;
  const csrf = cookieValue(login.setCookies, CSRF_COOKIE)!;
  return includeCsrf ? `${AUTH_COOKIE}=${auth}; ${CSRF_COOKIE}=${csrf}` : `${AUTH_COOKIE}=${auth}`;
}

function csrfHeader(login: ApiResult): Record<string, string> {
  return { 'X-CSRF-Token': cookieValue(login.setCookies, CSRF_COOKIE)! };
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

describe('POST /api/auth/register', () => {
  test('registers a patient: 201 with profile, no session, no secrets in body', async () => {
    const email = uniqueEmail('patient');
    const result = await registerUser(patientInput(email.toUpperCase()));

    assert.equal(result.status, 201);
    assert.equal(result.body.success, true);
    assert.equal(result.body.data.user.email, email, 'email must be normalized to lower case');
    assert.equal(result.body.data.user.role, 'PATIENT');
    assert.equal(result.body.data.profile.name, 'Asha Rao');
    assert.equal(result.body.data.profile.contact, '+91 98765 43210');
    assert.equal(result.setCookies.length, 0, 'registration must not start a session');
    assert.equal(result.body.data.token, undefined);
    assert.equal(result.body.data.user.passwordHash, undefined);
    assert.equal(result.body.data.user.tokenVersion, undefined);
    assert.equal(JSON.stringify(result.body).includes(PASSWORD), false);

    const stored = await User.findOne({ email }).select('+passwordHash');
    assert.ok(stored, 'user must be stored');
    assert.ok(stored.passwordHash?.startsWith('$2'), 'password must be stored as a bcrypt hash');
    assert.notEqual(stored.passwordHash, PASSWORD);
    assert.equal(await Patient.countDocuments({ userId: stored._id }), 1);
  });

  test('registers a doctor with professional fields and an empty availability', async () => {
    const email = uniqueEmail('doctor');
    const result = await registerUser(doctorInput(email));

    assert.equal(result.status, 201);
    assert.equal(result.body.data.user.role, 'DOCTOR');
    assert.equal(result.body.data.profile.specialty, 'Cardiology');
    assert.equal(result.body.data.profile.experience, 12);
    assert.equal(result.body.data.profile.fees, 800);
    assert.deepEqual(result.body.data.profile.availability, []);

    const stored = await User.findOne({ email });
    const doctor = await Doctor.findOne({ userId: stored!._id });
    assert.ok(doctor);
    assert.equal(doctor.specialty, 'Cardiology');
  });

  test('rejects a duplicate email regardless of letter case with 409', async () => {
    const email = uniqueEmail('duplicate');
    assert.equal((await registerUser(patientInput(email))).status, 201);

    const duplicate = await registerUser(patientInput(email.toUpperCase()));
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.success, false);
    assert.equal(await User.countDocuments({ email }), 1);
  });

  test('rejects public ADMIN registration with 422', async () => {
    const email = uniqueEmail('admin');
    const result = await registerUser(patientInput(email, { role: 'ADMIN' }));

    assert.equal(result.status, 422);
    assert.equal(result.body.success, false);
    assert.equal(await User.countDocuments({ email }), 0);
  });

  test('rejects invalid input with 422 and field errors', async () => {
    const weak = await registerUser(patientInput(uniqueEmail('weak'), { password: 'short', confirmPassword: 'short' }));
    assert.equal(weak.status, 422);
    assert.ok(weak.body.errors.some((error: { field: string }) => error.field === 'password'));

    const mismatch = await registerUser(
      patientInput(uniqueEmail('mismatch'), { confirmPassword: 'Different123' }),
    );
    assert.equal(mismatch.status, 422);
    assert.ok(mismatch.body.errors.some((error: { field: string }) => error.field === 'confirmPassword'));

    const noTerms = await registerUser(patientInput(uniqueEmail('terms'), { termsAccepted: false }));
    assert.equal(noTerms.status, 422);
    assert.ok(noTerms.body.errors.some((error: { field: string }) => error.field === 'termsAccepted'));

    const badEmail = await registerUser(patientInput('not-an-email'));
    assert.equal(badEmail.status, 422);
    assert.ok(badEmail.body.errors.some((error: { field: string }) => error.field === 'email'));

    const missingDoctorFields = await registerUser(
      patientInput(uniqueEmail('doctor-missing'), { role: 'DOCTOR' }),
    );
    assert.equal(missingDoctorFields.status, 422);
    const fields = missingDoctorFields.body.errors.map((error: { field: string }) => error.field);
    assert.ok(fields.includes('specialty'));
    assert.ok(fields.includes('experience'));
    assert.ok(fields.includes('fees'));
  });

  test('rolls back the user when profile creation fails (standalone fallback path)', async () => {
    const email = uniqueEmail('rollback');
    const input = {
      name: 'Dr. Roll Back',
      email,
      contact: '+91 98765 43210',
      password: PASSWORD,
      confirmPassword: PASSWORD,
      role: 'DOCTOR' as const,
      specialty: '',
      experience: 5,
      fees: 500,
      termsAccepted: true as const,
    };

    await assert.rejects(registerAccount(input));
    assert.equal(await User.countDocuments({ email }), 0, 'no half-created user may remain');
    assert.equal(await Doctor.countDocuments({}), 0);
  });
});

describe('POST /api/auth/login', () => {
  test('sets an HttpOnly auth cookie and a readable CSRF cookie, and returns no token in body', async () => {
    const email = uniqueEmail('login');
    await registerUser(patientInput(email));

    const result = await loginUser(email.toUpperCase(), PASSWORD);
    assert.equal(result.status, 200);
    assert.equal(result.body.data.user.email, email);
    assert.equal(result.body.data.profile.name, 'Asha Rao');
    assert.equal(result.body.data.token, undefined);
    assert.equal(JSON.stringify(result.body).includes(AUTH_COOKIE), false);
    assert.equal(JSON.stringify(result.body).includes(PASSWORD), false);
    assert.equal(result.body.data.user.passwordHash, undefined);

    const authCookie = fullSetCookie(result.setCookies, AUTH_COOKIE);
    const csrfCookie = fullSetCookie(result.setCookies, CSRF_COOKIE);
    assert.ok(authCookie, 'auth cookie must be set');
    assert.ok(csrfCookie, 'CSRF cookie must be set');
    assert.match(authCookie, /HttpOnly/i);
    assert.match(authCookie, /SameSite=Lax/i);
    assert.match(authCookie, /Path=\//i);
    assert.match(authCookie, /Max-Age=3600/i);
    assert.doesNotMatch(csrfCookie, /HttpOnly/i);
    assert.match(csrfCookie, /SameSite=Lax/i);
    assert.ok(cookieValue(result.setCookies, CSRF_COOKIE)!.length >= 32);
  });

  test('returns the same generic message for an unknown email and a wrong password', async () => {
    const email = uniqueEmail('wrong');
    await registerUser(patientInput(email));

    const wrongPassword = await loginUser(email, 'WrongPass123');
    const unknownEmail = await loginUser(uniqueEmail('ghost'), PASSWORD);

    assert.equal(wrongPassword.status, 401);
    assert.equal(unknownEmail.status, 401);
    assert.equal(wrongPassword.body.message, 'Invalid email or password');
    assert.equal(unknownEmail.body.message, 'Invalid email or password');
    assert.equal(wrongPassword.setCookies.length, 0);
    assert.equal(unknownEmail.setCookies.length, 0);
  });

  test('rejects an inactive account with 403 after a correct password', async () => {
    const email = uniqueEmail('inactive');
    await registerUser(patientInput(email));
    await User.updateOne({ email }, { isActive: false });

    const correct = await loginUser(email, PASSWORD);
    assert.equal(correct.status, 403);
    assert.equal(correct.setCookies.length, 0);

    const wrong = await loginUser(email, 'WrongPass123');
    assert.equal(wrong.status, 401);
  });

  test('rejects invalid login payloads with 422', async () => {
    const result = await api('/auth/login', { method: 'POST', body: { email: 'bad', password: '' } });
    assert.equal(result.status, 422);
    assert.equal(result.body.success, false);
  });
});

describe('GET /api/auth/me', () => {
  test('returns the current user and profile from the cookie session', async () => {
    const email = uniqueEmail('me');
    await registerUser(doctorInput(email));
    const login = await loginUser(email);

    const me = await api('/auth/me', { headers: { Cookie: authCookieHeader(login) } });
    assert.equal(me.status, 200);
    assert.equal(me.body.data.user.email, email);
    assert.equal(me.body.data.user.role, 'DOCTOR');
    assert.equal(me.body.data.profile.specialty, 'Cardiology');
    assert.equal(me.body.data.user.passwordHash, undefined);
    assert.equal(me.body.data.user.tokenVersion, undefined);
    assert.equal(JSON.stringify(me.body).includes(PASSWORD), false);
  });

  test('accepts a Bearer token for non-browser clients', async () => {
    const email = uniqueEmail('bearer');
    await registerUser(patientInput(email));
    const login = await loginUser(email);
    const token = cookieValue(login.setCookies, AUTH_COOKIE)!;

    const me = await api('/auth/me', { headers: bearer(token) });
    assert.equal(me.status, 200);
    assert.equal(me.body.data.user.email, email);
  });

  test('returns 401 without a token, with an invalid token, and with an expired or forged token', async () => {
    const noToken = await api('/auth/me');
    assert.equal(noToken.status, 401);

    const email = uniqueEmail('token');
    await registerUser(patientInput(email));
    const user = await User.findOne({ email });

    const malformed = await api('/auth/me', { headers: bearer('not-a-jwt') });
    assert.equal(malformed.status, 401);

    const expired = jwt.sign({ role: 'PATIENT', tv: 0 }, process.env.JWT_SECRET!, {
      subject: String(user!._id),
      issuer: 'mediconnect-api',
      audience: 'mediconnect-client',
      algorithm: 'HS256',
      expiresIn: -10,
    });
    const expiredResult = await api('/auth/me', { headers: bearer(expired) });
    assert.equal(expiredResult.status, 401);

    const wrongSecret = jwt.sign({ role: 'PATIENT', tv: 0 }, 'another-secret-with-at-least-32-characters!!', {
      subject: String(user!._id),
      issuer: 'mediconnect-api',
      audience: 'mediconnect-client',
      algorithm: 'HS256',
      expiresIn: '1h',
    });
    const forged = await api('/auth/me', { headers: bearer(wrongSecret) });
    assert.equal(forged.status, 401);

    const wrongAlgorithm = jwt.sign({ role: 'PATIENT', tv: 0 }, process.env.JWT_SECRET!, {
      subject: String(user!._id),
      issuer: 'mediconnect-api',
      audience: 'mediconnect-client',
      algorithm: 'HS512',
      expiresIn: '1h',
    });
    assert.equal((await api('/auth/me', { headers: bearer(wrongAlgorithm) })).status, 401);

    const deleted = await User.findByIdAndDelete(user!._id);
    assert.ok(deleted);
    const login = await loginUser(email);
    assert.equal(login.status, 401);
  });

  test('returns 401 when the authenticated user was deleted', async () => {
    const email = uniqueEmail('deleted');
    await registerUser(patientInput(email));
    const login = await loginUser(email);
    const token = cookieValue(login.setCookies, AUTH_COOKIE)!;
    await User.deleteOne({ email });

    const me = await api('/auth/me', { headers: bearer(token) });
    assert.equal(me.status, 401);
  });
});

describe('POST /api/auth/logout and CSRF protection', () => {
  test('logout clears cookies and revokes tokens through tokenVersion', async () => {
    const email = uniqueEmail('logout');
    await registerUser(patientInput(email));
    const login = await loginUser(email);
    const token = cookieValue(login.setCookies, AUTH_COOKIE)!;

    const logout = await api('/auth/logout', {
      method: 'POST',
      headers: { Cookie: authCookieHeader(login), ...csrfHeader(login) },
    });
    assert.equal(logout.status, 200);
    assert.match(fullSetCookie(logout.setCookies, AUTH_COOKIE) ?? '', /Expires=Thu, 01 Jan 1970/i);
    assert.match(fullSetCookie(logout.setCookies, CSRF_COOKIE) ?? '', /Expires=Thu, 01 Jan 1970/i);

    // The old token is rejected after logout.
    const meWithCookie = await api('/auth/me', { headers: { Cookie: `${AUTH_COOKIE}=${token}` } });
    assert.equal(meWithCookie.status, 401);
    const meWithBearer = await api('/auth/me', { headers: bearer(token) });
    assert.equal(meWithBearer.status, 401);

    // The user can log in again and the new token works.
    const secondLogin = await loginUser(email);
    assert.equal(secondLogin.status, 200);
    const secondMe = await api('/auth/me', { headers: { Cookie: authCookieHeader(secondLogin) } });
    assert.equal(secondMe.status, 200);
  });

  test('rejects logout with the auth cookie but without a matching CSRF header', async () => {
    const email = uniqueEmail('csrf');
    await registerUser(patientInput(email));
    const login = await loginUser(email);

    const missingHeader = await api('/auth/logout', {
      method: 'POST',
      headers: { Cookie: authCookieHeader(login) },
    });
    assert.equal(missingHeader.status, 403);

    const wrongHeader = await api('/auth/logout', {
      method: 'POST',
      headers: { Cookie: authCookieHeader(login), 'X-CSRF-Token': 'wrong-value' },
    });
    assert.equal(wrongHeader.status, 403);

    const missingCookie = await api('/auth/logout', {
      method: 'POST',
      headers: { Cookie: authCookieHeader(login, false), ...csrfHeader(login) },
    });
    assert.equal(missingCookie.status, 403);

    // The session is still valid after the rejected attempts.
    const me = await api('/auth/me', { headers: { Cookie: authCookieHeader(login) } });
    assert.equal(me.status, 200);
  });

  test('logout is safe without a session and rejects an invalid token', async () => {
    const anonymous = await api('/auth/logout', { method: 'POST' });
    assert.equal(anonymous.status, 200);

    const badCookie = await api('/auth/logout', {
      method: 'POST',
      headers: { Cookie: `${AUTH_COOKIE}=bad-token; ${CSRF_COOKIE}=value`, 'X-CSRF-Token': 'value' },
    });
    assert.equal(badCookie.status, 200);
  });
});

describe('RBAC middleware (authenticate, requireActiveUser, authorizeRoles)', () => {
  let rbacServer: Server;
  let rbacBaseUrl: string;

  before(async () => {
    const app = express();
    app.use(express.json());
    const guard = [authenticate, requireActiveUser];
    app.get('/patient-only', ...guard, authorizeRoles(ROLES.PATIENT), (req, res) => {
      res.json({ ok: true, role: req.user?.role });
    });
    app.get('/doctor-only', ...guard, authorizeRoles(ROLES.DOCTOR), (req, res) => {
      res.json({ ok: true, role: req.user?.role });
    });
    app.get('/admin-only', ...guard, authorizeRoles(ROLES.ADMIN), (req, res) => {
      res.json({ ok: true, role: req.user?.role });
    });
    app.get('/admin-or-doctor', ...guard, authorizeRoles(ROLES.ADMIN, ROLES.DOCTOR), (req, res) => {
      res.json({ ok: true, role: req.user?.role });
    });
    app.use(notFoundHandler);
    app.use(errorHandler);

    rbacServer = app.listen(0);
    await new Promise<void>((resolve) => rbacServer.once('listening', () => resolve()));
    rbacBaseUrl = `http://127.0.0.1:${(rbacServer.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) =>
      rbacServer.close((error) => (error ? reject(error) : resolve())),
    );
  });

  async function hit(path: string, token?: string, extraHeaders: Record<string, string> = {}) {
    const response = await fetch(`${rbacBaseUrl}${path}`, {
      headers: { ...(token ? bearer(token) : {}), ...extraHeaders },
    });
    return { status: response.status, body: (await response.json().catch(() => ({}))) as Record<string, any> };
  }

  async function sessionToken(input: Record<string, unknown>): Promise<string> {
    await registerUser(input);
    const login = await loginUser(String(input.email));
    assert.equal(login.status, 200);
    return cookieValue(login.setCookies, AUTH_COOKIE)!;
  }

  test('denies anonymous access and allows each role only on its own routes', async () => {
    const patientToken = await sessionToken(patientInput(uniqueEmail('rbac-patient')));
    const doctorToken = await sessionToken(doctorInput(uniqueEmail('rbac-doctor')));
    const adminEmail = uniqueEmail('rbac-admin');
    await User.create({
      name: 'Hospital Admin',
      email: adminEmail,
      role: 'ADMIN',
      passwordHash: await hashPassword(PASSWORD),
      tokenVersion: 0,
    });
    const adminLogin = await loginUser(adminEmail);
    const adminToken = cookieValue(adminLogin.setCookies, AUTH_COOKIE)!;

    assert.equal((await hit('/patient-only')).status, 401);

    assert.equal((await hit('/patient-only', patientToken)).status, 200);
    assert.equal((await hit('/doctor-only', patientToken)).status, 403);
    assert.equal((await hit('/admin-only', patientToken)).status, 403);

    assert.equal((await hit('/doctor-only', doctorToken)).status, 200);
    assert.equal((await hit('/patient-only', doctorToken)).status, 403);
    assert.equal((await hit('/admin-only', doctorToken)).status, 403);

    assert.equal((await hit('/admin-only', adminToken)).status, 200);
    assert.equal((await hit('/admin-or-doctor', adminToken)).status, 200);
    assert.equal((await hit('/patient-only', adminToken)).status, 403);
  });

  test('ignores a role supplied by the client and reads the role from the database', async () => {
    const email = uniqueEmail('rbac-spoof');
    const token = await sessionToken(patientInput(email));

    const spoofed = await hit('/doctor-only', token, {
      'X-Role': 'DOCTOR',
      'X-User-Role': 'DOCTOR',
      'X-HTTP-Method-Override': 'GET',
    });
    assert.equal(spoofed.status, 403);

    const user = await User.findOne({ email });
    assert.ok(user);
    // Promote in the database only. The existing token reflects the new role
    // because permissions come from the database record, not from the token.
    await User.updateOne({ _id: user._id }, { role: 'DOCTOR' });
    const promoted = await hit('/doctor-only', token);
    assert.equal(promoted.status, 200);
    assert.equal(promoted.body.role, 'DOCTOR');
    assert.equal((await hit('/patient-only', token)).status, 403);

    // A token whose role claim is forged is still checked against the database.
    const forgedRole = jwt.sign({ role: 'ADMIN', tv: 0 }, process.env.JWT_SECRET!, {
      subject: String(user._id),
      issuer: 'mediconnect-api',
      audience: 'mediconnect-client',
      algorithm: 'HS256',
      expiresIn: '1h',
    });
    assert.equal((await hit('/admin-only', forgedRole)).status, 403);
    assert.equal((await hit('/doctor-only', forgedRole)).status, 200);
  });

  test('inactive users are rejected by requireActiveUser even with a valid token', async () => {
    const email = uniqueEmail('rbac-inactive');
    const token = await sessionToken(doctorInput(email));

    assert.equal((await hit('/doctor-only', token)).status, 200);

    await User.updateOne({ email }, { isActive: false });
    const blocked = await hit('/doctor-only', token);
    assert.equal(blocked.status, 403);
    assert.match(String(blocked.body.message), /inactive/i);

    const me = await api('/auth/me', { headers: bearer(token) });
    assert.equal(me.status, 403);
  });

  test('a deleted user or a revoked token is rejected with 401', async () => {
    const email = uniqueEmail('rbac-revoked');
    const token = await sessionToken(patientInput(email));
    const user = await User.findOne({ email });

    await User.updateOne({ _id: user!._id }, { $inc: { tokenVersion: 1 } });
    assert.equal((await hit('/patient-only', token)).status, 401);

    const freshLogin = await loginUser(email);
    const freshToken = cookieValue(freshLogin.setCookies, AUTH_COOKIE)!;
    assert.equal((await hit('/patient-only', freshToken)).status, 200);

    await User.deleteOne({ _id: user!._id });
    assert.equal((await hit('/patient-only', freshToken)).status, 401);
  });
});
