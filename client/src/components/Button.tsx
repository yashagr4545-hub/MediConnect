import type { ButtonHTMLAttributes, ReactNode } from 'react';
import LoadingIndicator from './LoadingIndicator';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost';
  fullWidth?: boolean;
  loading?: boolean;
  loadingLabel?: string;
  children: ReactNode;
}

/** Primary, secondary and quiet button with a consistent disabled and loading state. */
export default function Button({
  variant = 'primary',
  fullWidth = false,
  loading = false,
  loadingLabel,
  children,
  className,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  const classes = ['btn', `btn-${variant}`, fullWidth ? 'btn-block' : '', className ?? ''].filter(Boolean).join(' ');

  return (
    <button type={type} className={classes} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? (
        <>
          <LoadingIndicator label={loadingLabel ?? 'Please wait'} hideLabel />
          <span>{loadingLabel ?? children}</span>
        </>
      ) : (
        children
      )}
    </button>
  );
}
