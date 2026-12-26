# MediConnect

MediConnect is a hospital appointment booking system. It lets patients find doctors and book
appointments, lets doctors manage their availability, and lets hospital administrators manage
departments and users.

**Phase 06 status:** Phase 01 set up the project foundation. Phase 02 added the MongoDB schema
(seven domain collections plus the Phase 05 concurrency guard collection, indexes, validation,
initialization script). Phase 03 added the authentication system (register, login, logout, `/me`,
HttpOnly cookie session with CSRF protection, RBAC, protected routes, login and registration
pages, placeholder dashboards). Phase 04 added doctor discovery: public doctor listing with
search, filters, sorting and pagination; public doctor profile; and read-only slot availability
based on the weekly schedule, existing appointments, active SlotHolds and current time. Phase 05
added concurrency-safe slot locking and appointment booking: a five-minute slot hold created with
`POST /api/slots/hold`, hold status and release endpoints, and `POST /api/appointments` to turn a
valid hold into a confirmed appointment. Phase 06 adds comprehensive appointment form validation
on the client and server, field-mapped API errors, appointment date and duration checks, and a
premium, accessible booking interface with appointment type cards, inline validation, an
appointment summary and a redesigned countdown. Waitlists, queue tokens, payments, video, QR
codes, prescriptions, full dashboards, notifications and password reset are **not** part of this
phase.

## 1. Introduction

MediConnect is a monorepo with two applications that are deployed and started separately:

- `client/` - React web application (TypeScript, Vite).
- `server/` - Node.js REST API and Socket.IO server (Express, TypeScript, MongoDB).

Both applications share one `npm` workspace at the root, so dependencies install once and all
development commands run from the project root.

## 2. Technology stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, TypeScript, Vite, React Router, Axios, Socket.IO Client |
| Backend | Node.js (22 or newer), Express 5, TypeScript, Socket.IO |
| Database | MongoDB with Mongoose ODM |
| Authentication | JWT (`jsonwebtoken`), `bcryptjs` password hashing, role-based access control (PATIENT, DOCTOR, ADMIN) |
| Validation | Zod |
| Security | Helmet, CORS (explicit origin list), express-rate-limit, JSON body size limit |
| Logging | Morgan (HTTP requests) and a small application logger |
| QR codes | `qrcode` (data URL, PNG buffer, SVG) |
| Configuration | dotenv (server), Vite environment variables (client) |
| Development | tsx (hot reload), concurrently (run both apps) |

## 3. Project folder structure

```text
MediConnect/
├── client/                       # React frontend (Vite + TypeScript)
│   ├── public/                   # Static files copied as-is
│   ├── src/
│   │   ├── assets/               # Images, icons, fonts
│   │   ├── components/           # Reusable UI components
│   │   ├── layouts/              # Page shells (RootLayout)
│   │   ├── pages/                # Route pages (HomePage, NotFoundPage)
│   │   ├── routes/               # Route paths and route table (AppRoutes.tsx)
│   │   ├── services/             # API client (Axios) and Socket.IO client
│   │   ├── hooks/                # Custom React hooks
│   │   ├── context/              # React contexts (auth context comes later)
│   │   ├── types/                # Shared TypeScript types
│   │   ├── utils/                # Helpers, including central env config
│   │   ├── styles/               # Global CSS
│   │   ├── App.tsx               # Application root
│   │   └── main.tsx              # Browser entry point
│   ├── .env.example
│   ├── index.html
│   ├── package.json
│   ├── tsconfig.json
│   └── vite.config.ts
├── server/                       # Express API + Socket.IO server (TypeScript)
│   ├── scripts/
│   │   ├── initialize-database.ts # Safe index initialization (npm run db:init)
│   │   └── socket-check.ts       # Development Socket.IO connectivity test
│   ├── tests/                    # Database model and integrity tests (node:test)
│   ├── src/
│   │   ├── config/               # env, database, cors configuration
│   │   ├── controllers/          # Request handlers (health.controller.ts)
│   │   ├── models/               # Mongoose models for the seven collections
│   │   ├── routes/               # API routers (index.ts, health.routes.ts)
│   │   ├── middleware/           # auth, authorize, validate, rateLimit, errorHandler, notFound
│   │   ├── services/             # Business logic (health.service.ts)
│   │   ├── validators/           # Zod request schemas (later phases)
│   │   ├── sockets/              # Socket.IO setup, auth middleware, events, handlers
│   │   ├── utils/                # ApiError, apiResponse, jwt, password, qrcode, logger
│   │   ├── types/                # API envelope, database and Express/Socket.IO type extensions
│   │   ├── constants/            # Roles and other shared constants
│   │   ├── app.ts                # Express app (middleware + routes)
│   │   └── server.ts             # HTTP server, Socket.IO, database start and shutdown
│   ├── .env.example
│   ├── package.json
│   └── tsconfig.json
├── docs/
│   ├── architecture.md           # Architecture overview
│   └── DATABASE_SCHEMA.md        # Collections, fields, indexes, relationships
├── .gitignore
├── package.json                  # Root workspace and development scripts
├── package-lock.json
└── README.md
```

## 4. Prerequisites

- **Node.js 22 or newer** and **npm 10 or newer** (`node -v`, `npm -v`).
- **MongoDB 7 or newer**, running locally or reachable as a connection string. A local
  installation or a free MongoDB Atlas cluster both work. See section 7.
- **Git** (optional, for version control).

## 5. Installation

From the project root:

```bash
npm install
```

This installs dependencies for the root, `client/` and `server/` (npm workspaces) and creates
`package-lock.json` at the root. `node_modules/` folders are created in the root, `client/` and
`server/`.

## 6. Environment configuration

Environment files are **not committed**. Copy each example file and adjust the values:

```bash
cp server/.env.example server/.env
cp client/.env.example client/.env
```

