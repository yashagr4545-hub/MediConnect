# MediConnect Database Schema

This document describes the MongoDB schema for MediConnect. It contains seven domain collections
plus the Phase 05 concurrency guard collection (`scheduleLocks`), with Mongoose models,
TypeScript types, validation, indexes and a safe initialization script. It does **not** contain
waitlist processing, queue token allocation or payment logic.

## 1. Overview

| Collection | Mongoose model | Model file | Purpose |
| --- | --- | --- | --- |
| `users` | `User` | `server/src/models/User.model.ts` | Account profile and role |
| `doctors` | `Doctor` | `server/src/models/Doctor.model.ts` | Doctor profile and availability |
| `patients` | `Patient` | `server/src/models/Patient.model.ts` | Patient profile |
| `appointments` | `Appointment` | `server/src/models/Appointment.model.ts` | Appointment booking record |
| `slotHolds` | `SlotHold` | `server/src/models/SlotHold.model.ts` | Temporary slot reservation (Phase 05 hold fields) |
| `scheduleLocks` | `ScheduleLock` | `server/src/models/ScheduleLock.model.ts` | Per-doctor/day concurrency guard (Phase 05) |
| `waitlist` | `Waitlist` | `server/src/models/Waitlist.model.ts` | Waiting list entry |
| `queue` | `Queue` | `server/src/models/Queue.model.ts` | Daily check-in queue entry |

Supporting files:

| File | Contents |
| --- | --- |
| `server/src/types/database.types.ts` | Enums, interfaces, document types |
| `server/src/utils/databaseValidators.ts` | Patterns, validators, reference checks, ObjectId checks |
| `server/src/models/index.ts` | Model exports, `MODELS`, `createModelIndexes()` |
| `server/src/config/database.ts` | Connection functions and `ensureDatabaseIndexes()` |
| `server/scripts/initialize-database.ts` | Safe database initialization script (`npm run db:init`) |
| `server/tests/database-models.test.ts` | Model validation tests |
| `server/tests/database-integrity.test.ts` | Uniqueness, index, TTL, reference and error-mapping tests |
| `server/src/services/scheduleLock.service.ts` | Atomic guard acquire/release (Phase 05) |
| `server/src/services/booking.service.ts` | Hold and appointment rules (Phase 05) |

All schemas use `timestamps: true`, so every document has `createdAt` and `updatedAt` (UTC `Date`).
All references use `ObjectId` (Mongoose `Schema.Types.ObjectId`) with `ref` to the model name.

## 2. Collections

### 2.1 `users` (User)

| Field | Type | Rules |
| --- | --- | --- |
| `name` | String | Required, trimmed, 2 to 120 characters |
| `email` | String | Required, trimmed, lowercase, unique, valid email format, at most 254 characters |
| `role` | String enum | `PATIENT`, `DOCTOR`, `ADMIN`. Required, default `PATIENT` |
| `isActive` | Boolean | Default `true` |
| `passwordHash` | String | Optional, bcrypt hash only, `select: false` (never in normal queries or JSON) |
| `tokenVersion` | Number | Default `0`, whole number >= 0, `select: false`. Logout increments it to revoke issued tokens |
| `createdAt`, `updatedAt` | Date | Automatic timestamps |

- Email is normalized (trim and lowercase) before validation and save. The unique index on `email`
  also stops duplicates that differ only by letter case.
- `passwordHash` stores only a bcrypt hash (12 salt rounds). Plaintext passwords are never stored.
  The auth service reads it explicitly with `.select('+passwordHash')` only during login.
- `tokenVersion` is copied into each access token as the `tv` claim. `authenticate` compares the
  claim with the stored value, so logout revokes all tokens of the user at once.
- `toJSON` output omits the internal `__v` version key, `passwordHash` and `tokenVersion`.

### 2.2 `doctors` (Doctor)

