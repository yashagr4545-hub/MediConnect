import { ROLES, type RegistrationRole } from '../types/auth';

interface RoleSelectorProps {
  value: RegistrationRole;
  onChange: (role: RegistrationRole) => void;
  error?: string | null;
}

const OPTIONS: Array<{ value: RegistrationRole; title: string; description: string; icon: string }> = [
  {
    value: ROLES.PATIENT,
    title: 'Patient',
    description: 'Book appointments and manage your visits.',
    icon: 'P',
  },
  {
    value: ROLES.DOCTOR,
    title: 'Doctor',
    description: 'Join as a doctor and share your practice details.',
    icon: 'D',
  },
];

/** Accessible radio group for the two public account types. ADMIN is never shown. */
export default function RoleSelector({ value, onChange, error }: RoleSelectorProps) {
  const errorId = error ? 'role-error' : undefined;

  return (
    <fieldset className="role-fieldset" aria-describedby={errorId}>
      <legend className="field-label">
        Account type<span className="field-required" aria-hidden="true"> *</span>
      </legend>
      <div className="role-options">
        {OPTIONS.map((option) => {
          const id = `role-${option.value.toLowerCase()}`;
          const checked = value === option.value;
          return (
            <label key={option.value} htmlFor={id} className={`role-option${checked ? ' role-option-selected' : ''}`}>
              <input
                id={id}
                type="radio"
                name="role"
                value={option.value}
                checked={checked}
                onChange={() => onChange(option.value)}
                className="role-radio"
              />
              <span className="role-icon" aria-hidden="true">
                {option.icon}
              </span>
              <span className="role-text">
                <span className="role-title">{option.title}</span>
                <span className="role-description">{option.description}</span>
              </span>
            </label>
          );
        })}
      </div>
      {error && (
        <p id="role-error" className="field-error" role="alert">
          <span className="field-error-icon" aria-hidden="true">
            !
          </span>
          <span>{error}</span>
        </p>
      )}
    </fieldset>
  );
}