### Server (`server/.env`)

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | No | `development` | `development`, `test` or `production` |
| `PORT` | No | `4000` | HTTP and Socket.IO port |
| `MONGODB_URI` | Yes in production | - | MongoDB connection string, for example `mongodb://127.0.0.1:27017/mediconnect` |
| `JWT_SECRET` | **Yes** | - | Secret for signing access tokens. Minimum 32 characters. Never commit or reuse a real secret. |
| `JWT_EXPIRES_IN` | No | `1h` | Access token lifetime (any `jsonwebtoken` duration, for example `15m`, `1h`, `7d`) |
| `CLIENT_URL` | No | `http://localhost:5173` | Allowed frontend origin(s) for CORS and Socket.IO. Separate several origins with commas. |
| `API_RATE_LIMIT_WINDOW_MS` | No | `900000` | Rate limit window in milliseconds (15 minutes) |
| `API_RATE_LIMIT_MAX` | No | `300` | Maximum `/api` requests per window per IP |
| `AUTH_RATE_LIMIT_WINDOW_MS` | No | `900000` | Rate limit window for login/registration in milliseconds |
| `AUTH_RATE_LIMIT_MAX` | No | `20` | Maximum login requests per window per IP |
| `REGISTER_RATE_LIMIT_MAX` | No | `10` | Maximum registration requests per window per IP |
| `COOKIE_SAME_SITE` | No | `lax` | `SameSite` value of the session cookies: `lax`, `strict` or `none` |
| `SLOT_HOLD_DURATION_MS` | No | `300000` | Slot hold lifetime in milliseconds (five minutes). Must stay `300000` in production. Use a smaller value only in development/test for expiry checks. |
| `SLOT_HOLD_RATE_LIMIT_WINDOW_MS` | No | `600000` | Rate limit window for hold and booking requests in milliseconds |
| `SLOT_HOLD_RATE_LIMIT_MAX` | No | `30` | Maximum hold requests per patient per window |
| `APPOINTMENT_RATE_LIMIT_MAX` | No | `20` | Maximum booking requests per patient per window |
| `CANCELLATION_CUTOFF_MINUTES` | No | `60` | Minimum minutes before the appointment start in which a patient may cancel. `0` allows cancellation until the start time. |
| `WAITLIST_OFFER_WINDOW_MINUTES` | No | `30` | Time a waitlisted patient has to accept a released-slot offer before it expires and passes to the next patient |
| `SEED_DOCTOR_PASSWORD` | No | `DoctorPass123` | Password for sample doctor accounts created by `npm run seed:doctors` (development only) |

Generate a JWT secret:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

The server validates its environment on start and fails fast with a clear message when a value is
missing or invalid. In `development`, `MONGODB_URI` may be empty: the server starts and
`/api/health/database` reports `not-configured`.

### Client (`client/.env`)

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `VITE_API_URL` | Yes (production) | `http://localhost:4000/api` | Backend REST API base URL, including `/api` |
| `VITE_SOCKET_URL` | Yes (production) | `http://localhost:4000` | Backend Socket.IO origin |

Only `VITE_*` variables reach the browser. **Never put secrets in the client.** In production
builds a missing URL stops the build with an error.

Both `.env` files are ignored by Git through the root `.gitignore` rule `.env`. Check with
`git check-ignore -v server/.env client/.env`.

## 7. MongoDB setup

**Option A - local MongoDB**

1. Install MongoDB Community Server for your operating system.
2. Start the service (Windows service `MongoDB`, or `brew services start mongodb-community` on
   macOS, or `sudo systemctl start mongod` on Linux).
3. Use this value in `server/.env`:

   ```env
   MONGODB_URI=mongodb://127.0.0.1:27017/mediconnect
   ```

MongoDB creates the `mediconnect` database on first write. Run `npm run db:init` to create the
collections and indexes declared by the models. See `docs/DATABASE_SCHEMA.md`.

**Option B - MongoDB Atlas (managed)**

1. Create a free cluster at https://www.mongodb.com/cloud/atlas.
2. Create a database user and allow your IP address in Network Access.
3. Copy the connection string and add the database name:

   ```env
   MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>/mediconnect?retryWrites=true&w=majority
   ```

Keep the connection string in `server/.env` only. It is never logged or returned by the API.

## 8. Frontend startup

```bash
npm run dev:client
```

Open http://127.0.0.1:5173. The frontend runs on Vite with hot reload. It needs the backend only
when a feature calls the API or Socket.IO.

## 9. Backend startup

```bash
npm run dev:server
```

The API starts on http://localhost:4000 and reloads on file changes with `tsx watch`.
Start both applications together with:

```bash
npm run dev
```

## 10. API health checks

With the backend running:

```bash
# 1. Backend is running
curl http://localhost:4000/api/health

# 2. MongoDB connection status
curl http://localhost:4000/api/health/database
```

Expected response for `GET /api/health` (HTTP 200):

```json
{
  "success": true,
  "message": "MediConnect API is running",
  "data": {
    "status": "ok",
    "service": "mediconnect-api",
    "version": "0.1.0",
    "environment": "development",
    "uptimeSeconds": 12,
    "timestamp": "2026-01-01T00:00:00.000Z"
  }
}
```

Expected response for `GET /api/health/database` when MongoDB is connected (HTTP 200):

```json
{
  "success": true,
  "message": "MongoDB connection is healthy",
  "data": { "status": "connected", "readyState": 1, "database": "mediconnect" }
}
```

When MongoDB is not connected the endpoint returns HTTP 503 with `success: false` and the same
safe `data` object (`status`: `connecting`, `disconnected`, `disconnecting` or `not-configured`).
It never returns the connection string, user name or password.

Socket.IO connectivity test (server must be running):

```bash
npm run check:socket
```

The script connects to `http://localhost:4000`, sends `system:ping`, waits for the
acknowledgement and prints `PASSED` or `FAILED`. Socket connections now require a valid
access token of an active user, so pass one with `SOCKET_TOKEN` (for example the `mc_auth`
cookie value after login). Set `SOCKET_URL` to test another target.

## 11. Development workflow

| Command (from root) | Purpose |
| --- | --- |
| `npm run dev` | Start server and client together with hot reload |
| `npm run dev:server` | Start only the backend (tsx watch, port 4000) |
| `npm run dev:client` | Start only the frontend (Vite, port 5173) |
| `npm run build` | Production build: server to `server/dist`, client to `client/dist` |
| `npm run start:server` | Run the built backend (`node server/dist/server.js`) |
| `npm run preview:client` | Preview the built frontend (port 4173) |
| `npm run typecheck` | TypeScript check for server and client |
| `npm test` | All server and client tests (server tests need MongoDB) |
| `npm run test:server` | Backend tests (model, integrity and auth tests; needs MongoDB) |
| `npm run test:client` | Frontend tests (Vitest + Testing Library, no database needed) |
| `npm run db:init` | Create missing indexes safely (never deletes data) |
| `npm run create:admin` | Create or update an ADMIN account from environment variables |
| `npm run seed:doctors` | Development only: add 12 sample doctors (refuses `NODE_ENV=production`, idempotent) |
| `npm run check:socket` | Socket.IO connectivity smoke test (needs `SOCKET_TOKEN`) |