| Field | Type | Rules |
| --- | --- | --- |
| `userId` | ObjectId → `users` | Required, unique (one doctor profile per user) |
| `specialty` | String | Required, trimmed, 2 to 100 characters |
| `experience` | Number | Default `0`, minimum `0`, maximum `80`, finite |
| `fees` | Number | Default `0`, minimum `0`, maximum `1000000`, finite |
| `availability` | Array of availability schedules | Default `[]` |
| `biography` | String | Optional, trimmed, at most 2000 characters |
| `qualifications` | Array of String | Optional, default `[]`, at most 20 entries, each trimmed, 1 to 150 characters |
| `languages` | Array of String | Optional, default `[]`, at most 20 entries, each trimmed, 1 to 60 characters |
| `clinicLocation` | String | Optional, trimmed, at most 200 characters |
| `profileImageUrl` | String | Optional, trimmed, `http://` or `https://` URL, at most 500 characters |
| `createdAt`, `updatedAt` | Date | Automatic timestamps |

**Availability structure** (subdocuments without `_id`). A doctor can have many schedules, for
example one per weekday or split morning and evening shifts.

| Field | Type | Rules |
| --- | --- | --- |
| `dayOfWeek` | Number enum | `0` (Sunday) to `6` (Saturday), required |
| `startTime` | String | Required, 24-hour `HH:mm` format (for example `09:30`) |
| `endTime` | String | Required, 24-hour `HH:mm` format, must be later than `startTime` |
| `slotDurationMinutes` | Number | Required, whole number, 5 to 240 |
| `isActive` | Boolean | Default `true` |

The application layer must confirm that `userId` is an existing user with the `DOCTOR` role before
creating a doctor profile.

Optional display fields are backward compatible: existing documents without them are valid, and
the public Phase 04 APIs return `null` or `[]` defaults. The public doctor APIs never return the
doctor's email address or any User authentication fields.

### 2.3 `patients` (Patient)

| Field | Type | Rules |
| --- | --- | --- |
| `userId` | ObjectId → `users` | Required, unique (one patient profile per user) |
| `name` | String | Required, trimmed, 2 to 120 characters |
| `contact` | String | Required, trimmed, whitespace normalized, valid phone number with 7 to 15 digits |
| `createdAt`, `updatedAt` | Date | Automatic timestamps |

- Contact format: optional leading `+`, then digits with spaces, dashes, dots or parentheses. The
  digit count after removing separators must be 7 to 15.
- Patient profile data is separate from login credentials.
- The application layer must confirm that `userId` is an existing user with the `PATIENT` role
  before creating a patient profile.

### 2.4 `appointments` (Appointment)

| Field | Type | Rules |
| --- | --- | --- |
| `doctorId` | ObjectId → `doctors` | Required |
| `patientId` | ObjectId → `patients` | Required |
| `startTime` | Date | Required |
| `endTime` | Date | Required, must be later than `startTime` |
| `type` | String enum | `IN_PERSON`, `VIDEO`. Required |
| `status` | String enum | `PENDING`, `CONFIRMED`, `CANCELLED`, `COMPLETED`, `NO_SHOW`. Default `PENDING` |
| `cancelledAt` | Date or null | Phase 07 audit: timestamp of patient cancellation. Default `null` |
| `cancelledBy` | ObjectId → `users` or null | Phase 07 audit: user who cancelled. Default `null` |
| `cancellationReason` | String enum or null | Phase 07: `SCHEDULE_CONFLICT`, `PERSONAL_REASONS`, `FEELING_BETTER`, `FOUND_ANOTHER_DOCTOR`, `OTHER`. Default `null` |
| `cancellationNote` | String or null | Phase 07: optional note, trimmed, maximum 300 characters. Accepted only with reason `OTHER` |
| `createdAt`, `updatedAt` | Date | Automatic timestamps |

