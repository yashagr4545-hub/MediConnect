# MediConnect Architecture

This document describes the foundation (Phase 01), the database schema (Phase 02), the
authentication system (Phase 03), doctor discovery and slot availability (Phase 04),
concurrency-safe slot locking with appointment booking (Phase 05) and appointment form
validation with the premium booking UI (Phase 06). It covers the structure, the main data flows
and the rules future phases must follow. It contains **no** full dashboards or admin features.

## 1. System overview

```text
+---------------------------+          HTTPS / JSON          +-----------------------------+
|  Browser                  |  --------------------------->  |  server/ (Node.js)          |
|  client/ (React + Vite)   |  <---------------------------  |  Express REST API           |
|                           |                                |  Socket.IO                  |
|  apiClient (Axios)        |  ========= WebSocket ========> |  Socket.IO (same HTTP server)|
|  socketClient (Socket.IO) |                                |  Mongoose ODM               |
+---------------------------+                                +--------------+--------------+
                                                                            |
                                                                            v
                                                                  +-------------------+
                                                                  |  MongoDB          |
                                                                  +-------------------+
```

- The client and the server are separate applications in one npm workspace.
- The server is stateless apart from the database connection. It can be scaled behind a load
  balancer; Socket.IO then needs a shared adapter (for example Redis) - planned, not added yet.
- All client communication uses two channels: REST for request/response, Socket.IO for server
  push. Both share the same origin and the same JWT access token.

## 2. Frontend architecture

| Folder | Responsibility |
| --- | --- |
| `src/main.tsx` | Entry point: React root, `BrowserRouter`, global CSS |
| `src/App.tsx` | Root component. Global providers go here |
| `src/routes/` | `paths.ts` holds route constants; `AppRoutes.tsx` holds the route table |
| `src/layouts/` | Page shells. `RootLayout.tsx` renders header, `<Outlet />` and footer |
| `src/pages/` | One component per route (`HomePage`, `DoctorDiscoveryPage`, `DoctorSlotsPage`, `LoginPage`, `RegisterPage`, three dashboard placeholders, `NotFoundPage`) |
| `src/components/` | Reusable UI: auth layout, form fields, password input, role selector, alerts, loading states, `ProtectedRoute`, `PublicOnlyRoute`, `DashboardLayout`, `SiteHeader`, `DoctorCard`, `DoctorCardSkeleton`, `DoctorAvatar`, `DoctorFilters`, `Pagination`, `BookingPanel` |
| `src/services/` | `apiClient.ts` (Axios + CSRF header), `authService.ts`, `doctorService.ts`, `bookingService.ts`, `socketClient.ts` |
| `src/hooks/` | Custom hooks (empty in Phase 03) |
| `src/context/` | `AuthContext.tsx`: session restore through `/api/auth/me`, login, register, logout, one-time notice |
| `src/types/` | API envelope, auth roles and user types, doctor listing/profile/slot types, slot hold and appointment types |
| `src/utils/env.ts` | Central environment configuration and validation |
| `src/utils/date.ts` | UTC date helpers, local time formatting and time zone name for slot display |
| `src/utils/validation.ts` | Shared client field validators (name, email, contact, password, doctor fields) |
| `src/utils/bookingValidation.ts` | Booking form validation rules reusing the shared validators; date/type checks; server field mapping |
| `src/styles/global.css` | Base styles, page styles and the Phase 06 premium booking theme |

Rules:

- Pages do not call Axios directly with a full URL. They use services, which use `apiClient`.
- One Axios instance (`apiClient`) and one Socket.IO instance (`socketClient`) exist per app.
- The browser session uses only the `mc_auth` HttpOnly cookie set by the server. No token is
  stored in `localStorage` or `sessionStorage`. For non-browser clients, `setAccessTokenProvider`
  can attach an `Authorization: Bearer` header, but the browser flow does not use it.
- State-changing requests echo the readable `mc_csrf` cookie in the `X-CSRF-Token` header.
- Protected routes use `ProtectedRoute` and public-only routes use `PublicOnlyRoute`. Both show a
  loading state while the session check is pending, so no content flashes.
- Only `VITE_*` variables are available in the browser. Secrets never belong in `client/`.
- The final visual design is a later phase. Phase 01 uses semantic HTML and minimal CSS.

## 3. Backend architecture

Request flow:

```text
Request
  -> helmet (security headers)
  -> cors (origin allow-list from CLIENT_URL)
  -> express.json / express.urlencoded (10kb limit)
  -> morgan (HTTP access log)
  -> /api rate limiter (express-rate-limit)
  -> route-specific middleware: validate(...) -> authenticate -> authorize(...)
  -> controller
  -> service
  -> model / database
  -> sendSuccess / sendFailure
  -> (on error) errorHandler
```