Conventions:

- **Files:** `kebab-case.ts` for backend files (for example `error-handler` style modules use
  `camelCase.ts` for utilities: `apiResponse.ts`, `errorHandler.ts`); React components use
  `PascalCase.tsx` (for example `HomePage.tsx`).
- **Folders:** `kebab-case` or plain lowercase (`controllers`, `validators`).
- **API paths:** lowercase plural nouns, for example `/api/health`.
- **Socket events:** `domain:action`, for example `system:ping`.
- **Imports on the server:** relative imports include the `.js` extension (required by Node ESM).
  The client uses extension-less imports (Vite bundler resolution).
- **Responses:** always use `sendSuccess` / `sendFailure` so every response has the same envelope.
- **Errors:** throw `ApiError` (or call `next(ApiError.x(...))`); never send a custom error shape.
- **Validation:** add Zod schemas in `server/src/validators` and apply `validate({...})` in routes.
- **Secrets:** keep them in `.env` files only. Do not log request bodies, tokens or passwords.

Suggested workflow:

1. Create a feature branch.
2. Change code in small, focused modules.
3. Run `npm run typecheck` and the relevant checks.
4. Run `npm run build` before you open a pull request.
5. Never commit `.env` files or real credentials.

## 12. Authentication (Phase 03)

### Endpoints

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | Public | Create a PATIENT or DOCTOR account and profile. Returns 201 and no session. |
| POST | `/api/auth/login` | Public | Verify email and password. Sets the session cookies. |
| POST | `/api/auth/logout` | Public (safe) | Revoke the user's tokens and clear cookies. |
| GET | `/api/auth/me` | Signed in, active | Current user and profile from the database. |

- Input is validated with Zod. Errors return 422 with `errors: [{ field, message }]`.
- Passwords need 8 to 72 characters with at least one letter and one number. They are stored
  only as bcrypt hashes (12 rounds).
- Emails are trimmed and lower-cased. A duplicate email returns 409.
- Public registration accepts only `PATIENT` and `DOCTOR`. `ADMIN` accounts are created only
  with the admin script (see below).
- Login returns the same message ("Invalid email or password") for an unknown email and a wrong
  password. An inactive account gets 403 only after the correct password.
- Registration writes the User and the Patient/Doctor profile in one MongoDB transaction. On a
  standalone MongoDB server without transactions, a failed profile write deletes the new user.

### Session strategy (cookie only)

- The browser session is one HttpOnly cookie `mc_auth` that holds the signed JWT. JavaScript
  cannot read it and no token is stored in `localStorage` or `sessionStorage`.
- Cookie options: `SameSite` from `COOKIE_SAME_SITE` (default `lax`), `Secure` in production,
  `Path=/`, `Max-Age` from `JWT_EXPIRES_IN`.
- A second readable cookie `mc_csrf` holds a random CSRF token. The client sends it in the
  `X-CSRF-Token` header on state-changing requests. The server checks that header and cookie
  match for every non-GET request that carries `mc_auth` (double-submit cookie pattern).
- Axios uses `withCredentials: true`. The API allows only the origins in `CLIENT_URL` and
  `credentials: true`. Use the same host name for the client and API (for example both
  `localhost`) so the browser sends the cookie.
- Logout increments `User.tokenVersion`. Every issued token carries the old value in its `tv`
  claim and is rejected at once. The current token is short lived (`JWT_EXPIRES_IN`).
- `Authorization: Bearer <token>` is still accepted for non-browser clients such as scripts and
  tests. Bearer requests skip the CSRF check because browsers do not attach that header
  automatically.

### RBAC middleware

Server middleware in `server/src/middleware/`:

- `authenticate` - reads the token from the cookie or Bearer header, verifies it, loads the
  user from the database and sets `req.user` from the database record (role, name, status).
  Rejects a missing user or a revoked token version with 401.
- `requireActiveUser` - rejects an inactive account with 403.
- `authorizeRoles(...roles)` (alias `authorize`) - allows only the listed roles, else 403.
  Example: `authenticate, requireActiveUser, authorizeRoles(ROLES.ADMIN)`.

Roles always come from the database, never from the request body, headers or client storage.

### Frontend routes

| Path | Who can open it | Behaviour |
| --- | --- | --- |
| `/login` | Visitors | Signed-in users go to their own dashboard |
| `/register` | Visitors | Signed-in users go to their own dashboard |
| `/patient/dashboard` | PATIENT | Other roles go to their own dashboard |
| `/doctor/dashboard` | DOCTOR | Other roles go to their own dashboard |
| `/admin/dashboard` | ADMIN | Other roles go to their own dashboard |

- On first load the auth context asks `GET /api/auth/me` once. Until it answers, protected and
  public-only routes show a loading state and no page content.
- Signed-out visitors on a protected route go to `/login` and return to that route after login
  when it belongs to their role.
- Registration shows Doctor fields (specialty, experience, fees) only when Doctor is selected.
  Passwords have a Show/Hide toggle and a strength indicator. All fields have labels, hints and
  accessible error messages.
- Dashboards show only the user's name, role, email, profile details and a placeholder card.

### Create an admin account

There is no public admin registration. Run from the project root:

```bash
ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD="StrongPass123" ADMIN_NAME="Hospital Admin" npm run create:admin
```

The script creates the ADMIN user or updates the existing admin (password, name, active state)
and revokes old tokens. It needs `MONGODB_URI` in `server/.env`.

### Tests

- `server/tests/auth.test.ts` - registration, login, logout, `/me`, CSRF, expired/invalid JWT,
  token revocation, inactive users, rollback and RBAC. Needs MongoDB (`mediconnect_test`).
- `client/src/__tests__/auth-pages.test.tsx` - validation, role selection, doctor fields,
  password toggle and strength, loading states, API errors and registration success.
- `client/src/__tests__/auth-routing.test.tsx` - session restore, loading gate, protected routes,
  role redirects, signed-in redirects and logout.

Run `npm test` (both), `npm run test:server` or `npm run test:client`.

## 12a. Doctor discovery and slot availability (Phase 04)