- MongoDB stores `Date` values in UTC. Booking creates appointments with status `CONFIRMED`.
- Phase 07 cancellation never deletes the appointment. It sets `status: CANCELLED` and the audit fields under the doctor/day `ScheduleLock`, then releases the slot and triggers a waitlist offer. Existing documents without the Phase 07 fields stay valid.
- **Overlap protection (Phase 05):** the booking service serializes all writes per doctor and UTC
  day through the `scheduleLocks` guard and checks range overlap (`startTime`/`endTime`) against
  `PENDING` and `CONFIRMED` appointments. In addition, the partial unique index
  `unique_active_appointment_slot` on `{ doctorId, startTime }` with
  `partialFilterExpression: { status: { $in: ["PENDING", "CONFIRMED"] } }` prevents duplicate
  active appointments with the same exact start time. Cancelled, completed and no-show
  appointments are outside the partial index and do not block a slot.

### 2.5 `slotHolds` (SlotHold)

| Field | Type | Rules |
| --- | --- | --- |
| `doctorId` | ObjectId → `doctors` | Required |
| `patientId` | ObjectId → `patients` | Required |
| `startTime` | Date | Required |
| `endTime` | Date | Required, must be later than `startTime` |
| `lockedUntil` | Date | Required. Server-side hold expiry timestamp (creation time plus five minutes). It can be earlier than `startTime` for slots days ahead |
| `active` | Boolean | Default `true`. Set to `false` when the hold is consumed, released or replaced after expiry |
| `consumedAt` | Date or null | Set when the hold is converted into an appointment |
| `appointmentId` | ObjectId → `appointments` or null | Set when the hold is consumed |
| `bookingKey` | String or null | Idempotency key of the booking request that consumed the hold (max 100 characters) |
| `releasedAt` | Date or null | Set when the hold is released voluntarily or marked inactive after expiry |
| `createdAt`, `updatedAt` | Date | Automatic timestamps |

- **Active rule:** a hold is active only when `active === true` AND `lockedUntil > now` (server
  time). `hold.isExpired(now?)` and `SlotHold.isActiveHold(hold, now?)` implement the timestamp
  check.
- **TTL index:** `lockedUntil` has a TTL index with `expireAfterSeconds: 0`
  (name `lockedUntil_ttl`). It is background cleanup only. MongoDB's TTL monitor runs about once a
  minute, so expired or consumed documents can still exist; the application always checks
  `lockedUntil` and `active` explicitly.
- **Concurrency:** hold creation and booking run under the `scheduleLocks` guard for the doctor
  and UTC day. Expired overlapping holds are marked `active: false` under the guard before a new
  hold is inserted. The partial unique index `unique_active_hold_slot` on `{ doctorId, startTime }`
  with `partialFilterExpression: { active: true }` allows only one active hold for the same doctor
  and slot start. Overlapping intervals with different start times are prevented by the guard and
  overlap queries.
- Consumed holds keep their document (until TTL cleanup) with `active: false`, `consumedAt`,
  `appointmentId` and `bookingKey`, which prevents reuse and supports idempotent booking replays.

### 2.8 `scheduleLocks` (ScheduleLock)

Short-lived concurrency guard used by Phase 05 hold creation and booking. Not a business record.

| Field | Type | Rules |
| --- | --- | --- |
| `_id` | String | Deterministic key `doctor:<doctorId>:<YYYY-MM-DD>` (UTC date) |
| `owner` | String or null | Random token of the current owner; `null` when free |
| `expiresAt` | Date | Lease end. A lock whose lease passed can be acquired again; TTL index removes old documents |

- `withScheduleLock()` claims the guard with one atomic `findOneAndUpdate` upsert matching
  `{ _id, $or: [{ owner: null }, { expiresAt: { $lte: now } }] }` and setting a new owner and a
  15 second lease. A concurrent insert on the same `_id` fails with duplicate key 11000 and
  retries with short jitter for up to 4 seconds before returning 409.
- Release sets `owner: null` and `expiresAt` to the epoch in a `finally` block, so a later request
  can acquire it immediately. If a process crashes, the lease expiry recovers the guard.