| Folder | Responsibility |
| --- | --- |
| `src/app.ts` | Builds the Express app. No port is opened here, so tests can import it |
| `src/server.ts` | Creates the HTTP server, attaches Socket.IO, connects MongoDB, handles shutdown |
| `src/config/` | `env.ts` (validated environment), `database.ts` (Mongoose), `cors.ts` (origins) |
| `src/routes/` | Routers only. `index.ts` mounts feature routers under `/api` |
| `src/controllers/` | Read the request, call a service, send the response. No business logic |
| `src/services/` | Business logic. No `req` or `res` objects |
| `src/models/` | Mongoose schemas and models for the seven domain collections plus `ScheduleLock` (concurrency guard) |
| `src/middleware/` | `authenticate`, `authorize`, `validate`, `apiRateLimiter`, `notFoundHandler`, `errorHandler` |
| `src/validators/` | Zod schemas for request body, params and query (empty in Phase 01) |
| `src/sockets/` | Socket.IO server setup, auth middleware, event names, connection handlers |
| `src/utils/` | `ApiError`, `apiResponse`, `jwt`, `password`, `qrcode`, `logger`, `databaseValidators` |
| `src/constants/` | `ROLES` (`PATIENT`, `DOCTOR`, `ADMIN`) |
| `src/types/` | Response envelope types and Express/Socket.IO type extensions |

### API response envelope

Every endpoint returns the same shape:

```json
{ "success": true, "message": "Human readable text", "data": { } }
```

```json
{ "success": false, "message": "Human readable text", "errors": [{ "field": "email", "message": "Invalid email" }] }
```

- `sendSuccess(res, statusCode, message, data)` for success.
- `sendFailure(res, statusCode, message, { data, errors })` for failures that must still carry data
  (used by `/api/health/database` when MongoDB is down).
- Errors are raised as `ApiError`. The central `errorHandler` formats them. Unknown errors return
  a generic HTTP 500 message. Stack traces appear in development responses only, never in
  production.

### Error handling and safety

- Unknown routes return HTTP 404 with the standard envelope.
- Malformed JSON returns HTTP 400; bodies larger than 10kb return HTTP 413.
- CORS rejects unknown origins with HTTP 403.
- Rate limit returns HTTP 429.
- Error logs include the method, path and message only. Request bodies, passwords, tokens and
  patient data are never logged.
- In production, `x-powered-by` is disabled and `trust proxy` is set to 1 for correct client IPs.

## 4. Database connection flow

1. `server.ts` starts the HTTP server first, so health endpoints answer during a slow connection.
2. `connectToDatabase()` reads `MONGODB_URI` from the validated environment.
3. If `MONGODB_URI` is missing: a warning is logged and status is `not-configured`.
4. Otherwise Mongoose connects with `serverSelectionTimeoutMS: 10000`, `maxPoolSize: 10` and
   `autoIndex` disabled in production.
5. Event listeners log `connected`, `reconnected` and `disconnected`, and log `error` messages
   without the connection string.
6. An initial connection failure is logged. It does not crash the server; `/api/health/database`
   reports the problem. Mongoose re-establishes a lost connection automatically.
7. On `SIGINT` or `SIGTERM` the server closes Socket.IO and the HTTP server, then closes the
   Mongoose connection, with a 10 second forced-exit timeout.

`getDatabaseStatus()` returns only `status`, `readyState` and, when connected, the database name.
It never returns credentials, hosts or the URI.

Models (Phase 02): `User` (`users`), `Doctor` (`doctors`), `Patient` (`patients`),
`Appointment` (`appointments`), `SlotHold` (`slotHolds`), `Waitlist` (`waitlist`) and `Queue`
(`queue`). A doctor's availability is an array of schedules inside the Doctor document.
`npm run db:init` creates all declared indexes safely. See `docs/DATABASE_SCHEMA.md` for fields,
indexes, relationships, validation and tests.

## 5. Authentication architecture (Phase 03)

### Session flow

```text
Browser (client/)                              Server (server/)
  |  POST /api/auth/login  {email,password} -->  auth.controller -> auth.service
  |                                               bcrypt.compare -> signAccessToken({sub,role,email,tv})
  |  <-- 200 user+profile, Set-Cookie: mc_auth (HttpOnly), mc_csrf (readable)
  |  GET /api/auth/me  (cookie sent) ---------->  authenticate (loads user from DB, checks tv)
  |  <-- 200 user+profile from the database
  |  POST /api/auth/logout  X-CSRF-Token ------>  csrfProtection -> $inc User.tokenVersion, clear cookies
```

- One session strategy: the JWT lives only in the HttpOnly `mc_auth` cookie
  (`SameSite` from `COOKIE_SAME_SITE`, `Secure` in production, `Path=/`, `Max-Age` from
  `JWT_EXPIRES_IN`). The token is never returned in a response body.
- CSRF: double-submit cookie. `mc_csrf` is readable by JavaScript; every non-GET request that
  carries `mc_auth` must echo its value in the `X-CSRF-Token` header. Bearer-only requests skip
  this check.
- Logout revokes all tokens of the user by incrementing `User.tokenVersion`. `authenticate`
  compares the token `tv` claim with the database value, so old tokens fail with 401.
- `Authorization: Bearer <token>` is accepted for non-browser clients and tests.

### Code map

