import mongoose from 'mongoose';
import { after, before, beforeEach } from 'node:test';
import { createModelIndexes } from '../../src/models/index.js';

/** Test database URI. Override with MONGODB_TEST_URI. The database name must contain "test". */
export const TEST_URI = process.env.MONGODB_TEST_URI?.trim() || 'mongodb://127.0.0.1:27017/mediconnect_test';

function databaseNameFromUri(uri: string): string {
  const withoutQuery = uri.split('?')[0] ?? uri;
  return withoutQuery.slice(withoutQuery.lastIndexOf('/') + 1);
}

/**
 * Connect to the test database, drop it once before the suite (test data only),
 * create all model indexes, clear collections before each test, and drop the
 * test database again after the suite.
 * Refuses to run when the database name does not contain "test".
 */
export function useTestDatabase(): void {
  const dbName = databaseNameFromUri(TEST_URI);
  if (!dbName.toLowerCase().includes('test')) {
    throw new Error(
      `Refusing to run tests: database name "${dbName}" must contain "test". Set MONGODB_TEST_URI to a dedicated test database.`,
    );
  }

  before(async () => {
    await mongoose.connect(TEST_URI, { autoIndex: false });
    await mongoose.connection.dropDatabase();
    await createModelIndexes();
  });

  beforeEach(async () => {
    const collections = mongoose.connection.collections;
    for (const collection of Object.values(collections)) {
      await collection.deleteMany({});
    }
  });

  after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
}
