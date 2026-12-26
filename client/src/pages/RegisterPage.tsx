import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Alert from '../components/Alert';
import AuthLayout from '../components/AuthLayout';
import Button from '../components/Button';
import FormInput from '../components/FormInput';
import PasswordInput from '../components/PasswordInput';
import RoleSelector from '../components/RoleSelector';
import { useAuth } from '../context/AuthContext';
import { parseApiError } from '../services/apiClient';
import { ROUTES } from '../routes/paths';
import { ROLES, type RegistrationRole } from '../types/auth';
import {
  getPasswordStrength,
  validateConfirmPassword,
  validateContact,
  validateEmail,
  validateExperience,
  validateFees,
  validateName,
  validatePassword,
  validateSpecialty,
} from '../utils/validation';

interface RegisterFormState {
  name: string;
  email: string;
  contact: string;
  role: RegistrationRole;
  password: string;
  confirmPassword: string;
  specialty: string;
  experience: string;
  fees: string;
  termsAccepted: boolean;
}

type FieldName = keyof RegisterFormState;
type FieldErrors = Partial<Record<FieldName, string | null>>;

const INITIAL_FORM: RegisterFormState = {
  name: '',
  email: '',
  contact: '',
  role: ROLES.PATIENT,
  password: '',
  confirmPassword: '',
  specialty: '',
  experience: '',
  fees: '',
  termsAccepted: false,
};

function validateField(form: RegisterFormState, field: FieldName): string | null {
  switch (field) {
    case 'name':
      return validateName(form.name);
    case 'email':
      return validateEmail(form.email);
    case 'contact':
      return validateContact(form.contact);
    case 'role':
      return form.role === ROLES.PATIENT || form.role === ROLES.DOCTOR ? null : 'Choose Patient or Doctor';
    case 'password':
      return validatePassword(form.password);
    case 'confirmPassword':
      return validateConfirmPassword(form.password, form.confirmPassword);
    case 'specialty':
      return form.role === ROLES.DOCTOR ? validateSpecialty(form.specialty) : null;
    case 'experience':
      return form.role === ROLES.DOCTOR ? validateExperience(form.experience) : null;
    case 'fees':
      return form.role === ROLES.DOCTOR ? validateFees(form.fees) : null;
    case 'termsAccepted':
      return form.termsAccepted ? null : 'You must accept the Terms of Use and Privacy Policy';
  }
}

function validateAll(form: RegisterFormState): FieldErrors {
  const fields: FieldName[] = [
    'name',
    'email',
    'contact',
    'role',
    'password',
    'confirmPassword',
    'termsAccepted',
  ];
  if (form.role === ROLES.DOCTOR) fields.push('specialty', 'experience', 'fees');

  const errors: FieldErrors = {};
  for (const field of fields) {
    const error = validateField(form, field);
    if (error) errors[field] = error;
  }
  return errors;
}