| Piece | File | Purpose |
| --- | --- | --- |
| Sign token | `utils/jwt.ts` `signAccessToken` | HS256, issuer `mediconnect-api`, audience `mediconnect-client`, expiry from `JWT_EXPIRES_IN`, `tv` claim |
| Verify token | `utils/jwt.ts` `verifyAccessToken` | Checks signature, algorithm, issuer, audience, expiry and role |
| Cookies | `utils/cookies.ts` | Cookie names, duration parsing, `readCookie`, `setAuthCookies`, `clearAuthCookies` |
| Hash password | `utils/password.ts` `hashPassword` | bcrypt, 12 salt rounds |
| Check password | `utils/password.ts` `verifyPassword` | `bcrypt.compare`; a dummy hash keeps timing similar for unknown emails |
| Validation | `validators/auth.validators.ts` | Zod schemas for register and login, password policy |
| Business logic | `services/auth.service.ts` | Register (transaction with rollback fallback), login, logout revocation, current user |
| Endpoints | `controllers/auth.controller.ts`, `routes/auth.routes.ts` | `/api/auth/register`, `/login`, `/logout`, `/me` |
| Require login | `middleware/auth.ts` `authenticate` | Reads cookie then Bearer header, verifies JWT, loads user from DB, checks `tokenVersion`, sets `req.user` |
| Active account | `middleware/auth.ts` `requireActiveUser` | Rejects `isActive === false` with 403 |
| Require role | `middleware/authorize.ts` `authorizeRoles(...roles)` (alias `authorize`) | Allows only the listed roles |
| CSRF | `middleware/csrf.ts` `csrfProtection` | Double-submit cookie check for non-GET requests with `mc_auth` |
| Rate limits | `middleware/rateLimit.ts` | `loginRateLimiter`, `registerRateLimiter` per IP |
| Admin script | `server/scripts/create-admin.ts` | Creates or updates an ADMIN account (`npm run create:admin`) |

Roles: `PATIENT`, `DOCTOR`, `ADMIN` (`constants/roles.ts`). Roles always come from the user
record loaded from the database by `authenticate`; a role in the body, headers or client storage
is ignored.

### Security rules

- `JWT_SECRET` comes from the environment, must be at least 32 characters and never appears in
  code, logs or responses.
- Only bcrypt hashes are stored (`User.passwordHash`, `select: false`). Plaintext passwords are
  never stored and never returned.
- Public registration accepts only PATIENT and DOCTOR. ADMIN accounts come only from the script.
- Registration writes User and Patient/Doctor profile in one transaction
  (`session.withTransaction`). If the server does not support transactions (standalone MongoDB),
  a failed profile write deletes the new User.
- Duplicate email returns 409. Login returns the same 401 message for unknown email and wrong
  password. An inactive account gets 403 only after a correct password.
- Token verification accepts only HS256 and checks issuer and audience.
- 401 and 403 messages do not reveal whether a token is expired, malformed or forged.
- `authenticate` loads the user from the database on every request. A deleted user or an old
  `tokenVersion` gets 401. Socket.IO auth does the same check.
- Registration and login have stricter IP rate limits (`AUTH_RATE_LIMIT_*`).

### Route guard usage

```ts
router.patch(
  '/doctors/:id/availability',
  authenticate,
  requireActiveUser,
  authorizeRoles(ROLES.DOCTOR, ROLES.ADMIN),
  validate({ params: doctorIdParamSchema, body: availabilitySchema }),
  updateAvailability,
);
```

## 6. REST communication

- Base URL: `VITE_API_URL` (default `http://localhost:4000/api`).
- Client: `client/src/services/apiClient.ts` (Axios, 15 second timeout, JSON headers).
- Request interceptor adds `Authorization: Bearer <token>` when a token provider is registered.
- Response interceptor rejects with the original Axios error. `getApiErrorMessage(error)` returns
  the server's safe `message` for display.
- Server routes live in `server/src/routes/`, mounted in `routes/index.ts` under `/api`.
- Validation uses Zod with `validate({ body, params, query })`. On failure the response is HTTP 422
  with `errors: [{ field, message }]`.

### Current endpoints

| Method | Path | Success | Description |
| --- | --- | --- | --- |
| GET | `/api/health` | 200 | API process is running |
| GET | `/api/health/database` | 200 / 503 | MongoDB connection status (safe fields only) |
| POST | `/api/auth/register` | 201 | Create a PATIENT or DOCTOR account and profile (no session) |
| POST | `/api/auth/login` | 200 | Verify credentials and set session cookies |
| POST | `/api/auth/logout` | 200 | Revoke the user's tokens and clear cookies (CSRF protected) |
| GET | `/api/auth/me` | 200 | Current user and profile (requires cookie or Bearer token) |
| GET | `/api/doctors` | 200 | Paginated, searchable, filterable and sortable list of active doctors (Phase 04) |
| GET | `/api/doctors/:doctorId` | 200 | Public profile of one active doctor (Phase 04) |
| GET | `/api/doctors/:doctorId/slots?date=YYYY-MM-DD` | 200 | Read-only slot availability for a UTC date (Phase 04) |
| POST | `/api/slots/hold` | 201 | Create a five-minute hold on an available slot (Phase 05) |
| GET | `/api/slots/hold/:holdId` | 200 | Current state of the patient's own hold (Phase 05) |
| DELETE | `/api/slots/hold/:holdId` | 200 | Release the patient's hold; idempotent (Phase 05) |
| POST | `/api/appointments` | 201 | Convert a valid hold into a confirmed appointment; validates doctor, date, type and patient details; idempotent replay returns 200; emits `appointment:updated` and fulfils a matching waitlist entry (Phase 05/06/07) |
| GET | `/api/doctors/:doctorId/availability` | 200 | Detailed availability for a date or up to 31 UTC days (Phase 07) |
| GET | `/api/appointments/me` | 200 | Patient's own appointment history, filters, search, pagination and cancellation policy flags (Phase 07) |
| PATCH | `/api/appointments/:appointmentId/cancel` | 200 | Concurrency-safe patient cancellation with policy, reason, slot release and waitlist offer (Phase 07) |
| GET | `/api/doctor/appointments` | 200 | Doctor's own schedule with timeline/date filters, sorting and pagination (Phase 07) |
| GET | `/api/admin/appointments` | 200 | All appointments with admin filters, search, sorting, pagination and summary counts (Phase 07) |
| POST | `/api/waitlist` | 201 | Join the waitlist for a doctor and UTC date (Phase 07) |
| GET | `/api/waitlist/me` | 200 | Patient's waitlist entries and open offers; expires overdue offers (Phase 07) |
| PATCH | `/api/waitlist/entries/:entryId/decline` | 200 | Decline an open offer; passes the slot to the next eligible patient (Phase 07) |

