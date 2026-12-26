import { User } from './User.model.js';
import { Doctor } from './Doctor.model.js';
import { Patient } from './Patient.model.js';
import { Appointment } from './Appointment.model.js';
import { SlotHold } from './SlotHold.model.js';
import { ScheduleLock } from './ScheduleLock.model.js';
import { Waitlist } from './Waitlist.model.js';
import { Queue } from './Queue.model.js';

export { User, Doctor, Patient, Appointment, SlotHold, ScheduleLock, Waitlist, Queue };

/** All MediConnect models, keyed by name. ScheduleLock is the concurrency guard collection. */
export const MODELS = { User, Doctor, Patient, Appointment, SlotHold, ScheduleLock, Waitlist, Queue } as const;

export interface IndexTarget {
  model: string;
  collection: string;
}

/**
 * Create all indexes declared by the schemas. Safe to run repeatedly:
 * `createIndexes()` only creates missing indexes and never drops data or indexes.
 * Throws when the database is not connected or when index creation fails.
 */
export async function createModelIndexes(): Promise<IndexTarget[]> {
  const targets: IndexTarget[] = [];
  for (const [name, model] of Object.entries(MODELS)) {
    await model.createIndexes();
    targets.push({ model: name, collection: model.collection.collectionName });
  }
  return targets;
}