export default function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [form, setForm] = useState<RegisterFormState>(INITIAL_FORM);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const strength = useMemo(() => getPasswordStrength(form.password), [form.password]);
  const isDoctor = form.role === ROLES.DOCTOR;

  function updateField<K extends FieldName>(field: K, value: RegisterFormState[K]) {
    setForm((current) => {
      const next = { ...current, [field]: value };
      if (field === 'password' && next.confirmPassword) {
        // Re-check the confirmation when the password changes.
        const mismatch = validateConfirmPassword(next.password, next.confirmPassword);
        setErrors((prev) => ({ ...prev, confirmPassword: mismatch }));
      }
      return next;
    });
    setErrors((current) => ({ ...current, [field]: null }));
    setFormError(null);
  }

  function handleBlur(field: FieldName) {
    setErrors((current) => ({ ...current, [field]: validateField(form, field) }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const allErrors = validateAll(form);
    setErrors(allErrors);
    setFormError(null);

    if (Object.keys(allErrors).length > 0) {
      setFormError('Please check the highlighted fields and try again.');
      return;
    }

    setSubmitting(true);
    try {
      await register({
        name: form.name.trim(),
        email: form.email.trim(),
        contact: form.contact.trim(),
        password: form.password,
        confirmPassword: form.confirmPassword,
        role: form.role,
        termsAccepted: form.termsAccepted,
        ...(isDoctor
          ? {
              specialty: form.specialty.trim(),
              experience: Number(form.experience),
              fees: Number(form.fees),
            }
          : {}),
      });
      navigate(ROUTES.LOGIN, {
        replace: true,
        state: { notice: 'Account created successfully. Please log in with your email and password.' },
      });
    } catch (error) {
      const parsed = parseApiError(error, 'Registration failed. Please try again.');
      if (Object.keys(parsed.fieldErrors).length > 0) {
        setErrors((current) => ({ ...current, ...parsed.fieldErrors }));
      }
      setFormError(parsed.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Create your account"
      description="Join MediConnect in a few simple steps. Fields marked with * are required."
    >
      {formError && (
        <Alert variant="error" title="We could not create your account">
          {formError}
        </Alert>
      )}

      <form className="auth-form register-form" onSubmit={handleSubmit} noValidate>
        <fieldset className="form-section">
          <legend className="form-section-title">Personal information</legend>
          <div className="form-grid">
            <FormInput
              id="register-name"
              name="name"
              label="Full name"
              autoComplete="name"
              placeholder="For example, Asha Rao"
              value={form.name}
              onChange={(value) => updateField('name', value)}
              onBlur={() => handleBlur('name')}
              error={errors.name}
              required
              disabled={submitting}
            />
            <div className="form-grid-two">
              <FormInput
                id="register-email"
                name="email"
                label="Email address"
                type="email"
                autoComplete="email"
                inputMode="email"
                placeholder="name@example.com"
                value={form.email}
                onChange={(value) => updateField('email', value)}
                onBlur={() => handleBlur('email')}
                error={errors.email}
                required
                disabled={submitting}
              />
              <FormInput
                id="register-contact"
                name="contact"
                label="Contact number"
                type="tel"
                autoComplete="tel"
                inputMode="tel"
                placeholder="+91 98765 43210"
                hint="Include your country code if you use one."
                value={form.contact}
                onChange={(value) => updateField('contact', value)}
                onBlur={() => handleBlur('contact')}
                error={errors.contact}
                required
                disabled={submitting}
              />
            </div>
          </div>
        </fieldset>

        <div className="form-section">
          <RoleSelector
            value={form.role}
            onChange={(role) => updateField('role', role)}
            error={errors.role}
          />
        </div>

        {isDoctor && (
          <fieldset className="form-section form-section-doctor">
            <legend className="form-section-title">Professional information</legend>
            <p className="form-section-note">These details help patients find the right doctor.</p>
            <div className="form-grid">
              <FormInput
                id="register-specialty"
                name="specialty"
                label="Medical specialty"
                placeholder="For example, Cardiology"
                value={form.specialty}
                onChange={(value) => updateField('specialty', value)}
                onBlur={() => handleBlur('specialty')}
                error={errors.specialty}
                required
                disabled={submitting}
              />
              <div className="form-grid-two">
                <FormInput
                  id="register-experience"
                  name="experience"
                  label="Years of experience"
                  type="number"
                  min={0}
                  max={80}
                  step={1}
                  inputMode="numeric"
                  placeholder="For example, 12"
                  value={form.experience}
                  onChange={(value) => updateField('experience', value)}
                  onBlur={() => handleBlur('experience')}
                  error={errors.experience}
                  required
                  disabled={submitting}
                />
                <FormInput
                  id="register-fees"
                  name="fees"
                  label="Consultation fees"
                  type="number"
                  min={0}
                  step={1}
                  inputMode="decimal"
                  placeholder="For example, 800"
                  hint="Amount in your local currency."
                  value={form.fees}
                  onChange={(value) => updateField('fees', value)}
                  onBlur={() => handleBlur('fees')}
                  error={errors.fees}
                  required
                  disabled={submitting}
                />
              </div>
            </div>
          </fieldset>
        )}

        <fieldset className="form-section">
          <legend className="form-section-title">Account information</legend>
          <div className="form-grid">
            <div>
              <PasswordInput
                id="register-password"
                name="password"
                label="Password"
                autoComplete="new-password"
                hint="At least 8 characters, with at least one letter and one number."
                value={form.password}
                onChange={(value) => updateField('password', value)}
                onBlur={() => handleBlur('password')}
                error={errors.password}
                required
                disabled={submitting}
              />
              {form.password && (
                <div className={`strength strength-${strength.score}`} aria-live="polite">
                  <div className="strength-bars" aria-hidden="true">
                    {[1, 2, 3, 4].map((level) => (
                      <span key={level} className={`strength-bar${strength.score >= level ? ' strength-bar-on' : ''}`} />
                    ))}
                  </div>
                  <span className="strength-label">
                    Password strength: <strong>{strength.label}</strong>
                  </span>
                </div>
              )}
            </div>
            <PasswordInput
              id="register-confirm-password"
              name="confirmPassword"
              label="Confirm password"
              autoComplete="new-password"
              value={form.confirmPassword}
              onChange={(value) => updateField('confirmPassword', value)}
              onBlur={() => handleBlur('confirmPassword')}
              error={errors.confirmPassword}
              required
              disabled={submitting}
            />
          </div>
        </fieldset>

        <div className={`checkbox-field${errors.termsAccepted ? ' field-invalid' : ''}`}>
          <label className="checkbox-label" htmlFor="register-terms">
            <input
              id="register-terms"
              name="termsAccepted"
              type="checkbox"
              checked={form.termsAccepted}
              onChange={(event) => updateField('termsAccepted', event.target.checked)}
              onBlur={() => handleBlur('termsAccepted')}
              aria-invalid={errors.termsAccepted ? true : undefined}
              aria-describedby={errors.termsAccepted ? 'register-terms-error' : undefined}
              disabled={submitting}
            />
            <span>
              I agree to the MediConnect Terms of Use and Privacy Policy.
              <span className="field-required" aria-hidden="true"> *</span>
            </span>
          </label>
          {errors.termsAccepted && (
            <p id="register-terms-error" className="field-error" role="alert">
              <span className="field-error-icon" aria-hidden="true">
                !
              </span>
              <span>{errors.termsAccepted}</span>
            </p>
          )}
        </div>

        <Button type="submit" fullWidth loading={submitting} loadingLabel="Creating your account...">
          Create account
        </Button>
      </form>

      <p className="auth-switch">
        Already have an account? <Link to={ROUTES.LOGIN}>Log in</Link>
      </p>
    </AuthLayout>
  );
}
