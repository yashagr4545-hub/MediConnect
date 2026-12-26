import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

process.env.JWT_SECRET ||= 'test-only-jwt-secret-with-at-least-32-characters';

import {
  Appointment,
  Doctor,
  Patient,
  Queue,
  SlotHold,
  User,
  Waitlist,
} from '../src/models/index.js';
import { ApiError } from '../src/utils/ApiError.js';
import {
  assertAppointmentExists,
  assertDoctorProfileExists,
  assertPatientProfileExists,
  assertUserHasRole,
} from '../src/utils/databaseValidators.js';
import { useTestDatabase } from './helpers/testDatabase.js';
import {
  APPOINTMENT_DAY,
  SLOT_START,
  createAppointment,
  createDoctor,
  createDoctorUser,
  createPatient,
  createQueueEntry,
  createSlotHold,
  createUser,
  createWaitlistEntry,
  duplicateKeyError,
} from './helpers/fixtures.js';

useTestDatabase();

async function rejectsDuplicate(operation: Promise<unknown>, message: string): Promise<void> {
  await assert.rejects(operation, duplicateKeyError, message);
}

describe('User uniqueness', () => {
  test('rejects duplicate emails, including different letter case', async () => {
    const email = `duplicate-${Date.now()}@example.com`;
    await User.create({ name: 'First User', email, role: 'PATIENT' });

    await rejectsDuplicate(
      User.create({ name: 'Second User', email: email.toUpperCase(), role: 'PATIENT' }),
      'the same email in a different letter case must be a duplicate',
    );
  });
});

describe('Doctor and Patient profile uniqueness', () => {
  test('one doctor profile per user', async () => {
    const user = await createDoctorUser();
    await createDoctor({ userId: user._id });
    await rejectsDuplicate(
      Doctor.create({ userId: user._id, specialty: 'Neurology' }),
      'a second doctor profile for the same user must fail',
    );
  });

  test('one patient profile per user', async () => {
    const user = await createUser();
    await createPatient({ userId: user._id });
    await rejectsDuplicate(
      Patient.create({ userId: user._id, name: 'Second Profile', contact: '9876543210' }),
      'a second patient profile for the same user must fail',
    );
  });
});

describe('Queue uniqueness', () => {
  test('one queue entry per appointment', async () => {
    const appointment = await createAppointment();
    await Queue.create({
      appointmentId: appointment._id,
      doctorId: appointment.doctorId,
      appointmentDate: APPOINTMENT_DAY,
      tokenNumber: 1,
    });

    await rejectsDuplicate(
      Queue.create({
        appointmentId: appointment._id,
        doctorId: appointment.doctorId,
        appointmentDate: APPOINTMENT_DAY,
        tokenNumber: 2,
      }),
      'a second queue entry for the same appointment must fail',
    );
  });

  test('token numbers are unique within a doctor and appointment date', async () => {
    const doctor = await createDoctor();
    // Phase 05: active appointments cannot share one doctor and exact start time,
    // so these queue fixtures use different slot times on the same day.
    const first = await createAppointment({ doctorId: doctor._id });
    const secondStart = new Date(SLOT_START.getTime() + 30 * 60_000);
    const second = await createAppointment({
      doctorId: doctor._id,
      startTime: secondStart,
      endTime: new Date(secondStart.getTime() + 30 * 60_000),
    });
    const thirdStart = new Date(SLOT_START.getTime() + 60 * 60_000);
    const third = await createAppointment({
      doctorId: doctor._id,
      startTime: thirdStart,
      endTime: new Date(thirdStart.getTime() + 30 * 60_000),
    });

    await Queue.create({
      appointmentId: first._id,
      doctorId: doctor._id,
      appointmentDate: APPOINTMENT_DAY,
      tokenNumber: 1,
    });

    await rejectsDuplicate(
      Queue.create({
        appointmentId: second._id,
        doctorId: doctor._id,
        appointmentDate: APPOINTMENT_DAY,
        tokenNumber: 1,
      }),
      'the same token for the same doctor and date must fail',
    );

    // Normalization: a different time on the same UTC day conflicts too.
    await rejectsDuplicate(
      Queue.create({
        appointmentId: second._id,
        doctorId: doctor._id,
        appointmentDate: new Date('2026-12-24T16:20:00.000Z'),
        tokenNumber: 1,
      }),
      'appointmentDate must be normalized to the UTC day for the unique constraint',
    );

    await Queue.create({
      appointmentId: second._id,
      doctorId: doctor._id,
      appointmentDate: APPOINTMENT_DAY,
      tokenNumber: 2,
    });

    // Another date allows token 1 again.
    await Queue.create({
      appointmentId: third._id,
      doctorId: doctor._id,
      appointmentDate: new Date('2026-12-25T00:00:00.000Z'),
      tokenNumber: 1,
    });

    // Another doctor on the same date allows token 1 again.
    const otherDoctor = await createDoctor();
    const otherAppointment = await createAppointment({ doctorId: otherDoctor._id });
    await Queue.create({
      appointmentId: otherAppointment._id,
      doctorId: otherDoctor._id,
      appointmentDate: APPOINTMENT_DAY,
      tokenNumber: 1,
    });

    const count = await Queue.countDocuments({ doctorId: doctor._id, appointmentDate: APPOINTMENT_DAY });
    assert.equal(count, 2);

    const dailyQueue = await Queue.find({ doctorId: doctor._id, appointmentDate: APPOINTMENT_DAY })
      .sort({ tokenNumber: 1 })
      .lean();
    assert.deepEqual(
      dailyQueue.map((entry) => entry.tokenNumber),
      [1, 2],
    );
  });
});