### 2.6 `waitlist` (Waitlist)

| Field | Type | Rules |
| --- | --- | --- |
| `patientId` | ObjectId → `patients` | Required |
| `doctorId` | ObjectId → `doctors` | Required |
| `date` | Date | Required, normalized to UTC midnight (start of UTC day) |
| `joinedAt` | Date | Default: current time |
| `status` | String enum | `WAITING`, `NOTIFIED`, `BOOKED`, `CANCELLED`, `EXPIRED`. Default `WAITING` |
| `priority` | Number | Phase 07: whole number, minimum 0. Default `0`. Higher priority is offered first |
| `offeredSlotStart` | Date or null | Phase 07: released slot start for an open offer. Default `null` |
| `offeredSlotEnd` | Date or null | Phase 07: released slot end for an open offer. Default `null` |
| `offerExpiresAt` | Date or null | Phase 07: offer acceptance deadline (`WAITLIST_OFFER_WINDOW_MINUTES`, default 30). Default `null` |
| `notifiedAt` | Date or null | Phase 07: when the offer was sent. Default `null` |
| `processedAt` | Date or null | Phase 07: last offer/booking/decline/expiry processing time. Default `null` |
| `createdAt`, `updatedAt` | Date | Automatic timestamps |

- Phase 07 offer lifecycle: `WAITING` -> `NOTIFIED` (atomic claim with offer fields and timestamps) -> `BOOKED` when the patient completes the existing hold + booking flow, or `CANCELLED` on decline, or `EXPIRED` when `offerExpiresAt <= now`. Decline/expiry offers the slot to the next eligible patient. No appointment is auto-created.
- Offer selection sorts `WAITING` entries by `priority` descending, `joinedAt` ascending, then `_id`, skipping patients already busy at that time.
- One **active** entry per patient, doctor and date. Active means `WAITING` or `NOTIFIED`. This
  is enforced by the partial unique index `unique_active_waitlist_entry` on
  `{ patientId, doctorId, date }` with `partialFilterExpression: { status: { $in: ["WAITING", "NOTIFIED"] } }`.
- Entries with `BOOKED`, `CANCELLED` or `EXPIRED` are outside the index, so they do not block a
  new active entry.
- Date normalization to UTC midnight makes the rule apply to the whole UTC calendar day.

### 2.7 `queue` (Queue)

| Field | Type | Rules |
| --- | --- | --- |
| `appointmentId` | ObjectId → `appointments` | Required, unique (at most one queue entry per appointment) |
| `doctorId` | ObjectId → `doctors` | Required. Together with `appointmentDate` it forms the queue group |
| `appointmentDate` | Date | Required, normalized to UTC midnight |
| `tokenNumber` | Number | Required, whole number, minimum `1` |
| `status` | String enum | `WAITING`, `IN_PROGRESS`, `COMPLETED`, `SKIPPED`, `CANCELLED`. Default `WAITING` |
| `createdAt`, `updatedAt` | Date | Automatic timestamps |

- Token numbers are unique per doctor and appointment date through the unique index
  `unique_queue_token_per_doctor_day` on `{ doctorId, appointmentDate, tokenNumber }`.
- **Token allocation is not implemented in Phase 02.** Do not generate tokens with a plain
  `countDocuments()`; the queue/business-logic phase must use a concurrency-safe allocation method.

## 3. Relationships

