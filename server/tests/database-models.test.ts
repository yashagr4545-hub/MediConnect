import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {
  Appointment,
  Doctor,
  Patient,
  Queue,
  SlotHold,
  User,
  Waitlist,
  createModelIndexes,
} from '../src/models/index.js';
import { useTestDatabase } from './helpers/testDatabase.js';
import {
  APPOINTMENT_DAY,
  SLOT_END,
  SLOT_START,
  createAppointment,
  createDoctor,
  createPatient,
  createQueueEntry,
  createSlotHold,
  createUser,
  createWaitlistEntry,
  uniqueEmail,
} from './helpers/fixtures.js';

useTestDatabase();

async function rejectsValidation(operation: Promise<unknown>): Promise<mongoose.Error.ValidationError> {
  try {
    await operation;
  } catch (error) {
    if (error instanceof mongoose.Error.ValidationError) return error;
    throw error;
  }
  assert.fail('Expected a ValidationError, but the operation succeeded');
}

function invalidPaths(error: mongoose.Error.ValidationError): string[] {
  return Object.keys(error.errors);
}

describe('valid document creation for all seven collections', () => {
  test('creates a valid document in every collection with timestamps and collection names', async () => {
    const user = await createUser({ name: 'Asha Rao', email: uniqueEmail('asha') });
    const doctor = await createDoctor();
    const patient = await createPatient();
    const appointment = await createAppointment();
    const hold = await createSlotHold();
    const waitlist = await createWaitlistEntry();
    const queue = await createQueueEntry();

    assert.equal(User.collection.collectionName, 'users');
    assert.equal(Doctor.collection.collectionName, 'doctors');
    assert.equal(Patient.collection.collectionName, 'patients');
    assert.equal(Appointment.collection.collectionName, 'appointments');
    assert.equal(SlotHold.collection.collectionName, 'slotHolds');
    assert.equal(Waitlist.collection.collectionName, 'waitlist');
    assert.equal(Queue.collection.collectionName, 'queue');

    for (const doc of [user, doctor, patient, appointment, hold, waitlist, queue]) {
      assert.ok(doc._id instanceof mongoose.Types.ObjectId);
      assert.ok(doc.createdAt instanceof Date);
      assert.ok(doc.updatedAt instanceof Date);
    }

    const storedDoctor = await Doctor.findById(doctor._id).lean();
    assert.ok(storedDoctor);
    assert.equal(storedDoctor.availability.length, 2);
    assert.equal(storedDoctor.availability[0]?.dayOfWeek, 1);
    assert.equal(storedDoctor.availability[0]?.startTime, '09:00');
    assert.equal(storedDoctor.availability[0]?.endTime, '13:00');
    assert.equal(storedDoctor.availability[0]?.slotDurationMinutes, 30);
    assert.equal(storedDoctor.availability[0]?.isActive, true);

    const storedAppointment = await Appointment.findById(appointment._id).lean();
    assert.ok(storedAppointment);
    assert.equal(storedAppointment.type, 'IN_PERSON');
    assert.equal(storedAppointment.status, 'PENDING');
    assert.equal(storedAppointment.startTime.toISOString(), SLOT_START.toISOString());
    assert.equal(storedAppointment.endTime.toISOString(), SLOT_END.toISOString());
  });
});

describe('User model', () => {
  test('normalizes email to lowercase and trims the name', async () => {
    const user = await createUser({ name: '  Asha Rao  ', email: `  Asha.${Date.now()}.RAO@Example.COM  ` });
    assert.equal(user.name, 'Asha Rao');
    assert.equal(user.email, user.email.toLowerCase());
    assert.ok(user.email.startsWith('asha.') && user.email.endsWith('@example.com'));
    assert.equal(user.role, 'PATIENT');
    assert.equal(user.isActive, true);
  });

  test('toJSON output does not include internal version key', async () => {
    const user = await createUser();
    const json = user.toJSON() as Record<string, unknown>;
    assert.equal(json.__v, undefined);
    assert.equal(json.email, user.email);
  });

  test('rejects an invalid email address', async () => {
    const error = await rejectsValidation(createUser({ email: 'not-an-email' }));
    assert.ok(invalidPaths(error).includes('email'));
  });

  test('rejects an invalid role', async () => {
    const error = await rejectsValidation(createUser({ role: 'SUPERUSER' }));
    assert.ok(invalidPaths(error).includes('role'));
  });
});