Auth error codes: 401 (no/invalid/expired/revoked token or wrong credentials), 403 (wrong role,
inactive account, missing CSRF token, disallowed origin, another patient's hold), 404 (doctor or
hold not found), 409 (duplicate email, slot conflict, expired/used hold), 422 (validation failed),
429 (rate limit).

## 6a. Doctor discovery and slot availability (Phase 04)

### Code map

| Piece | File | Purpose |
| --- | --- | --- |
| Validation | `validators/doctor.validators.ts` | Zod schemas for list query, doctor ID and slot date (`page`, `limit` max 50, sort allowlist) |
| Slot logic | `services/slot.service.ts` | UTC date validation, pure slot generation, batched availability for many doctors |
| Doctor logic | `services/doctor.service.ts` | Aggregation for listing, safe public DTOs, profile and slot orchestration |
| Endpoints | `controllers/doctor.controller.ts`, `routes/doctor.routes.ts` | `/api/doctors`, `/api/doctors/:doctorId`, `/api/doctors/:doctorId/slots` |
| Date helpers | `utils/date.ts` | ISO date parsing, UTC day ranges, `HH:mm` to minutes |
| Seed script | `server/scripts/seed-doctors.ts` | Development-only sample doctors (`npm run seed:doctors`); refuses production, idempotent |
| Client service | `client/src/services/doctorService.ts` | Typed `listDoctors`, `getDoctor`, `getDoctorSlots` with `AbortSignal` support |

### Listing flow

1. `validate({ query: doctorListQuerySchema })` normalizes empty strings, applies defaults and
escapes nothing at this stage. Invalid values return 422.
2. The service builds a filter on the `doctors` collection and joins `users` with `$lookup` on
   `userId`. Only `user.isActive === true` and `user.role === 'DOCTOR'` are kept.
3. Free-text search is escaped with a helper before building a `RegExp` (case-insensitive), so
   user input cannot inject regular expression syntax. `specialty` is matched exactly,
   case-insensitively. Fees and experience use numeric range comparisons.
4. Sorting is mapped through an allowlist to MongoDB sort specs. `name` sorts on a computed
   lowercase field. `recommended` is experience high to low, then fees low to high.
5. When no availability filter is requested, `$facet` computes total count, paginated page and
   distinct specialties at the database level. When `available` is given (it requires `date`),
   all matching doctors are loaded once, availability for that date is computed in two batched
   queries (appointments and active holds for all matched doctor IDs, never N+1), filtered in
   memory and then sliced to the requested page.
6. The response uses the standard envelope with `{ doctors, pagination, filters, specialties }`.

### Slot generation rules

- Selected date and weekly `HH:mm` schedules are interpreted in UTC. Slot `startTime` and
  `endTime` are returned as ISO UTC timestamps. The client formats them in the visitor's local
  time and shows the local time zone name.
- Date validation rejects invalid dates, dates before today (UTC) and dates more than 366 days
  ahead with 422.
- Generation walks each active schedule for the UTC weekday in `slotDurationMinutes` steps.
  A trailing partial interval is not generated. Overlapping schedules are merged; status
  priority is `BOOKED` > `UNAVAILABLE` > `AVAILABLE`.
- `BOOKED`: overlaps a `PENDING` or `CONFIRMED` appointment of the doctor. Cancelled, completed
  and no-show appointments do not block slots.
- `UNAVAILABLE`: overlaps a SlotHold with `lockedUntil > now` (the TTL monitor can lag, so expiry
  is checked explicitly).
- Already-started slots (`startTime <= now`) are omitted for today's date.
- Slot responses contain no patient identifiers or appointment details. The availability endpoint
  itself is read-only and does not create appointments or SlotHolds. Phase 05 adds the mutating
  hold and booking endpoints described in section 6b.
- `GET /api/doctors/:doctorId` and the slots endpoint look up the doctor with the same active
  user check and return 404 for missing or inactive doctors.

### Frontend discovery flow

- `/doctors` keeps all discovery state in URL query parameters (`search`, `specialty`, `date`,
  `availability`, `minFees`, `maxFees`, `minExperience`, `sort`, `page`). Results are fetched from
  `GET /api/doctors` with an `AbortController`, so stale requests are canceled.
- Search input is debounced (350 ms) and submits on Enter. It preserves active filters.
- `DoctorFilters` keeps a draft form; applying validates the fee range and date/availability
  dependency, then updates the URL and resets to page 1. Active chips remove one filter at a
  time. On narrow screens the filter panel is collapsed behind an accessible toggle.
- `View Slots` links to `/doctors/:doctorId?date=...` and passes the current discovery query in
  router state so the back link restores it.
- `/doctors/:doctorId` loads the public profile and slots for the date (default: today UTC).
  Available slots are `aria-pressed` buttons; booked and unavailable slots are disabled and show
  text status labels. Phase 05 adds slot hold and booking behaviour on this page (section 6b).

