import { useState, type ChangeEvent } from 'react';
import FormInput, { type FormInputProps } from './FormInput';

type PasswordInputProps = Omit<FormInputProps, 'type' | 'trailing'>;

/** Password field with a large, labelled Show/Hide toggle button. */
export default function PasswordInput({ id, ...rest }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <FormInput
      {...rest}
      id={id}
      type={visible ? 'text' : 'password'}
      trailing={
        <button
          type="button"
          className="password-toggle"
          onClick={() => setVisible((current) => !current)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          aria-controls={id}
        >
          {visible ? 'Hide' : 'Show'}
        </button>
      }
      onChange={(value: string, event: ChangeEvent<HTMLInputElement>) => {
        rest.onChange(value, event);
      }}
    />
  );
}