### Endpoints

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| GET | `/api/doctors` | Public | Paginated list of active doctors |
| GET | `/api/doctors/:doctorId` | Public | Public profile of one active doctor |
| GET | `/api/doctors/:doctorId/slots?date=YYYY-MM-DD` | Public | Read-only slot availability for one doctor and UTC date |

### `GET /api/doctors` query parameters

| Parameter | Description |
| --- | --- |
| `page`, `limit` | Page number (default 1) and page size (default 10, maximum 50) |
| `search` | Case-insensitive partial match on doctor name, specialty, biography, clinic location, qualifications or languages |
| `name` | Case-insensitive partial match on doctor name only |
| `specialty` | Exact, case-insensitive specialty match |
| `date` | `YYYY-MM-DD` (UTC). Filters to doctors with an active schedule that weekday and adds `availabilityOnDate` to each doctor |
| `available` | `true` or `false`; requires `date`. Uses real slot availability (schedule, appointments, active holds, current time) |
| `minFees`, `maxFees` | Consultation fee range (`minFees` must not exceed `maxFees`) |
| `minExperience` | Minimum years of experience |
| `sortBy` | `recommended` (default), `experience`, `fees` or `name` |
| `sortOrder` | `asc` or `desc`; defaults: `experience` desc, `fees` asc, `name` asc |

- Response data: `{ doctors, pagination: { page, limit, total, totalPages, hasNextPage, hasPreviousPage }, filters, specialties }`.
- Only doctors whose Doctor profile exists and whose User is active with role `DOCTOR` are listed.
- Public projections never include password hashes, token versions, private fields or doctor email addresses.
- User input is escaped before any regular expression is built. Sorting uses a server-side allowlist.
- Invalid query values return 422 with `errors: [{ field, message }]`.
- `date` before today (UTC) or more than 366 days ahead returns 422.

### `GET /api/doctors/:doctorId/slots`

- Returns `{ doctor, date, timezone: "UTC", slots: [{ startTime, endTime, status }], summary: { total, available, booked, unavailable } }`.
- Status values: `AVAILABLE`, `BOOKED` (overlaps a `PENDING` or `CONFIRMED` appointment), `UNAVAILABLE` (overlaps an active, unexpired SlotHold).
- Slots come from active schedules for the UTC weekday, in chronological order. Slots that have already started are omitted when the date is today (UTC). Partial trailing slots are not generated. Overlapping schedules are merged with priority `BOOKED` > `UNAVAILABLE` > `AVAILABLE`.
- No patient identity or appointment detail is returned. The availability endpoint itself is read-only; placing holds and booking appointments use the Phase 05 endpoints (`/api/slots/hold` and `/api/appointments`).
- Unknown or inactive doctor: 404. Invalid doctor ID or date: 422.
- Calendar dates and weekly `HH:mm` schedules are interpreted in UTC. The client converts slot times to the visitor's local time and labels the local time zone.

### Frontend routes

| Path | Description |
| --- | --- |
| `/doctors` | Discovery page: search, filters, active filter chips, sort, result count, doctor cards, pagination, loading/empty/error states |
| `/doctors/:doctorId` | Doctor profile, weekly hours, date picker, slot list (`?date=YYYY-MM-DD`) and, for signed-in patients, slot hold, countdown and booking form |

- Discovery state lives in URL query parameters, so filters survive navigation and refresh.
- Search is debounced (350 ms) and also submits on Enter. Applying filters, sorting or clearing resets to page 1.
- Available slots are selectable buttons. Booked and unavailable slots are disabled and carry text labels, not only colour. Since Phase 05 a signed-in patient selects an available slot to hold it and complete the booking form; visitors are asked to sign in as a patient.
- `View Slots` on every doctor card opens that doctor's slot page with the selected date, and the back link restores the discovery query.

### Sample doctors (development only)

```bash
npm run seed:doctors
```

- Refuses to run when `NODE_ENV=production`.
- Creates 12 sample doctor accounts (one per specialty) only when the email and profile do not exist. Existing registered doctors are never duplicated or modified.
- Password comes from `SEED_DOCTOR_PASSWORD` (default `DoctorPass123`).

### Tests

- `server/tests/doctors.test.ts` - listing, active/inactive, search, regex safety, date and availability filters, fees, experience, sorting, pagination, invalid params/ID, profile, slot generation, schedule and appointment conflicts, active/expired holds, past slots, no-availability and privacy. Needs MongoDB.
- `client/src/__tests__/doctor-discovery.test.tsx` - listing, cards, search and debounce, filters, validation, sorting, pagination, chips, clear, mobile filter toggle and links.
- `client/src/__tests__/doctor-slots.test.tsx` - profile, slot states, visitor sign-in prompt, date change, loading, empty, error, not-found and back link.
- `server/tests/booking.test.ts` (Phase 05 and Phase 06) - hold creation by role, validation, conflict detection, genuinely concurrent hold requests, overlapping intervals, expired hold reclaim, ownership, release, booking, idempotency, duplicate concurrent booking, failure consistency, plus Phase 06 field validation (type, doctor, date, patient details, unexpected fields), doctor/schedule/duration checks, past appointments, hold state/ownership/doctor/date conflicts and failed-validation hold preservation. Needs MongoDB.
- `client/src/__tests__/doctor-booking.test.tsx` (Phase 05) - hold creation, pending state, countdown, expiration, booking success/failure, conflict refresh, refresh restore, duplicate submission prevention, release and role restriction.
- `client/src/__tests__/booking-validation.test.tsx` (Phase 06) - validation helpers, required-field errors, appointment type cards, inline patient validation and correction, date lock/mismatch, backend field error mapping, confirmation disabled/re-enabled states, hold expiry and keyboard accessibility.

## 12b. Slot locking and appointment booking (Phase 05)

### Endpoints

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| POST | `/api/slots/hold` | Active PATIENT | Atomically hold one available slot for five minutes |
| GET | `/api/slots/hold/:holdId` | Owning PATIENT | Current state of the patient's hold |
| DELETE | `/api/slots/hold/:holdId` | Owning PATIENT | Release a hold voluntarily (idempotent) |
| POST | `/api/appointments` | Active PATIENT | Convert a valid hold of the patient into a confirmed appointment |

All four endpoints require authentication, an active account and the `PATIENT` role. State-changing
requests use the existing double-submit CSRF protection and a per-patient rate limit. A patient
without a Patient profile receives 403.

### Hold creation

`POST /api/slots/hold` body (extra fields are rejected with 422):

```json
{ "doctorId": "6b2d...", "startTime": "2027-01-08T09:00:00.000Z" }
```

