import type { ChangeEvent, FocusEvent, InputHTMLAttributes, ReactNode } from 'react';
import ValidationMessage from './ValidationMessage';

export interface FormInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'onChange' | 'onBlur'> {
  id: string;
  label: string;
  value: string;
  onChange: (value: string, event: ChangeEvent<HTMLInputElement>) => void;
  onBlur?: (event: FocusEvent<HTMLInputElement>) => void;
  error?: string | null;
  hint?: ReactNode;
  optionalText?: string;
  trailing?: ReactNode;
}

/**
 * Accessible form field: visible label, required marker, hint text, inline error
 * message linked with aria-describedby and aria-invalid on the input.
 */
export default function FormInput({
  id,
  label,
  value,
  onChange,
  onBlur,
  error,
  hint,
  optionalText,
  required,
  trailing,
  className,
  ...rest
}: FormInputProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={['field', error ? 'field-invalid' : '', className ?? ''].filter(Boolean).join(' ')}>
      <label htmlFor={id} className="field-label">
        {label}
        {required ? (
          <span className="field-required" aria-hidden="true">
            {' '}
            *
          </span>
        ) : (
          optionalText && <span className="field-optional"> ({optionalText})</span>
        )}
      </label>
      {hint && (
        <p id={hintId} className="field-hint">
          {hint}
        </p>
      )}
      <div className={trailing ? 'field-control-with-trailing' : 'field-control'}>
        <input
          id={id}
          className="field-input"
          value={value}
          onChange={(event) => onChange(event.target.value, event)}
          onBlur={onBlur}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          {...rest}
        />
        {trailing}
      </div>
      <ValidationMessage id={`${id}-error`} message={error} />
    </div>
  );
}