## 6b. Concurrency-safe slot locking and booking (Phase 05)

### Code map

| Piece | File | Purpose |
| --- | --- | --- |
| Lock model | `models/ScheduleLock.model.ts` | One guard document per doctor and UTC day; TTL index on `expiresAt` |
| Guard service | `services/scheduleLock.service.ts` | `withScheduleLock(key, task)`: atomic upsert lease, retries duplicate-key/lease waits, releases in `finally` |
| Booking service | `services/booking.service.ts` | Hold creation, hold read/release, appointment conversion, expiry and overlap rules, transaction/compensation |
| Validators | `validators/booking.validators.ts` | Zod schemas for hold body, hold ID params, appointment body (strict objects, ISO instant, appointment date, doctor ID and normalized patient details) |
| Endpoints | `controllers/booking.controller.ts`, `routes/slot.routes.ts`, `routes/appointment.routes.ts` | `/api/slots/hold`, `/api/slots/hold/:holdId`, `/api/appointments` |
| Rate limits | `middleware/rateLimit.ts` | `holdRateLimiter`, `appointmentRateLimiter` keyed by authenticated user |
| Availability update | `services/slot.service.ts` | Slot conflicts require `active: true` AND `lockedUntil > now` for holds |
| Client service | `client/src/services/bookingService.ts` | `createSlotHold`, `getSlotHold`, `releaseSlotHold`, `createAppointment` |
| Client UI | `client/src/components/BookingPanel.tsx`, `client/src/pages/DoctorSlotsPage.tsx`, `client/src/utils/bookingValidation.ts` | Hold selection, countdown, validated booking form, summary, confirmation, refresh restore |

### Hold workflow

1. Only an authenticated active `PATIENT` with a Patient profile can call the hold endpoints.
   `csrfProtection` and the per-patient hold rate limit run before validation.
2. `validate({ body: createSlotHoldSchema })` accepts only `doctorId` and an ISO-8601 instant
   `startTime`. Extra fields are rejected (422).
3. The service validates that `startTime` is in the future, at most 366 days ahead, and is an
   exact generated slot of the doctor's active weekly UTC schedule. The doctor and the linked
   `User` must exist and be active with role `DOCTOR` (otherwise 404).
4. Under `withScheduleLock('doctor:<doctorId>:<UTC date>')`:
   - expired overlapping holds (`active: true`, `lockedUntil <= now`) are marked `active: false`
     with `releasedAt = now`;
   - the patient's own active hold for the exact slot returns 200 with that hold (idempotent);
   - any other active overlapping hold returns 409;
   - any overlapping `PENDING`/`CONFIRMED` appointment returns 409;
   - a new hold is inserted with `lockedUntil = now + SLOT_HOLD_DURATION_MS` (default five
     minutes, fixed to five minutes in production).
5. Duplicate-key errors from the partial unique index `unique_active_hold_slot` become 409.

### Why double booking is prevented

- **Serialization:** every hold creation and booking for one doctor and UTC day must own the same
  `scheduleLocks` document. Ownership is granted by one atomic `findOneAndUpdate` upsert with a
  deterministic `_id` and a short lease. Concurrent requests from the same or different server
  instances either win the guard or retry, so check-then-write is never interleaved.
- **Overlap, not only equal start:** after acquiring the guard, conflicts are checked with range
  predicates (`startTime < newEnd` AND `endTime > newStart`) against active holds and active
  appointments. Overlapping schedules that produce different start times are therefore safe.
- **Database constraints:** `unique_active_hold_slot` (partial on `active: true`) and
  `unique_active_appointment_slot` (partial on `status` in `PENDING`, `CONFIRMED`) reject exact
  duplicate active documents even if another code path forgets the guard. Expired/released holds
  and cancelled/completed appointments are outside the partial indexes, so they never block a
  reclaimed slot.
- **No silent downgrade:** the guard lease works on standalone MongoDB and replica sets. For
  booking, the service checks `hello` to detect replica set/mongos and uses a transaction for the
  appointment insert and hold consumption. On standalone it uses the same guard plus a
  compensating `deleteOne` when the hold update fails. If transaction support was detected but
  the transaction fails with an unsupported error, the request fails with 503; it never falls
  back to an unguarded flow.

### Hold expiry and release

- Expiry is evaluated from server time on every read: a hold is active only when
  `active === true` and `lockedUntil > now`. The TTL index on `lockedUntil` is background cleanup
  only and can lag.
- `GET /api/slots/hold/:holdId` returns `status`: `ACTIVE`, `CONSUMED`, `RELEASED` or `EXPIRED`, and
  only for the owning patient (another patient gets 403, a missing id gets 404).
- `DELETE /api/slots/hold/:holdId` is idempotent for released/expired holds, returns 409 for a
  consumed hold, and cannot release another patient's hold (403). Release sets `active: false`
  and `releasedAt`, so availability immediately shows the slot again.

### Booking workflow

1. `POST /api/appointments` requires an active `PATIENT`, passes CSRF and the booking rate limit,
   and validates `{ holdId, doctorId, appointmentDate, type, patient: { name, email, contact } }`.
   `type` is `IN_PERSON` or `VIDEO`; the other Phase 06 rules are in section 6c. An optional
   `Idempotency-Key` header is read (max 100 characters).
