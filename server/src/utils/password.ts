import bcrypt from 'bcryptjs';

/** bcrypt cost factor. Increase only with a measured performance check. */
export const PASSWORD_SALT_ROUNDS = 12;

/** Hash a plaintext password with bcrypt. Plaintext passwords are never stored. */
export async function hashPassword(plainPassword: string): Promise<string> {
  return bcrypt.hash(plainPassword, PASSWORD_SALT_ROUNDS);
}

/** Compare a plaintext password with a stored bcrypt hash. */
export async function verifyPassword(plainPassword: string, passwordHash: string): Promise<boolean> {
  return bcrypt.compare(plainPassword, passwordHash);
}