describe('Waitlist uniqueness', () => {
  test('blocks duplicate active entries and allows new entries after cancellation', async () => {
    const doctor = await createDoctor();
    const patient = await createPatient();
    const first = await createWaitlistEntry({ doctorId: doctor._id, patientId: patient._id });

    await rejectsDuplicate(
      createWaitlistEntry({ doctorId: doctor._id, patientId: patient._id }),
      'a second WAITING entry must fail',
    );

    await rejectsDuplicate(
      createWaitlistEntry({ doctorId: doctor._id, patientId: patient._id, status: 'NOTIFIED' }),
      'a NOTIFIED entry counts as active and must fail',
    );

    // Same day, different time: still the same normalized date.
    await rejectsDuplicate(
      createWaitlistEntry({
        doctorId: doctor._id,
        patientId: patient._id,
        date: new Date('2026-12-24T11:00:00.000Z'),
      }),
      'the same UTC day must be treated as the same date',
    );

    // Another date and another doctor are allowed.
    await createWaitlistEntry({
      doctorId: doctor._id,
      patientId: patient._id,
      date: new Date('2026-12-25T00:00:00.000Z'),
    });
    const otherDoctor = await createDoctor();
    await createWaitlistEntry({ doctorId: otherDoctor._id, patientId: patient._id });

    // Cancelling the first entry frees the slot for the same patient, doctor and date.
    first.status = 'CANCELLED';
    await first.save();

    const second = await createWaitlistEntry({ doctorId: doctor._id, patientId: patient._id });
    assert.equal(second.status, 'WAITING');

    const activeEntries = await Waitlist.find({
      doctorId: doctor._id,
      patientId: patient._id,
      date: APPOINTMENT_DAY,
      status: { $in: ['WAITING', 'NOTIFIED'] },
    });
    assert.equal(activeEntries.length, 1);
  });

  test('allows a new active entry after BOOKED or EXPIRED status', async () => {
    const doctor = await createDoctor();
    const patient = await createPatient();

    const booked = await createWaitlistEntry({ doctorId: doctor._id, patientId: patient._id, status: 'BOOKED' });
    const expired = await createWaitlistEntry({ doctorId: doctor._id, patientId: patient._id, status: 'EXPIRED' });
    const waiting = await createWaitlistEntry({ doctorId: doctor._id, patientId: patient._id, status: 'WAITING' });

    assert.equal(booked.status, 'BOOKED');
    assert.equal(expired.status, 'EXPIRED');
    assert.equal(waiting.status, 'WAITING');
  });
});

describe('SlotHold TTL and expiry behavior', () => {
  test('has a TTL index on lockedUntil with expireAfterSeconds 0', async () => {
    const indexes = await SlotHold.collection.indexes();
    const ttlIndex = indexes.find((index) => index.name === 'lockedUntil_ttl');
    assert.ok(ttlIndex, 'TTL index lockedUntil_ttl must exist');
    assert.deepEqual(ttlIndex.key, { lockedUntil: 1 });
    assert.equal(ttlIndex.expireAfterSeconds, 0);
  });

  test('expired holds are detected by application logic before the TTL monitor removes them', async () => {
    const now = Date.now();
    const hold = await createSlotHold({
      startTime: new Date(now - 60 * 60 * 1000),
      endTime: new Date(now - 30 * 60 * 1000),
      lockedUntil: new Date(now - 5 * 60 * 1000),
    });

    // MongoDB TTL deletion is asynchronous, so an expired document can still exist.
    const stored = await SlotHold.findById(hold._id).lean();
    assert.ok(stored, 'TTL removal is asynchronous; the document may still be stored');
    assert.equal(hold.isExpired(), true);
    assert.equal(SlotHold.isActiveHold(hold), false);

    const conflictCandidates = await SlotHold.find({ doctorId: hold.doctorId }).lean();
    const activeHolds = conflictCandidates.filter((candidate) => SlotHold.isActiveHold(candidate));
    assert.equal(activeHolds.length, 0);
  });
});