| Relationship | Type | Reference |
| --- | --- | --- |
| One User → one Doctor profile | 1:1 | `Doctor.userId` (unique) → `User._id` |
| One User → one Patient profile | 1:1 | `Patient.userId` (unique) → `User._id` |
| One Doctor → many Appointments | 1:N | `Appointment.doctorId` → `Doctor._id` |
| One Patient → many Appointments | 1:N | `Appointment.patientId` → `Patient._id` |
| One Doctor → many SlotHolds | 1:N | `SlotHold.doctorId` → `Doctor._id` |
| One Patient → many SlotHolds | 1:N | `SlotHold.patientId` → `Patient._id` |
| One Patient → many Waitlist entries | 1:N | `Waitlist.patientId` → `Patient._id` |
| One Doctor → many Waitlist entries | 1:N | `Waitlist.doctorId` → `Doctor._id` |
| One Appointment → at most one Queue entry | 1:1 (optional) | `Queue.appointmentId` (unique) → `Appointment._id` |
| One Doctor → daily Queue entries | 1:N | `Queue.doctorId` → `Doctor._id` with `appointmentDate` |

```text
User (1) ---- (0..1) Doctor ---- (N) Appointment (N) ---- (0..1) Queue
  |                    |  \            |
  |                    |   \-------- (N) SlotHold
  |                    |   \-------- (N) Waitlist
  |                    |
  +---- (0..1) Patient -+-- (N) Appointment
                       +-- (N) SlotHold
                       +-- (N) Waitlist
```

Notes:

- References are plain ObjectIds. Do not populate deeper than needed. For example, a queue list
  populates `appointmentId` with `patientId` and only the patient name, not the whole user account.
- Mongoose schema validation does not check that a referenced document exists. Use the helpers in
  `server/src/utils/databaseValidators.ts` in the service layer before saving:
  - `assertUserHasRole(userId, role)` — user must exist and have the expected role (`DOCTOR` for a
    doctor profile, `PATIENT` for a patient profile).
  - `assertDoctorProfileExists(id)`, `assertPatientProfileExists(id)`,
    `assertAppointmentExists(id)`.
  - `assertValidObjectId(value, fieldName)` — rejects malformed ObjectIds with HTTP 400.
  - These helpers throw `ApiError` (400 for a malformed id, 422 for a missing or invalid
    reference).

## 4. Indexes

Every index is declared in the schema and created with `Model.createIndexes()`.

| Collection | Index name | Key | Options / purpose |
| --- | --- | --- | --- |
| `users` | `email_1` | `{ email: 1 }` | Unique. Enforces unique email addresses |
| `doctors` | `userId_1` | `{ userId: 1 }` | Unique. One doctor profile per user |
| `doctors` | `specialty_1` | `{ specialty: 1 }` | Doctor search by specialty |
| `doctors` | `fees_1` | `{ fees: 1 }` | Doctor listing sorted or filtered by fees (Phase 04) |
| `doctors` | `experience_-1` | `{ experience: -1 }` | Doctor listing sorted by experience, highest first (Phase 04) |
| `doctors` | `availability.dayOfWeek_1` | `{ "availability.dayOfWeek": 1 }` | Doctor listing filtered by weekday (Phase 04) |
| `patients` | `userId_1` | `{ userId: 1 }` | Unique. One patient profile per user |
| `patients` | `contact_1` | `{ contact: 1 }` | Staff search by contact |
| `appointments` | `doctorId_1_startTime_1` | `{ doctorId: 1, startTime: 1 }` | Doctor schedule and daily list |
| `appointments` | `patientId_1_startTime_-1` | `{ patientId: 1, startTime: -1 }` | Patient appointment history, newest first |
| `appointments` | `status_1_startTime_1` | `{ status: 1, startTime: 1 }` | Status reports and follow-up work |
| `appointments` | `startTime_1` | `{ startTime: 1 }` | Date-range queries across doctors |
| `appointments` | `unique_active_appointment_slot` | `{ doctorId: 1, startTime: 1 }` | Unique, partial: `status` in `PENDING`, `CONFIRMED` (Phase 05) |
| `slotHolds` | `doctorId_1_startTime_1` | `{ doctorId: 1, startTime: 1 }` | Find holds for a doctor and slot |
| `slotHolds` | `patientId_1_startTime_1` | `{ patientId: 1, startTime: 1 }` | Find holds of one patient |
| `slotHolds` | `lockedUntil_ttl` | `{ lockedUntil: 1 }` | TTL, `expireAfterSeconds: 0`. Removes expired holds |
| `slotHolds` | `unique_active_hold_slot` | `{ doctorId: 1, startTime: 1 }` | Unique, partial: `active: true` (Phase 05) |
| `scheduleLocks` | `expiresAt_ttl` | `{ expiresAt: 1 }` | TTL, `expireAfterSeconds: 0`. Removes old guard documents (Phase 05) |
| `waitlist` | `doctorId_1_date_1_status_1_joinedAt_1` | `{ doctorId: 1, date: 1, status: 1, joinedAt: 1 }` | Waiting patients for a doctor and date, in join order |
| `waitlist` | `patientId_1_joinedAt_-1` | `{ patientId: 1, joinedAt: -1 }` | A patient's waitlist history |
| `waitlist` | `unique_active_waitlist_entry` | `{ patientId: 1, doctorId: 1, date: 1 }` | Unique, partial: `status` in `WAITING`, `NOTIFIED` |
| `waitlist` | `unique_active_waitlist_offer` | `{ doctorId: 1, offeredSlotStart: 1 }` | Unique, partial: `status: NOTIFIED`. Phase 07: at most one open offer for the same doctor and released slot |
| `queue` | `appointmentId_1` | `{ appointmentId: 1 }` | Unique. At most one queue entry per appointment |
| `queue` | `unique_queue_token_per_doctor_day` | `{ doctorId: 1, appointmentDate: 1, tokenNumber: 1 }` | Unique. Token per doctor and day; also serves the daily queue sorted by token |

