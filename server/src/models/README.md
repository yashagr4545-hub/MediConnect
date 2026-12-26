# Server models

Mongoose models for the Phase 02 database schema. Each model has its own file:

| Model | File | Collection | Purpose |
| --- | --- | --- | --- |
| User | `User.model.ts` | `users` | Account profile and role (PATIENT, DOCTOR, ADMIN) |
| Doctor | `Doctor.model.ts` | `doctors` | Doctor profile, fees and weekly availability schedules |
| Patient | `Patient.model.ts` | `patients` | Patient profile linked to a User account |
| Appointment | `Appointment.model.ts` | `appointments` | Appointment booking record (UTC times) |
| SlotHold | `SlotHold.model.ts` | `slotHolds` | Temporary slot reservation with TTL expiry |
| Waitlist | `Waitlist.model.ts` | `waitlist` | Waitlist entry with active-entry uniqueness |
| Queue | `Queue.model.ts` | `queue` | Daily check-in queue entry with unique token |

Shared pieces:

- `index.ts` exports all models, the `MODELS` map and `createModelIndexes()`.
- `../types/database.types.ts` holds interfaces, document types and enum constants.
- `../utils/databaseValidators.ts` holds validators and application-level reference checks.
- `../config/database.ts` holds `ensureDatabaseIndexes()` for the `npm run db:init` script.

See `docs/DATABASE_SCHEMA.md` for fields, indexes, relationships and validation rules.

Rules for every model:

- Password hashes only (see `utils/password.ts`). Never store plaintext passwords. The User model
  has no password field yet; the authentication phase adds auth fields separately.
- Enable `timestamps: true`.
- Do not store sensitive data in QR codes. Use an opaque appointment reference.
- Keep schema validation in the model and request validation in `validators/` with Zod.
- Check user roles and referenced documents in the service layer with the helpers in
  `utils/databaseValidators.ts`.
- Do not add a unique index for appointment overlaps or slot-hold conflicts; those rules need
  concurrency-safe service logic in later phases.