Success response (201, or 200 when the same patient repeats the request for the same active slot):

```json
{
  "success": true,
  "message": "Slot held successfully. Complete the booking within five minutes.",
  "data": {
    "hold": {
      "id": "6b2e...",
      "doctorId": "6b2d...",
      "startTime": "2027-01-08T09:00:00.000Z",
      "endTime": "2027-01-08T09:30:00.000Z",
      "lockedUntil": "2026-12-25T08:40:00.000Z",
      "createdAt": "2026-12-25T08:35:00.000Z",
      "status": "ACTIVE",
      "appointmentId": null
    }
  }
}
```

- The server validates the doctor (exists, active user with role `DOCTOR`), the future start time
  (not more than 366 days ahead) and that the time is a real slot of the doctor's active weekly
  UTC schedule. Client-supplied availability, fees or patient identity are never trusted.
- `startTime` in the response is the exact UTC slot start. The client shows it in local time.
- Errors: 401 unauthenticated, 403 wrong role/inactive/missing patient profile, 404 doctor or hold
  not found, 409 slot already booked / on hold / expired hold, 422 invalid input, 429 rate limit.

### Booking an appointment

`POST /api/appointments` body (Phase 06 adds doctor, date and patient confirmation fields):

```json
{
  "holdId": "6b2e...",
  "doctorId": "6b2d...",
  "appointmentDate": "2027-01-08",
  "type": "IN_PERSON",
  "patient": {
    "name": "Asha Rao",
    "email": "asha@example.com",
    "contact": "+91 98765 43210"
  }
}
```

Optional header `Idempotency-Key: <value>` (the web client sends a random key per hold).
Success response (201 for a new appointment, 200 for an idempotent replay with the same key):

```json
{
  "success": true,
  "message": "Appointment booked successfully",
  "data": {
    "appointment": {
      "id": "6b2f...",
      "doctorId": "6b2d...",
      "patientId": "6b30...",
      "startTime": "2027-01-08T09:00:00.000Z",
      "endTime": "2027-01-08T09:30:00.000Z",
      "type": "IN_PERSON",
      "status": "CONFIRMED",
      "createdAt": "2026-12-25T08:36:00.000Z",
      "doctor": { "id": "6b2d...", "name": "Dr. Rahul Mehta", "specialty": "Cardiology", "clinicLocation": null, "fees": 900 }
    }
  }
}
```

- The body is validated by a strict Zod schema (`holdId`, `doctorId`, `appointmentDate` in
  `YYYY-MM-DD`, `type` in `IN_PERSON`/`VIDEO`, `patient` with trimmed name, valid email and a
  contact number with 7 to 15 digits after separators). Unknown fields such as `startTime`,
  `endTime`, `status` or extra patient keys are rejected with 422. See section 12c for the full
  validation rules and error structure.
- The hold must exist, belong to the authenticated patient, be `ACTIVE` and have
  `lockedUntil > now`. Expired, released or consumed holds return 409. Another patient's hold
  returns 403.
- The submitted doctor must match the hold's doctor and the submitted appointment date must match
  the hold's UTC date and not be in the past (422 field errors otherwise).
- The doctor is rechecked as active; the slot is recomputed from the current schedule. The hold
  must still match the generated slot start and `slotDurationMinutes` exactly, which rejects
  incorrect, zero or negative durations and times outside the schedule with 409.
- Overlapping `PENDING`/`CONFIRMED` appointments and other patients' active holds are rechecked
  under the same database guard. The appointment is stored as `CONFIRMED`; the hold is marked
  consumed (`active: false`, `consumedAt`, `appointmentId`, `bookingKey`). A consumed hold cannot
  be reused.
- Failed validation, doctor checks, date checks or duration checks never consume the hold.
- A repeated request with the same `Idempotency-Key` returns the original appointment (200), so
  retries and double clicks do not create duplicates.

### Concurrency strategy

- A `scheduleLocks` document is the guard for one doctor and one UTC day
  (`doctor:<doctorId>:<YYYY-MM-DD>`). Hold creation and booking first acquire this guard with one
  atomic `findOneAndUpdate` upsert (`owner: null` or expired lease -> set a new random owner and a
  15 s lease). The deterministic `_id` makes a competing insert fail with duplicate key 11000,
  which retries with jitter for up to 4 s. This works across multiple server instances and on a
  standalone MongoDB server.
- Inside the guard, expired holds overlapping the slot are marked inactive, active holds and
  `PENDING`/`CONFIRMED` appointments are checked for overlap, and only then is the hold inserted.
  Because all writers for that doctor/day pass through the same document, two intervals that
  overlap without sharing a start time are also serialized.
- Partial unique indexes give a second database-level guard for exact slot identities:
  `unique_active_hold_slot` on `slotHolds { doctorId, startTime }` for `active: true`, and
  `unique_active_appointment_slot` on `appointments { doctorId, startTime }` for
  `PENDING`/`CONFIRMED`. Duplicate-key errors become safe 409 responses.
- Booking uses a MongoDB transaction when the deployment is a replica set or mongos
  (`hello.setName` or `msg: 'isdbgrid'`): appointment insert and hold consumption commit together.
  On a standalone server the two writes run under the same guard, and the appointment is deleted
  if consuming the hold fails, so no partial booking remains. The service never hides missing
  transaction support behind an unsafe fallback.

### Expiry

- A hold is active only while `active === true` AND `lockedUntil > now` (server time). MongoDB TTL
  deletion on `lockedUntil` is background cleanup only and is never the expiry decision.
- Availability queries filter `active: true` and `lockedUntil > now`, so an expired hold document
  that TTL has not removed yet does not block the slot. Creating a new hold marks overlapping
  expired documents inactive under the guard before inserting the replacement.
- Booking checks `lockedUntil <= now` and rejects with 409. The client calculates the countdown
  from the server's `lockedUntil` on every tick, so tab inactivity and refresh keep it correct.

### Frontend workflow

- On `/doctors/:doctorId`, a signed-in patient selects an available slot. The page calls
  `POST /api/slots/hold`, disables the slot buttons and shows `Reserving...` while pending. A 409
  response shows a clear message and reloads availability. No fake reservation is shown.
- After a successful hold, `BookingPanel` shows the selected doctor and slot, a live
  `Time remaining: MM:SS` countdown, patient details prefilled from the account, appointment type
  cards (`IN_PERSON` or `VIDEO`) and `Confirm booking` / `Release slot` buttons. Phase 06 upgrades
  this panel with inline validation and a two-column summary (section 12c).