describe('Doctor model', () => {
  test('accepts multiple availability schedules and defaults empty availability to []', async () => {
    const doctor = await createDoctor();
    assert.equal(doctor.availability.length, 2);

    const user = await createUser({ role: 'DOCTOR' });
    const other = await Doctor.create({ userId: user._id, specialty: 'Dermatology' });
    assert.deepEqual(other.availability, []);
    assert.equal(other.experience, 0);
    assert.equal(other.fees, 0);
  });

  test('rejects negative experience, negative fees and non-finite values', async () => {
    const experienceError = await rejectsValidation(createDoctor({ experience: -1 }));
    assert.ok(invalidPaths(experienceError).includes('experience'));

    const feesError = await rejectsValidation(createDoctor({ fees: -50 }));
    assert.ok(invalidPaths(feesError).includes('fees'));

    const infinityError = await rejectsValidation(createDoctor({ fees: Number.POSITIVE_INFINITY }));
    assert.ok(invalidPaths(infinityError).includes('fees'));
  });

  test('rejects invalid availability schedules', async () => {
    const base = { dayOfWeek: 1, startTime: '09:00', endTime: '13:00', slotDurationMinutes: 30 };

    const dayError = await rejectsValidation(
      createDoctor({ availability: [{ ...base, dayOfWeek: 7 }] }),
    );
    assert.ok(invalidPaths(dayError).some((path) => path.startsWith('availability')));

    const formatError = await rejectsValidation(
      createDoctor({ availability: [{ ...base, startTime: '9:00' }] }),
    );
    assert.ok(invalidPaths(formatError).some((path) => path.startsWith('availability')));

    const rangeError = await rejectsValidation(
      createDoctor({ availability: [{ ...base, startTime: '13:00', endTime: '09:00' }] }),
    );
    assert.ok(invalidPaths(rangeError).includes('availability'));

    const equalError = await rejectsValidation(
      createDoctor({ availability: [{ ...base, startTime: '10:00', endTime: '10:00' }] }),
    );
    assert.ok(invalidPaths(equalError).includes('availability'));

    const durationError = await rejectsValidation(
      createDoctor({ availability: [{ ...base, slotDurationMinutes: 4 }] }),
    );
    assert.ok(invalidPaths(durationError).some((path) => path.startsWith('availability')));

    const fractionError = await rejectsValidation(
      createDoctor({ availability: [{ ...base, slotDurationMinutes: 15.5 }] }),
    );
    assert.ok(invalidPaths(fractionError).some((path) => path.startsWith('availability')));
  });

  test('rejects a missing specialty', async () => {
    const error = await rejectsValidation(createDoctor({ specialty: '' }));
    assert.ok(invalidPaths(error).includes('specialty'));
  });
});

describe('Patient model', () => {
  test('normalizes whitespace in the contact value and trims the name', async () => {
    const patient = await createPatient({ name: '  Rohan Mehta  ', contact: '  +91   98765   43210  ' });
    assert.equal(patient.name, 'Rohan Mehta');
    assert.equal(patient.contact, '+91 98765 43210');
  });

  test('accepts common phone formats', async () => {
    for (const contact of ['9876543210', '+1 (555) 123-4567', '555.123.4567']) {
      const patient = await createPatient({ contact });
      assert.ok(patient.contact.length > 0);
    }
  });

  test('rejects invalid contact values', async () => {
    for (const contact of ['abc', '12345', '1234567890123456', 'phone: 9876543210', '']) {
      const error = await rejectsValidation(createPatient({ contact }));
      assert.ok(invalidPaths(error).includes('contact'), `contact "${contact}" should fail validation`);
    }
  });
});

describe('Appointment model', () => {
  test('rejects endTime equal to or earlier than startTime', async () => {
    const earlier = await rejectsValidation(
      createAppointment({ startTime: SLOT_START, endTime: new Date(SLOT_START.getTime() - 60_000) }),
    );
    assert.ok(invalidPaths(earlier).includes('endTime'));

    const equal = await rejectsValidation(
      createAppointment({ startTime: SLOT_START, endTime: new Date(SLOT_START.getTime()) }),
    );
    assert.ok(invalidPaths(equal).includes('endTime'));
  });

  test('rejects invalid type and status values', async () => {
    const typeError = await rejectsValidation(createAppointment({ type: 'PHONE' }));
    assert.ok(invalidPaths(typeError).includes('type'));

    const statusError = await rejectsValidation(createAppointment({ status: 'ARCHIVED' }));
    assert.ok(invalidPaths(statusError).includes('status'));
  });

  test('stores appointment times as UTC dates', async () => {
    const appointment = await createAppointment({ type: 'VIDEO', status: 'CONFIRMED' });
    const stored = await Appointment.findById(appointment._id).lean();
    assert.ok(stored);
    assert.ok(stored.startTime instanceof Date);
    assert.equal(stored.startTime.toISOString(), SLOT_START.toISOString());
    assert.equal(stored.type, 'VIDEO');
    assert.equal(stored.status, 'CONFIRMED');
  });
});