2. The hold is loaded and ownership checked (403 for another patient, 404 if missing). The
   submitted doctor and appointment date must match the hold (422 field errors otherwise). Its
   doctor and UTC date select the same guard as hold creation.
3. Under the guard, the hold is re-read. A consumed hold with the same `Idempotency-Key` as
   `bookingKey` returns the original appointment (200). Other consumed, released, expired or
   already-started holds return 409.
4. The doctor is rechecked as active; the hold duration must be positive, and the slot is
   recomputed from the current schedule. The generated slot start and end/duration must still
   match the hold interval exactly. Overlapping active appointments and other active holds are
   rechecked. All of these checks run immediately before the write, under the guard.
5. An appointment with status `CONFIRMED` is created, and the hold is consumed with
   `active: false`, `consumedAt`, `appointmentId` and `bookingKey`. With a replica set/mongos both
   writes are in one transaction. On standalone the appointment is removed if the hold update
   fails. Duplicate-key and write-conflict errors map to safe 409 responses.
6. The response returns the appointment with a minimal doctor summary (id, name, specialty,
   clinic location, fees). Availability then shows the slot as `BOOKED`. Validation and conflict
   failures before the write leave the hold untouched.

### Frontend booking flow

- `DoctorSlotsPage` checks the session through `useAuth`. Visitors and non-patient accounts see
  a clear message when they click an available slot; a visitor also gets links to `/login` (with
  the current URL in router state so login returns to the page) and `/register`.
- A patient click calls `createSlotHold`. While pending, all slot buttons are disabled and the
  clicked slot shows `Reserving...`. A 409 shows the server message and reloads availability.
- On success the hold id, date and a random idempotency key are stored in `sessionStorage` under
  `mediconnect.slotHold.<doctorId>`. `BookingPanel` shows the selected slot, doctor, fee, patient
  details prefilled from the account, appointment type cards, inline validation and a countdown
  calculated from `lockedUntil` every second and on `focus`/`visibilitychange`. The submit handler
  has a ref guard and disables the button, so double clicks and retries send one request.
- When the countdown reaches 0, the page clears the hold, shows an expired notice and reloads
  slots. `Release slot` calls `DELETE /api/slots/hold/:holdId`. The date picker is disabled while
  a hold is active, so the appointment date cannot be changed independently of the held slot;
  release the hold first to pick another date.
- After a page refresh, if `sessionStorage` has a hold for the same doctor and date, the page
  calls `getSlotHold`; an active unexpired hold restores the form (same idempotency key), any
  other state clears storage and shows the matching notice.
- Successful booking shows a confirmation panel with doctor, local date/time, type, status and
  reference, clears the hold state and reloads slots. On failure the form values stay; the page
  calls `getSlotHold` before allowing another submission. If the recheck fails because of a
  network error, a `Check hold status` button blocks submission until the hold is verified.
- The panel keeps the existing neutral theme, semantic headings, labels, `role="timer"` with an
  accessible name, disabled states and text status labels (not colour only), and stacks controls
  on small screens.

## 6c. Appointment form validation and premium UI (Phase 06)

### Code map

| Piece | File | Purpose |
| --- | --- | --- |
| Server validators | `validators/booking.validators.ts` | Strict appointment schema: ObjectId checks, strict UTC date, enum type, normalized patient details, unexpected-field rejection |
| Server rules | `services/booking.service.ts` | Hold/ownership/doctor/date checks, positive and exact schedule duration, final availability recheck under the doctor/day guard |
| Client validators | `client/src/utils/bookingValidation.ts` | Reuses `validateName`, `validateEmail`, `validateContact`; appointment type/date rules; server field path mapping |
| Booking form and summary | `client/src/components/BookingPanel.tsx` | Radio cards, read-only date/time, patient fields, inline errors and error summary, focus management, countdown ring, summary panel |
| Slots page | `client/src/pages/DoctorSlotsPage.tsx` | Locks the date while a hold is active, maps backend `errors[]` to fields, clears field errors on edit, rechecks the hold on failure |
| Styles | `client/src/styles/global.css` | Phase 06 navy/teal/mint booking theme, two-column desktop layout, mobile summary order and reduced-motion rules |
| Tests | `server/tests/booking.test.ts`, `client/src/__tests__/booking-validation.test.tsx`, `client/src/__tests__/doctor-booking.test.tsx` | Backend validation and concurrency cases; frontend validation, error mapping, expiry and accessibility cases |

### Validation and error flow

- The client sends `holdId`, `doctorId`, `appointmentDate`, `type` and `patient { name, email, contact }`.
  It never sends `startTime`, `endTime` or `status`; the strict server schema rejects them with 422.
- Zod validation runs before the controller. Errors use the existing API envelope with
  `errors: [{ field, message }]`; nested patient fields use paths such as `patient.email`.
- `parseApiError` in `client/src/services/apiClient.ts` collects `errors[]` into `fieldErrors`.
  `DoctorSlotsPage` stores map-able keys (`type`, `appointmentDate`, `patient.*`) and passes them to
  `BookingPanel`, which displays them on the matching input, sets `aria-invalid`, focuses the first
  invalid field and clears a server error when the patient edits that field. Other errors stay in
  the form alert so the `Check hold status` recovery action remains available.
- Client validation runs on blur, on change after a field was touched or after a failed submit,
  and on submit for every field. Name, email and contact reuse the existing registration rules so
  there is one set of format rules on the client. Date and type use `bookingValidation.ts`.