- The active hold id and idempotency key are kept in `sessionStorage` (not the session token).
  After a page refresh the page calls `GET /api/slots/hold/:holdId` and restores the form only if
  the hold is still active and unexpired.
- When the countdown reaches zero, the submit button is disabled, the form is removed, an expired
  notice is shown and availability is reloaded. Release calls `DELETE /api/slots/hold/:holdId`.
- On successful booking a confirmation panel shows the appointment details, the form is removed
  and availability is reloaded (the slot now appears as `BOOKED`). On failure the form stays with
  the chosen values; the page rechecks `GET /api/slots/hold/:holdId` before another submission is
  allowed and clears the form if the hold expired or was consumed.

## 12c. Appointment form validation and premium booking UI (Phase 06)

### Booking request validation

`POST /api/appointments` uses `createAppointmentSchema` in
`server/src/validators/booking.validators.ts`. The object and nested `patient` object are strict.

| Field | Rules |
| --- | --- |
| `holdId` | Required 24-character hexadecimal ObjectId string |
| `doctorId` | Required ObjectId string; must exist, belong to an active doctor user and match the hold's doctor |
| `appointmentDate` | Required strict `YYYY-MM-DD` real calendar date; must equal the hold's UTC calendar date and must not be before today (UTC) |
| `type` | Required; exactly `IN_PERSON` or `VIDEO` |
| `patient.name` | Required; trimmed; 2 to 120 characters; whitespace-only rejected |
| `patient.email` | Required; trimmed and lowercased; maximum 254 characters; email format |
| `patient.contact` | Required; trimmed, repeated spaces collapsed; allowed phone characters; 7 to 15 digits after separators; maximum 30 input characters |
| Any other field | Rejected with 422 |

The appointment still links to the authenticated patient through `patientId`. Patient
confirmation details are validated for the booking form and are not duplicated on the Appointment
document; the Appointment model and database schema are unchanged in Phase 06.

### Appointment date and duration verification

- The server does not trust the browser date or clock. `appointmentDate` is compared with the UTC
day of `hold.startTime`, and `hold.startTime` is compared with server `now`; a past appointment
is rejected. This is checked before acquiring the doctor/day guard and again under the guard
immediately before writing.
- The guard covers one doctor and one UTC day. Under it the hold is re-read, the doctor is checked
  again (exists and active), and `computeSlotForStart` regenerates the slot from the current
  weekly schedule using `slotDurationMinutes`.
- `hold.endTime - hold.startTime` must be positive and must equal the generated slot duration and
  end time. Incorrect, zero or negative durations and times outside the schedule return 409 and
  never create an appointment. The request does not accept `startTime` or `endTime`, so the
  client cannot reserve an arbitrary interval.
- Final availability checks run under the same guard immediately before the write: overlapping
  active appointments, overlapping active holds of other patients, and the hold's consumed
  state/expiry. The Phase 05 lock and transaction/compensation rules are unchanged, so validation
  and creation cannot race.

### Booking error responses

| Status | When | Body |
| --- | --- | --- |
| 400 | Malformed JSON / bad request body | `{ success: false, message, ... }` |
| 401 | No valid session | `{ success: false, message }` |
| 403 | Wrong role, inactive account, missing patient profile, or another patient's hold | `{ success: false, message }` |
| 404 | Doctor or hold not found (including inactive doctor) | `{ success: false, message }` |
| 409 | Hold expired/released/consumed, slot already booked, hold by another patient, duration/date-time conflict | `{ success: false, message }` |
| 422 | Field validation failed | `{ success: false, message: "Validation failed", errors: [{ field, message }] }` |
| 500 | Unexpected server error (no stack or database details in production) | `{ success: false, message }` |

Field paths include `holdId`, `doctorId`, `appointmentDate`, `type`, `patient`, `patient.name`,
`patient.email` and `patient.contact`. The client maps these to the matching booking form fields
and shows a form-level message for anything else. Internal database errors are logged on the
server only and never returned to patients.

### Premium booking UI and client validation

- `BookingPanel` uses a two-column desktop layout: left side for appointment type, appointment date
  and time, patient information, validation and actions; right side for the appointment summary,
  doctor card, consultation fee, hold countdown and current booking status. Below 900 px the
  summary moves above the form as a compact block and below 600 px everything is one column.
- Design tokens for the booking panel use deep navy (`#0b2545`) for primary text and the confirm
  button, soft teal (`#0f8b8d`) for interactive elements and focus rings, white surfaces and a
  light mint summary background. Rounded cards, subtle shadows and restrained transitions are
  used; reduced-motion users get no spinner or transition animation.
- Appointment type is a required native radio group styled as selectable cards. Only `IN_PERSON`
  and `VIDEO` exist, each with an icon, title and short description. No option is preselected, so
  a patient must make a valid choice; the summary updates live.
- Appointment date and time come from the active hold. The date picker on the slot page is
  disabled while a hold is active, the booking date and time fields are read-only, and the client
  checks that the date is present, valid, not in the past and matches the hold's UTC date.
- Name, email and contact inputs are prefilled from the signed-in patient account and reuse the
  existing `validateName`, `validateEmail` and `validateContact` helpers from
  `client/src/utils/validation.ts` through `client/src/utils/bookingValidation.ts`. Errors appear
  inline below the field with an icon and text, use `role="alert"`, and are linked through
  `aria-invalid` and `aria-describedby`. Errors clear or update when the patient corrects input.
- On submit, all fields are validated. If several fields are invalid, a form-level error summary
  lists the messages and focus moves to the first invalid field (type card, date, name, email or
  contact). The Confirm button stays clickable before the first attempt so empty forms can be
  submitted to show validation; after a failed attempt it is disabled while the form is invalid,
  while submitting, while the hold is expired and while the hold status needs checking. It shows
  a spinner and `Booking appointment...` during submission and prevents duplicate requests.
- Server 422 errors are mapped to the matching inputs (`patient.email` etc.) and clear when the
  patient edits that field. Other errors show the safe server message and recheck the hold.
- The countdown uses the server `lockedUntil` timestamp on every tick and on focus/
  visibilitychange, shows a circular progress ring plus `Time remaining: MM:SS`, switches to a
  subtle amber state under one minute and a clear expired state at zero. It does not reset on
  re-render or tab inactivity. The countdown is only a UI aid; the backend verifies expiry on
  every booking request.

