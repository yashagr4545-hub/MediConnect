/**
 * Client-side form validation. The server validates every request again; these
 * rules only give fast, friendly feedback next to the matching field.
 */

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTACT_PATTERN = /^\+?[0-9][0-9\s\-().]{5,19}$/;

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;

export function validateName(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return 'Enter your full name';
  if (trimmed.length < 2) return 'Name must contain at least 2 characters';
  if (trimmed.length > 120) return 'Name must contain at most 120 characters';
  return null;
}

export function validateEmail(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return 'Enter your email address';
  if (trimmed.length > 254) return 'Email must contain at most 254 characters';
  if (!EMAIL_PATTERN.test(trimmed)) return 'Enter a valid email address, for example name@example.com';
  return null;
}

export function validateContact(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return 'Enter your phone number';
  if (!CONTACT_PATTERN.test(trimmed)) return 'Use digits, spaces, dashes or parentheses only';
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return 'Phone number must contain 7 to 15 digits';
  return null;
}

export function validatePassword(value: string): string | null {
  if (!value) return 'Enter a password';
  if (value.length < PASSWORD_MIN_LENGTH) return `Password must contain at least ${PASSWORD_MIN_LENGTH} characters`;
  if (value.length > PASSWORD_MAX_LENGTH) return `Password must contain at most ${PASSWORD_MAX_LENGTH} characters`;
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) {
    return 'Password must contain at least one letter and one number';
  }
  return null;
}

export function validateConfirmPassword(password: string, confirmPassword: string): string | null {
  if (!confirmPassword) return 'Enter your password again';
  if (password !== confirmPassword) return 'Passwords do not match';
  return null;
}

export function validateSpecialty(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return 'Enter your medical specialty';
  if (trimmed.length < 2) return 'Specialty must contain at least 2 characters';
  if (trimmed.length > 100) return 'Specialty must contain at most 100 characters';
  return null;
}

export function validateExperience(value: string): string | null {
  if (value.trim() === '') return 'Enter your years of experience';
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 'Enter years of experience as a number';
  if (parsed < 0) return 'Experience cannot be negative';
  if (parsed > 80) return 'Experience cannot be more than 80 years';
  return null;
}

export function validateFees(value: string): string | null {
  if (value.trim() === '') return 'Enter your consultation fees';
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 'Enter consultation fees as a number';
  if (parsed < 0) return 'Consultation fees cannot be negative';
  if (parsed > 1_000_000) return 'Consultation fees cannot be more than 1000000';
  return null;
}

export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
}

/** Simple strength estimate for the visual indicator. Not a validation rule. */
export function getPasswordStrength(password: string): PasswordStrength {
  if (!password) return { score: 0, label: 'Password strength' };

  let points = 0;
  if (password.length >= PASSWORD_MIN_LENGTH) points += 1;
  if (password.length >= 12) points += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) points += 1;
  if (/\d/.test(password)) points += 1;
  if (/[^A-Za-z0-9]/.test(password)) points += 1;

  if (validatePassword(password)) {
    return { score: points >= 2 ? 1 : 1, label: 'Weak' };
  }
  if (points >= 5) return { score: 4, label: 'Strong' };
  if (points >= 4) return { score: 3, label: 'Good' };
  if (points >= 3) return { score: 2, label: 'Fair' };
  return { score: 1, label: 'Weak' };
}