Index rules:

- No index duplicates an existing unique index.
- The only unique `doctorId` + `startTime` indexes on `appointments` and `slotHolds` are partial
  (`PENDING`/`CONFIRMED` and `active: true`). Overlapping intervals with different start times are
  still handled by the Phase 05 doctor/day guard and range overlap queries, not by an index.
- `slotHolds.lockedUntil` has one index only: the TTL index. It also serves queries on
  `lockedUntil`.
- The daily queue query `Queue.find({ doctorId, appointmentDate }).sort({ tokenNumber: 1 })` uses
  `unique_queue_token_per_doctor_day`.

## 5. Validation and data integrity

| Rule | Where it is enforced |
| --- | --- |
| Required fields and types | Mongoose schema |
| Enum values | Mongoose schema `enum` |
| Minimum and maximum values (experience, fees, token, duration) | Mongoose schema `min` / `max` and validators |
| Email format, phone format, time format | Mongoose schema `match` / custom validators |
| `endTime > startTime` (Appointment, SlotHold, availability) | Schema `pre('validate')` hook / availability check |
| Email lowercase | Schema `lowercase: true` |
| UTC day normalization (`Waitlist.date`, `Queue.appointmentDate`) | Schema `pre('validate')` hook |
| Unique email, one profile per user, one queue per appointment, queue token, active waitlist entry, active hold per doctor/slot start, active appointment per doctor/slot start | Unique / partial unique indexes (database level) |
| Valid ObjectIds | Mongoose casting + `assertValidObjectId()` in the application layer |
| Existing references and correct user roles | Application layer helpers in `databaseValidators.ts` |
| Overlapping active holds and appointments of one doctor | Phase 05 `scheduleLocks` guard + overlap queries in `booking.service.ts`, plus duplicate-key mapping to 409 |
| Hold ownership, expiry and reuse | Phase 05 `booking.service.ts` (patient check, `lockedUntil > now`, consumed hold checks, idempotency key) |
| Queue token allocation | Later business-logic phase (concurrency-safe service) |
| Doctor email and authentication fields hidden in public output | Phase 04 doctor service DTOs (safe projection) |
| Cancellation ownership, status and cutoff policy (`startTime - now >= CANCELLATION_CUTOFF_MINUTES`) | Phase 07 `appointmentManagement.service.ts`, rechecked under the Phase 05 `ScheduleLock` |
| Waitlist duplicate prevention and single open offer per slot | `unique_active_waitlist_entry`, `unique_active_waitlist_offer`, conditional atomic updates in `waitlist.service.ts` |
| Patient/doctor/admin appointment data isolation | Phase 07 RBAC routes plus `doctorId`/`patientId` constraints in service queries and safe display-name-only projections |

