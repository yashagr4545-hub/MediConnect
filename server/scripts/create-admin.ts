/**
 * Create or update the initial ADMIN account. There is no public admin
 * registration, so this script is the only supported way to create an admin.
 *
 * Usage (from project root):
 *   ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD="StrongPass123" ADMIN_NAME="Hospital Admin" npm run create:admin
 *
 * Never run this with production secrets in shared shells or commit the values.
 */
import { connectToDatabase, disconnectFromDatabase } from '../src/config/database.js';
import { User } from '../src/models/User.model.js';
import { hashPassword } from '../src/utils/password.js';
import { passwordIssue } from '../src/validators/auth.validators.js';
import { EMAIL_PATTERN } from '../src/utils/databaseValidators.js';

const email = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD ?? '';
const name = (process.env.ADMIN_NAME ?? 'Hospital Administrator').trim();

function fail(message: string): never {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}

if (!EMAIL_PATTERN.test(email)) fail('ADMIN_EMAIL must be a valid email address');
if (!name || name.length < 2) fail('ADMIN_NAME must contain at least 2 characters');
const problem = passwordIssue(password);
if (problem) fail(`ADMIN_PASSWORD is invalid: ${problem}`);

const connected = await connectToDatabase();
if (!connected) fail('Could not connect to MongoDB. Check MONGODB_URI in server/.env');

try {
  const passwordHash = await hashPassword(password);
  const existing = await User.findOne({ email }).select('+passwordHash +tokenVersion');

  if (existing) {
    if (existing.role !== 'ADMIN') {
      fail(`A non-admin account already uses ${email}. Choose another email.`);
    }
    existing.name = name;
    existing.passwordHash = passwordHash;
    existing.isActive = true;
    existing.tokenVersion = (existing.tokenVersion ?? 0) + 1;
    await existing.save();
    console.log(`Updated existing ADMIN account: ${email}`);
  } else {
    await User.create({ name, email, role: 'ADMIN', isActive: true, passwordHash, tokenVersion: 0 });
    console.log(`Created ADMIN account: ${email}`);
  }
} finally {
  await disconnectFromDatabase();
}