describe('SlotHold model', () => {
  test('rejects invalid date ranges and allows an expiry earlier than a future slot', async () => {
    const endError = await rejectsValidation(
      createSlotHold({ startTime: SLOT_START, endTime: SLOT_START }),
    );
    assert.ok(invalidPaths(endError).includes('endTime'));

    // Phase 05: lockedUntil is the five-minute hold expiry, which can be
    // earlier than the appointment time of a slot days in the future.
    const futureSlot = await createSlotHold({
      startTime: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      endTime: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000 + 30 * 60 * 1000),
      lockedUntil: new Date(Date.now() + 5 * 60 * 1000),
    });
    assert.equal(futureSlot.active, true);
    assert.equal(futureSlot.isExpired(), false);
  });

  test('reports expires state synchronously through instance and static helpers', async () => {
    const now = Date.now();
    const expired = await createSlotHold({
      startTime: new Date(now - 60 * 60 * 1000),
      endTime: new Date(now - 30 * 60 * 1000),
      lockedUntil: new Date(now - 10 * 60 * 1000),
    });
    assert.equal(expired.isExpired(), true);
    assert.equal(SlotHold.isActiveHold(expired), false);
    assert.equal(SlotHold.isActiveHold(expired, new Date(now - 20 * 60 * 1000)), true);

    const active = await createSlotHold({
      startTime: new Date(now - 5 * 60 * 1000),
      endTime: new Date(now + 25 * 60 * 1000),
      lockedUntil: new Date(now + 10 * 60 * 1000),
    });
    assert.equal(active.isExpired(), false);
    assert.equal(SlotHold.isActiveHold(active), true);
    // At the exact expiry time the hold is already expired.
    assert.equal(active.isExpired(new Date(active.lockedUntil.getTime())), true);
  });
});

describe('Waitlist model', () => {
  test('normalizes date to UTC midnight and sets default status and joinedAt', async () => {
    const date = new Date('2026-12-24T15:45:30.000Z');
    const entry = await createWaitlistEntry({ date });
    assert.equal(entry.date.toISOString(), APPOINTMENT_DAY.toISOString());
    assert.equal(entry.status, 'WAITING');
    assert.ok(entry.joinedAt instanceof Date);
  });

  test('rejects an invalid status and missing date', async () => {
    const statusError = await rejectsValidation(createWaitlistEntry({ status: 'PENDING' }));
    assert.ok(invalidPaths(statusError).includes('status'));

    const dateError = await rejectsValidation(createWaitlistEntry({ date: null }));
    assert.ok(invalidPaths(dateError).includes('date'));
  });
});

describe('Queue model', () => {
  test('normalizes appointmentDate to UTC midnight and defaults status to WAITING', async () => {
    const entry = await createQueueEntry({ appointmentDate: new Date('2026-12-24T18:30:00.000Z') });
    assert.equal(entry.appointmentDate.toISOString(), APPOINTMENT_DAY.toISOString());
    assert.equal(entry.status, 'WAITING');
    assert.equal(entry.tokenNumber, 1);
  });

  test('rejects invalid token numbers', async () => {
    const zero = await rejectsValidation(createQueueEntry({ tokenNumber: 0 }));
    assert.ok(invalidPaths(zero).includes('tokenNumber'));

    const fraction = await rejectsValidation(createQueueEntry({ tokenNumber: 1.5 }));
    assert.ok(invalidPaths(fraction).includes('tokenNumber'));
  });

  test('rejects an invalid status', async () => {
    const error = await rejectsValidation(createQueueEntry({ status: 'PENDING' }));
    assert.ok(invalidPaths(error).includes('status'));
  });
});

describe('required fields for every model', () => {
  const cases: Array<{
    name: string;
    validate: () => Promise<unknown>;
    required: string[];
  }> = [
    { name: 'User', validate: () => new User({}).validate(), required: ['name', 'email'] },
    { name: 'Doctor', validate: () => new Doctor({}).validate(), required: ['userId', 'specialty'] },
    { name: 'Patient', validate: () => new Patient({}).validate(), required: ['userId', 'name', 'contact'] },
    {
      name: 'Appointment',
      validate: () => new Appointment({}).validate(),
      required: ['doctorId', 'patientId', 'startTime', 'endTime', 'type'],
    },
    {
      name: 'SlotHold',
      validate: () => new SlotHold({}).validate(),
      required: ['doctorId', 'patientId', 'startTime', 'endTime', 'lockedUntil'],
    },
    {
      name: 'Waitlist',
      validate: () => new Waitlist({}).validate(),
      required: ['patientId', 'doctorId', 'date'],
    },
    {
      name: 'Queue',
      validate: () => new Queue({}).validate(),
      required: ['appointmentId', 'doctorId', 'appointmentDate', 'tokenNumber'],
    },
  ];

  for (const testCase of cases) {
    test(`${testCase.name} rejects a document without required fields`, async () => {
      const error = await rejectsValidation(testCase.validate());
      const paths = invalidPaths(error);
      for (const path of testCase.required) {
        assert.ok(paths.includes(path), `${testCase.name} should require ${path}`);
      }
    });
  }
});

describe('database initialization', () => {
  test('creates indexes for all seven collections, is repeatable and does not delete data', async () => {
    const targets = await createModelIndexes();
    // Seven domain collections plus the ScheduleLock concurrency guard collection.
    assert.equal(targets.length, 8);

    const user = await createUser();
    await createModelIndexes();

    const stored = await User.findById(user._id).lean();
    assert.ok(stored, 'existing data must survive index creation');

    const indexes = await User.collection.indexes();
    assert.ok(indexes.some((index) => index.name === 'email_1' && index.unique === true));
  });
});