### Error handling

The central `errorHandler` maps database errors to safe API responses and never sends raw database
messages to the client:

| Error | HTTP status | Public message |
| --- | --- | --- |
| `ApiError` (for example from reference helpers) | Error status code | Safe message and safe field details |
| Mongoose `ValidationError` | 422 | `Validation failed` with field messages |
| Mongoose `CastError` (invalid ObjectId or value) | 400 | `Invalid value for <field>` |
| Duplicate key error (`code 11000`) | 409 | `A record with the same unique value already exists` |
| Unknown error | 500 | `An unexpected server error occurred` (stack in development only) |

## 6. Database initialization

The initialization script connects with the existing `MONGODB_URI` configuration, creates all
missing indexes and exits. It never drops collections, data or indexes, and it never seeds fake
data.

```bash
# From the project root. MongoDB must be running and MONGODB_URI must be set in server/.env.
npm run db:init
```

Expected output:

```text
[...] INFO  MongoDB connected (database: mediconnect)
[...] INFO  Database initialization complete. Indexes ensured for 8 collections: users, doctors, patients, appointments, slotHolds, scheduleLocks, waitlist, queue
[...] INFO  MongoDB connection closed
```

- In development, Mongoose also builds missing indexes automatically (`autoIndex: true`).
- In production `autoIndex` is off, so run `npm run db:init` during deployment to create indexes.
- The script exits with code 1 when `MONGODB_URI` is missing, the connection fails, or MongoDB
  rejects an index.
- The function behind the script is `ensureDatabaseIndexes()` in `server/src/config/database.ts`.
  It throws when the database is not connected.

## 7. Running the model tests

Tests use the built-in Node.js test runner with `tsx`. No extra test dependency is installed.

```bash
# From the project root. MongoDB must be running.
npm test
```

Test database:

- Default URI: `mongodb://127.0.0.1:27017/mediconnect_test`.
- Override with `MONGODB_TEST_URI`.
- The database name must contain `test`; otherwise the test helper refuses to run.
- Each test file drops and recreates only its test database. Never point `MONGODB_TEST_URI` at a
  database with real data.
- Test files run one at a time (`--test-concurrency=1`) because they share the test database.
- The error-mapping test loads the server environment; `server/.env` with a `JWT_SECRET` (or a
  `JWT_SECRET` environment variable) is required.

Coverage:

- Valid document creation for all seven domain collections.
- Missing required fields for every model.
- Invalid enum values.
- Invalid date ranges (appointment, slot hold, availability).
- Invalid contact and email formats, numeric limits.
- Duplicate user email (including letter case differences).
- Duplicate doctor and patient profiles.
- Duplicate queue entry per appointment.
- Queue token uniqueness within a doctor and date group, including UTC day normalization.
- Waitlist active-entry uniqueness and reuse after cancellation, booking or expiry.
- Expired SlotHold behavior, the TTL index configuration and valid future-slot holds whose five-minute expiry is earlier than `startTime`.
- Referential consistency helpers (roles, existing references, malformed ObjectIds).
- All expected indexes, the TTL indexes and the partial unique active hold/appointment slot indexes. Phase 05 booking tests (`server/tests/booking.test.ts`) cover concurrency, expiry, ownership, release, booking and idempotency.
- Safe error mapping in `errorHandler`.

The tests verify the TTL index definition and application-level expiry checks. They do not wait
for MongoDB's background TTL monitor to delete a document, because the monitor interval is about
60 seconds and deletion is asynchronous.