describe('referential consistency at the application validation layer', () => {
  test('assertUserHasRole requires an existing user with the expected role', async () => {
    const patientUser = await createUser();
    const doctorUser = await createDoctorUser();

    await assertUserHasRole(doctorUser._id, 'DOCTOR');
    await assertUserHasRole(patientUser._id.toString(), 'PATIENT');

    await assert.rejects(
      assertUserHasRole(patientUser._id, 'DOCTOR'),
      (error: unknown) => error instanceof ApiError && error.statusCode === 422 && error.details?.[0]?.field === 'userId',
    );

    const missingUserId = new mongoose.Types.ObjectId();
    await assert.rejects(
      assertUserHasRole(missingUserId, 'PATIENT'),
      (error: unknown) => error instanceof ApiError && error.statusCode === 422,
    );

    await assert.rejects(
      assertUserHasRole('not-an-object-id', 'PATIENT'),
      (error: unknown) => error instanceof ApiError && error.statusCode === 400,
    );
  });

  test('doctor and patient profile references must exist and use valid ObjectIds', async () => {
    const doctor = await createDoctor();
    const patient = await createPatient();

    await assertDoctorProfileExists(doctor._id);
    await assertPatientProfileExists(patient._id);

    await assert.rejects(
      assertDoctorProfileExists(new mongoose.Types.ObjectId()),
      (error: unknown) => error instanceof ApiError && error.statusCode === 422,
    );
    await assert.rejects(
      assertPatientProfileExists('bad-id'),
      (error: unknown) => error instanceof ApiError && error.statusCode === 400,
    );
  });

  test('appointment references must exist', async () => {
    const appointment = await createAppointment();
    await assertAppointmentExists(appointment._id);

    await assert.rejects(
      assertAppointmentExists(new mongoose.Types.ObjectId()),
      (error: unknown) => error instanceof ApiError && error.statusCode === 422,
    );
  });

  test('querying with an invalid ObjectId raises a CastError', async () => {
    await assert.rejects(
      Appointment.findById('not-a-valid-object-id'),
      (error: unknown) => error instanceof mongoose.Error.CastError,
    );
  });
});