- On submit the first invalid field receives focus (type card, appointment date, name, email or
  contact). When several fields are invalid, a form-level summary lists the messages. Field
  messages are `role="alert"` elements linked with `aria-describedby`; invalid fields also show
  text and an icon, not colour alone.

### Date and duration guarantees

- `appointmentDate` must be a strict real `YYYY-MM-DD` date, must equal the UTC calendar day of the
  hold start, and must not be before the server's current UTC day. The exact start and end times
  always come from the hold, never from the browser.
- Under the doctor/day guard, `computeSlotForStart` regenerates the hold start from the doctor's
  current active weekly schedule. The hold's `endTime - startTime` must be positive and must equal
  the generated slot start and end. A wrong duration, zero/negative duration or schedule change
  returns 409 before any write.
- Overlapping appointments and other patients' active holds are rechecked under the same guard;
  the partial unique indexes and transaction/compensation rules from Phase 05 remain in force.

### UI and accessibility summary

- Desktop is two columns inside the booking panel: form on the left; doctor card, appointment
  summary, fee, circular countdown and status chip on the right. Below 900 px the summary moves
  above the form; below 600 px it is one column with full-width 48-50 px controls.
- Deep navy is used for primary text and the confirm button, soft teal for interactive borders,
  selected cards, focus rings and progress, with white surfaces and a light mint summary.
- Appointment type cards are native radio inputs inside labels, so they are keyboard operable and
  grouped in a labelled fieldset. The date/time fields are read-only. The success message is
  shown only after the server returns the appointment; the button shows a spinner and is disabled
  while submitting.
- The countdown ring and `MM:SS` text use `role="timer"` with a full accessible label. Under one
  minute the ring and text change to an amber warning state with explanatory text; at zero the
  form is removed and an expired notice is shown. No flashing is used.

## 6d. Appointment management, cancellation and waitlist (Phase 07)

### Code map

| Piece | File | Purpose |
| --- | --- | --- |
| Validation | `validators/appointment.validators.ts`, `validators/waitlist.validators.ts` | Strict Zod schemas for cancel body/params, history/schedule/admin queries, waitlist join and decline |
| Availability | `services/slot.service.ts`, `services/doctor.service.ts` | `generateDetailedSlots` and `getDetailedAvailabilityForDoctor` reuse the existing generator and mark `AVAILABLE`, `BOOKED`, `HELD`; legacy `/slots` behaviour is unchanged |
| Management logic | `services/appointmentManagement.service.ts` | Central cancellation policy (`CANCELLATION_CUTOFF_MINUTES`), patient history aggregation, cancellation under `ScheduleLock`, doctor schedule and admin queries/summary |
| Waitlist logic | `services/waitlist.service.ts` | Join/list/decline, atomic offer claiming, priority ordering, expiry sweep and `markWaitlistBooked` |
| Booking integration | `services/booking.service.ts` | Existing booking flow emits `appointment:updated` and marks a matching active waitlist entry `BOOKED`; booking logic itself is reused unchanged |
| REST wiring | `controllers/appointment.controller.ts`, `controllers/waitlist.controller.ts`, `routes/appointment.routes.ts`, `routes/doctorSchedule.routes.ts`, `routes/admin.routes.ts`, `routes/waitlist.routes.ts` | Route-level auth, RBAC, CSRF, rate limits and validation |
| Emitter | `sockets/emitter.ts`, `sockets/events.ts` | Room names, `appointment:updated` and `waitlist:offer` events with minimal payloads |

### Cancellation flow

1. Authenticate, require an active `PATIENT`, validate `appointmentId` and body, and require ownership of the appointment.
2. Evaluate the policy (`PENDING`/`CONFIRMED`, not started and `startTime - now >= cutoff`). Ineligible states return 409 with a clear message.
3. Acquire the existing doctor/UTC-day `ScheduleLock`, then re-read the appointment and recheck ownership and status inside the lock. A concurrent second cancel sees `CANCELLED` and returns 409 without side effects.
4. Set `status: CANCELLED`, `cancelledAt`, `cancelledBy`, `cancellationReason` and `cancellationNote` conditionally on the previous active status. The appointment document is kept for history and audit. The slot becomes available because cancelled appointments are outside `unique_active_appointment_slot` and active overlap queries.
5. Trigger waitlist processing under the already-held lock with the cancelling patient excluded.
6. Emit `appointment:updated` with `action: 'cancelled'` to the patient, doctor and admin rooms.
7. Return `{ appointment, slotReleased: true, waitlistOfferCreated, policy }`. A transaction is used where supported; standalone MongoDB uses the same lock plus conditional update and compensation strategy as Phase 05.

### Waitlist offer flow

1. Expire overdue `NOTIFIED` offers conditionally (`EXPIRED`, `processedAt`) and pass each released slot to the next eligible patient while excluding the expired patient from that immediate re-offer.
2. If the slot is already booked, held or has an open offer, do nothing.
3. Find `WAITING` entries for the doctor and UTC date ordered by `priority` descending, `joinedAt` ascending, `_id` ascending; skip the excluded/cancelling patient and patients already busy at that time.
4. Claim the first candidate with an atomic `findOneAndUpdate` (`status: WAITING` -> `NOTIFIED`, offer fields and timestamps). The partial unique index `unique_active_waitlist_offer` on `{ doctorId, offeredSlotStart }` for `status: NOTIFIED` plus duplicate-key handling prevents two open offers for the same slot.
5. Emit `waitlist:offer` to `patient:<patientId>` only. No appointment is auto-created.
6. The patient accepts through the existing hold + booking workflow. A successful booking calls `markWaitlistBooked` and sets the active entry to `BOOKED`. Decline or expiry sets `CANCELLED`/`EXPIRED` and triggers the next candidate.