## 12d. Appointment management, cancellation and waitlist (Phase 07)

### Endpoints

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| GET | `/api/doctors/:doctorId/availability` | Public | Detailed availability for one UTC date or a date range (max 31 days) |
| POST | `/api/slots/hold`, GET/DELETE `/api/slots/hold/:holdId` | Owning PATIENT | Existing Phase 05 hold workflow, reused unchanged |
| POST | `/api/appointments` | PATIENT | Existing booking workflow; now also marks a matching waitlist entry `BOOKED` and emits `appointment:updated` |
| GET | `/api/appointments/me` | PATIENT | Own appointment history with filters, search, sorting and pagination |
| PATCH | `/api/appointments/:appointmentId/cancel` | Owning PATIENT | Concurrency-safe cancellation with policy, reason and waitlist processing |
| GET | `/api/doctor/appointments` | DOCTOR | Own schedule with today/upcoming/past/cancelled/all filters, date range, sorting and pagination |
| GET | `/api/admin/appointments` | ADMIN | All appointments with filters, search, sorting, pagination and real summary counts |
| POST | `/api/waitlist` | PATIENT | Join the waitlist for a doctor and UTC date |
| GET | `/api/waitlist/me` | PATIENT | Own waitlist entries and open offers; also expires overdue offers |
| PATCH | `/api/waitlist/entries/:entryId/decline` | Owning PATIENT | Decline an open offer and pass the slot to the next eligible patient |

All authenticated endpoints use the existing session authentication, active-account check and RBAC. Cancellation and waitlist state changes are CSRF-protected and rate-limited with the existing per-patient appointment limiter. Request bodies and queries are validated with strict Zod schemas; malformed IDs return 422 and unknown body fields are rejected.

### Doctor availability

`GET /api/doctors/:doctorId/availability?date=2027-01-08` or `?from=2027-01-08&to=2027-01-14`.

- Uses the existing slot generator and `scheduleLocks`-aware slot state logic; returns `AVAILABLE`, `BOOKED` and `HELD` slots (active appointments, active unexpired holds). Past slots are excluded.
- `date` and `from`/`to` cannot be combined. Ranges are limited to 31 UTC days and default to today (UTC).
- Response: `{ success, data: { doctor, from, to, timezone: "UTC", days: [{ date, slots: [{ startTime, endTime, status }], summary }], totals, summary } }`.
- `GET /api/doctors/:doctorId/slots?date=...` is unchanged for backward compatibility.

### Patient appointment history

`GET /api/appointments/me?filter=upcoming&type=VIDEO&search=mehta&page=1&limit=10&sort=asc`

- Returns only appointments where `patientId` is the authenticated patient's profile.
- `filter`: `upcoming` (default), `past`, `cancelled` or `all`. Upcoming is sorted chronologically ascending (`sort=asc` default); other filters default to newest first (`sort=desc`). `limit` is 1-50 (default 10).
- Each appointment includes `id`, `reference`, `doctorId`, `startTime`, `endTime`, `type`, `status`, `createdAt`, cancellation audit fields (`cancelledAt`, `cancellationReason`, `cancellationNote`), safe doctor details (`name`, `specialty`, `profileImageUrl`, `clinicLocation`, `fees`), and `canCancel` / `cancellationBlockedReason` computed from the cancellation policy.
- Response also includes `pagination`, real `summary` counts (`total`, `upcoming`, `past`, `cancelled`, `completed`), `policy: { cutoffMinutes }` and the applied `filters`.
- Search matches doctor name or specialty. Other patients' data is never queried or returned.

### Cancellation

`PATCH /api/appointments/:appointmentId/cancel` body (strict):

```json
{ "reason": "SCHEDULE_CONFLICT", "note": null }
```

- `reason` is optional on the backend: `SCHEDULE_CONFLICT`, `PERSONAL_REASONS`, `FEELING_BETTER`, `FOUND_ANOTHER_DOCTOR` or `OTHER`. `note` is optional, maximum 300 characters, and is accepted only with `reason: "OTHER"`.
- The patient must own the appointment. Already cancelled, completed, no-show, started or inside-cutoff appointments return 409 with a clear message. A repeated cancel of an already cancelled appointment is rejected safely as 409 and never creates a second record or waitlist offer.
- **Policy:** `CANCELLATION_CUTOFF_MINUTES` (default `60`). An appointment is eligible only while `startTime - now >= cutoff`. Set it to `0` to allow cancellation until the start time.
- **Concurrency:** the service acquires the existing doctor/UTC-day `ScheduleLock`, re-reads and rechecks status inside the lock, and updates the appointment conditionally to `CANCELLED` while recording `cancelledAt`, `cancelledBy`, `cancellationReason` and `cancellationNote`. The appointment document is preserved. The partial unique active appointment index no longer covers it, so the slot is immediately available again.
- On a replica set the cancellation and waitlist offer run in a transaction; on standalone MongoDB the same lock plus conditional update provides compensation without partial state. Waitlist processing is invoked under the same already-held lock with the cancelling patient excluded.
- Success response: `{ success: true, message, data: { appointment, slotReleased: true, waitlistOfferCreated, policy: { cutoffMinutes } } }`.
- Emits `appointment:updated` (`action: "cancelled"`) to the patient, doctor and admin rooms.

### Waitlist workflow

- `POST /api/waitlist` body `{ "doctorId": "<id>", "date": "2027-01-08" }`. One active entry (`WAITING` or `NOTIFIED`) per patient, doctor and UTC date is enforced by `unique_active_waitlist_entry`; a duplicate returns 409.
- When an appointment is cancelled, the released slot is offered to the first eligible waiting patient for the same doctor and UTC date. Eligibility is sorted by `priority` descending, then `joinedAt` ascending, then `_id`. Patients already busy at that time or the cancelling patient are skipped.
- The offer is claimed with one conditional atomic update (`WAITING` -> `NOTIFIED`) and protected by the partial unique index `unique_active_waitlist_offer` on `{ doctorId, offeredSlotStart }` for `status: NOTIFIED`. This prevents duplicate offers for the same slot. One open offer per slot is allowed.
- The entry records `offeredSlotStart`, `offeredSlotEnd`, `offerExpiresAt` (now + `WAITLIST_OFFER_WINDOW_MINUTES`, default 30), `notifiedAt` and `processedAt`. The patient receives the minimal `waitlist:offer` socket event.
- **No auto-confirmation.** The patient accepts by opening the doctor slots page and completing the existing hold + booking workflow. When that booking succeeds, `markWaitlistBooked` sets the matching active entry to `BOOKED`.
- Decline (`PATCH /api/waitlist/entries/:entryId/decline`) sets `CANCELLED` and offers the slot to the next candidate. Overdue offers are expired to `EXPIRED` by `expireOverdueOffers`, called from `GET /api/waitlist/me`, join and decline, and also when a booking attempt or waitlist check runs. Expiry passes the slot to the next eligible patient while excluding the expired patient from that immediate re-offer.
- Response entries include `id`, `doctorId`, `date`, `status`, `priority`, `joinedAt`, `notifiedAt`, `processedAt`, `offerStartTime`, `offerEndTime`, `offerExpiresAt` and safe doctor summary fields.