describe('index configuration', () => {
  test('all collections exist with the expected indexes', async () => {
    await createUser();
    await createDoctor();
    await createPatient();
    await createAppointment();
    await createSlotHold();
    await createWaitlistEntry();
    await createQueueEntry();

    const collectionNames = (await mongoose.connection.db!.listCollections().toArray()).map(
      (collection) => collection.name,
    );
    for (const name of ['users', 'doctors', 'patients', 'appointments', 'slotHolds', 'waitlist', 'queue']) {
      assert.ok(collectionNames.includes(name), `collection ${name} must exist`);
    }

    const expected: Array<{
      model: typeof User;
      indexes: Array<{ name: string; unique?: boolean; ttl?: boolean; partial?: boolean; key: Record<string, number> }>;
    }> = [
      {
        model: User,
        indexes: [{ name: 'email_1', unique: true, key: { email: 1 } }],
      },
      {
        model: Doctor,
        indexes: [
          { name: 'userId_1', unique: true, key: { userId: 1 } },
          { name: 'specialty_1', key: { specialty: 1 } },
        ],
      },
      {
        model: Patient,
        indexes: [
          { name: 'userId_1', unique: true, key: { userId: 1 } },
          { name: 'contact_1', key: { contact: 1 } },
        ],
      },
      {
        model: Appointment,
        indexes: [
          { name: 'doctorId_1_startTime_1', key: { doctorId: 1, startTime: 1 } },
          { name: 'patientId_1_startTime_-1', key: { patientId: 1, startTime: -1 } },
          { name: 'status_1_startTime_1', key: { status: 1, startTime: 1 } },
          { name: 'startTime_1', key: { startTime: 1 } },
        ],
      },
      {
        model: SlotHold,
        indexes: [
          { name: 'doctorId_1_startTime_1', key: { doctorId: 1, startTime: 1 } },
          { name: 'patientId_1_startTime_1', key: { patientId: 1, startTime: 1 } },
          { name: 'lockedUntil_ttl', ttl: true, key: { lockedUntil: 1 } },
        ],
      },
      {
        model: Waitlist,
        indexes: [
          { name: 'doctorId_1_date_1_status_1_joinedAt_1', key: { doctorId: 1, date: 1, status: 1, joinedAt: 1 } },
          { name: 'patientId_1_joinedAt_-1', key: { patientId: 1, joinedAt: -1 } },
          {
            name: 'unique_active_waitlist_entry',
            unique: true,
            partial: true,
            key: { patientId: 1, doctorId: 1, date: 1 },
          },
        ],
      },
      {
        model: Queue,
        indexes: [
          { name: 'appointmentId_1', unique: true, key: { appointmentId: 1 } },
          {
            name: 'unique_queue_token_per_doctor_day',
            unique: true,
            key: { doctorId: 1, appointmentDate: 1, tokenNumber: 1 },
          },
        ],
      },
    ];

    for (const entry of expected) {
      const indexes = await entry.model.collection.indexes();
      for (const want of entry.indexes) {
        const found = indexes.find((index) => index.name === want.name);
        assert.ok(found, `${entry.model.collection.collectionName} must have index ${want.name}`);
        assert.deepEqual(found.key, want.key);
        if (want.unique) assert.equal(found.unique, true, `${want.name} must be unique`);
        if (want.ttl) assert.equal(found.expireAfterSeconds, 0, `${want.name} must be a TTL index`);
        if (want.partial) assert.ok(found.partialFilterExpression, `${want.name} must be a partial index`);
      }
    }

    // Phase 05: the only unique doctorId+startTime index is partial (PENDING/CONFIRMED).
    // It enforces deterministic slot identity; overlapping intervals with other
    // start times are still prevented by the booking service concurrency guard.
    const appointmentIndexes = await Appointment.collection.indexes();
    const uniqueSlotIndexes = appointmentIndexes.filter(
      (index) => index.unique === true && Object.keys(index.key).sort().join(',') === 'doctorId,startTime',
    );
    for (const index of uniqueSlotIndexes) {
      assert.ok(
        index.partialFilterExpression,
        'a unique doctorId+startTime index must be partial so cancelled appointments do not block the slot',
      );
    }
    assert.ok(
      uniqueSlotIndexes.some((index) => index.name === 'unique_active_appointment_slot'),
      'the partial unique active appointment slot index must exist',
    );

    const holdIndexes = await SlotHold.collection.indexes();
    const activeHoldIndex = holdIndexes.find((index) => index.name === 'unique_active_hold_slot');
    assert.ok(activeHoldIndex, 'slotHolds must have the unique_active_hold_slot index');
    assert.equal(activeHoldIndex.unique, true);
    assert.deepEqual(activeHoldIndex.partialFilterExpression, { active: true });
  });
});

describe('errorHandler safe database error mapping', () => {
  test('maps validation, cast and duplicate key errors to safe responses', async () => {
    const { errorHandler } = await import('../src/middleware/errorHandler.js');

    const invoke = (error: unknown): { statusCode: number; body: Record<string, unknown> } => {
      const result = { statusCode: 0, body: {} as Record<string, unknown> };
      const res = {
        headersSent: false,
        status(code: number) {
          result.statusCode = code;
          return res;
        },
        json(payload: Record<string, unknown>) {
          result.body = payload;
          return res;
        },
      };
      const req = { method: 'POST', path: '/api/test' };
      errorHandler(error, req as never, res as never, (() => undefined) as never);
      return result;
    };

    let validationError: unknown;
    try {
      await new User({}).validate();
    } catch (error) {
      validationError = error;
    }
    const validationResult = invoke(validationError);
    assert.equal(validationResult.statusCode, 422);
    assert.equal(validationResult.body.message, 'Validation failed');
    const details = validationResult.body.errors as Array<{ field: string; message: string }>;
    assert.ok(details.some((detail) => detail.field === 'email'));

    const castResult = invoke(new mongoose.Error.CastError('ObjectId', 'bad', 'doctorId'));
    assert.equal(castResult.statusCode, 400);
    assert.equal(castResult.body.message, 'Invalid value for doctorId');

    const duplicateResult = invoke({ code: 11000, message: 'E11000 duplicate key error collection: secret.index' });
    assert.equal(duplicateResult.statusCode, 409);
    assert.ok(!String(duplicateResult.body.message).includes('E11000'));

    const unknownResult = invoke(new Error('mongodb://user:secret@host failed'));
    assert.equal(unknownResult.statusCode, 500);
    assert.equal(unknownResult.body.message, 'An unexpected server error occurred');
  });
});