### Dashboard and realtime flow

- Patient, doctor and admin dashboards use only REST responses; metrics come from the server summaries.
- `useRealtimeRefresh` subscribes to `appointment:updated` and `waitlist:offer`, then calls the dashboard's authoritative loader again. The Refresh button and page loads are the API fallback when sockets are disconnected.
- Real-time events are invalidation hints only: payloads contain identifiers, start/end time, status/action or expiry and never patient names, notes, contact details or clinical data.

## 7. Socket.IO architecture

The Socket.IO server is attached to the same HTTP server and port as the REST API.

```text
Client connectSocket(token)                   Server
  |  handshake auth: { token }  ------------->  socketAuthMiddleware
  |                                               valid token of active user -> socket.data.user = { id, role }
  |                                               no token                    -> connection rejected
  |                                               invalid/revoked/inactive    -> connection rejected
  |  <----- connection event ------------------  connection.handler.ts
  |  emit system:ping ------------------------>  handler replies with acknowledgement + system:pong
  |  <----- disconnect ------------------------  logged
```

| File | Purpose |
| --- | --- |
| `server/src/sockets/index.ts` | Creates `Server`, applies CORS from `CLIENT_URL`, registers auth and handlers, closes cleanly |
| `server/src/sockets/socketAuth.ts` | Verifies a token from `handshake.auth.token`, the `Authorization` header or the HttpOnly `mc_auth` cookie |
| `server/src/sockets/events.ts` | Event name constants and payload types, including `appointment:updated` and `waitlist:offer` |
| `server/src/sockets/connection.handler.ts` | Per-connection handler; logs connect/disconnect and joins role-specific rooms |
| `server/src/sockets/emitter.ts` | Safe emitters for `appointment:updated` and `waitlist:offer`; no-op when Socket.IO is not initialised |
| `client/src/services/socketClient.ts` | Shared client: `getSocket`, `connectSocket(token)`, `disconnectSocket`, `resetSocket` |
| `client/src/hooks/useRealtimeRefresh.ts` | Listens for invalidation events and re-fetches authoritative data |

Phase 07 room rules:

- An authenticated socket joins exactly one role scope based on the database user and profile: `patient:<patientId>`, `doctor:<doctorId>` or `admin`.
- `appointment:updated` goes to the owning patient, the appointment doctor and the admin room. Payload: `{ appointmentId, doctorId, patientId, startTime, status, action }`.
- `waitlist:offer` goes only to the offered patient's room. Payload: `{ entryId, doctorId, startTime, endTime, expiresAt }`.
- Clients re-fetch through REST after each event; payloads are never treated as complete records.

Rules for future real-time features:

- Event names use `domain:action`, for example `appointment:status-changed`,
  `availability:slots-changed` and `notification:new`.
- Since Phase 03, anonymous sockets are rejected. The handshake token must verify, exist in the
  database, be active and match the stored `tokenVersion`.
- Put feature events in separate handler modules and call them from `connection.handler.ts`.
- Never send patient medical data in events. Send identifiers and minimal necessary fields.
- For multiple server instances, add a Socket.IO adapter (for example Redis) and a JWT-based
  check per room.

## 8. QR code utility architecture

`server/src/utils/qrcode.ts` wraps the maintained `qrcode` package:

| Function | Output | Typical use |
| --- | --- | --- |
| `generateQrCodeDataUrl(value, options)` | PNG data URL | API response or e-mail |
| `generateQrCodeBuffer(value, options)` | PNG buffer | File storage or download |
| `generateQrCodeSvg(value, options)` | SVG string | Printable documents |

Options: `size` (pixels), `errorCorrectionLevel` (`L`, `M`, `Q`, `H`) and `margin`.

Safety rules:

- The content is trimmed, must not be empty and is limited to 512 characters.
- Encode only an opaque appointment reference (for example a random ID) or a short verification
  URL with a one-time token. **Never** encode patient names, medical records, phone numbers,
  national IDs or any other personal health information.
- No appointment QR code is generated in Phase 01. The booking phase will call this utility from
  an appointment service.

## 9. Configuration and secrets

| Secret or setting | Where it lives | Reaches the browser? |
| --- | --- | --- |
| `JWT_SECRET` | `server/.env` | No |
| `MONGODB_URI` | `server/.env` | No |
| `PORT`, `NODE_ENV`, `CLIENT_URL`, rate limits | `server/.env` | No |
| `VITE_API_URL`, `VITE_SOCKET_URL` | `client/.env` | Yes (public by design) |

- `.env` and `.env.*` are ignored by Git; only `.env.example` files are committed.
- The server fails fast on invalid environment values (see `server/src/config/env.ts`).
- The client validates URLs in `client/src/utils/env.ts` and requires them in production builds.

## 10. Future extensions (not part of Phase 07)

- Password reset and email verification.
- Queue token allocation and queue management.
- Doctor availability management and further status transitions (for example check-in and completion).
- Multi-instance Socket.IO adapter and durable notification delivery.
- QR phase: appointment reference QR codes for confirmation and check-in.
- Payments, video consultation, prescriptions and medical records, doctor reviews.