### Doctor schedule

`GET /api/doctor/appointments?filter=today&dateFrom=2027-01-01&dateTo=2027-01-07&page=1&limit=8&sortOrder=asc`

- Doctor-only. The doctor profile is resolved from the authenticated user; the query is always constrained to that doctor's `doctorId`, so one doctor can never read another doctor's schedule.
- `filter`: `today` (default, UTC day), `upcoming`, `past`, `cancelled`, `all`. Optional `dateFrom`/`dateTo` (UTC inclusive day range) override the timeline filter with the supplied range when present. Sorted by `startTime` ascending by default.
- Patient is exposed as display name only (`patient: { id, name }`). No email, password, token or account fields are returned.
- Response includes `appointments`, `pagination`, real `summary` (`total`, `today`, `upcoming`, `past`, `completed`, `cancelled`) and `filters`.

### Admin appointment management

`GET /api/admin/appointments?status=CONFIRMED&type=VIDEO&doctorId=...&patientId=...&specialty=Cardiology&dateFrom=2027-01-01&dateTo=2027-01-31&search=asha&page=1&limit=10&sortBy=startTime&sortOrder=desc`

- Admin-only. Returns appointments across all doctors with safe doctor summary and patient display name only (`patient: { id, name }`). Search matches doctor name, patient name and booking reference. `sortBy` is `startTime`, `createdAt` or `status`.
- Response includes `appointments`, `pagination`, global real `summary` (`total`, `pending`, `confirmed`, `cancelled`, `completed`, `today`) and applied `filters`. All filters and IDs are validated with Zod.

### Dashboard integration (Phase 07)

- **Patient dashboard** (`/patient/dashboard`): summary statistic cards, tabs for Upcoming / Past / Cancelled / All, search, type filter, paginated appointment cards with doctor details, prominent date/time, status badges, booking reference, details modal and a cancellation action only when `canCancel`. Cancellation opens a confirmation modal showing doctor, date/time, policy text, required reason selector and optional explanation for Other. Success shows a clear notice and refreshes history; failure keeps the appointment and shows the real server reason.
- **Waitlist offers** on the patient dashboard list open `NOTIFIED` entries with doctor, date, offered time, expiry, a `Book offered slot` link to `/doctors/:doctorId?date=YYYY-MM-DD` and a Decline action. The doctor slots page also has a patient-only `Join waitlist for this date` bar.
- **Doctor dashboard** (`/doctor/dashboard`): summary cards, today/upcoming/past/cancelled/all tabs, date selector for a daily schedule, date-grouped timeline cards with patient display name, type, reference and status, pagination and API refresh.
- **Admin dashboard** (`/admin/dashboard`): five metric cards from the API summary, search, status/type/doctor/specialty/date filters, sorting, responsive appointment table (cards on mobile via `data-label`), pagination and refresh.
- All dashboards re-fetch authoritative REST data on Socket.IO invalidation events, and provide a Refresh button and normal API flows when the socket is disconnected.

### Socket.IO (Phase 07)

- The existing authenticated Socket.IO server is reused. Handshake auth accepts `handshake.auth.token`, `Authorization: Bearer` or the HttpOnly `mc_auth` cookie. Invalid, revoked or inactive-user tokens are rejected.
- On connect, the server joins the socket to role-specific rooms: `patient:<patientId>`, `doctor:<doctorId>` or `admin`. No client can join another user's room.
- `appointment:updated` is sent to the owning patient room, the doctor room and the admin room. Payload: `{ appointmentId, doctorId, patientId, startTime, status, action }` where `action` is `created`, `cancelled` or `updated`. No names, contact details, notes or medical data are included.
- `waitlist:offer` is sent only to the offered patient's room. Payload: `{ entryId, doctorId, startTime, endTime, expiresAt }`.
- Clients never trust payloads as data; they use them as an invalidation signal and re-fetch through the REST API.

### Phase 07 tests

- `server/tests/appointments.test.ts` (23 tests): availability, patient history isolation and filters, cancellation success/ownership/status/policy/concurrency/slot release, waitlist priority, duplicate prevention, offer creation, decline and expiry handling, doctor schedule isolation, admin access and filters/pagination, role restrictions, invalid IDs.
- `server/tests/socket-appointments.test.ts` (4 tests): unauthenticated rejection, cookie handshake, cancel event fan-out and minimal payload, created event fan-out.
- `client/src/__tests__/appointment-management.test.tsx` (15 tests): patient history rendering, loading/empty/error states, tabs/filter/search/pagination, details dialog, cancellation modal validation, success/failure, waitlist offer and decline, Socket.IO refresh, doctor schedule/filters/date/empty, admin metrics/table/mobile labels/search/filters/pagination/empty.
- Run everything from the project root with `unset PORT; npm test --workspace server` (or set `PORT=4000`) and `npm test --workspace client`.

## 13. Database models and tests (Phase 02)

- Schema documentation: `docs/DATABASE_SCHEMA.md`.
- Initialize the database (creates indexes, keeps existing data): `npm run db:init`.
- Run the server tests (MongoDB must be running, uses the `mediconnect_test` database):
  `npm run test:server`.

## Next phases (not implemented in Phase 07)

Phase 07 completes appointment management, cancellation, waitlist offers, doctor/admin schedules,
premium dashboards and live invalidation events. Later phases will add: queue token allocation,
appointment QR codes, production real-time notification delivery and adapters, payments, video
consultation, prescriptions and medical records, doctor reviews and password reset. See
`docs/architecture.md` and `docs/DATABASE_SCHEMA.md`.
