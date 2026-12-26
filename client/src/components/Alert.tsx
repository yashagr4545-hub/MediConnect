import type { ReactNode } from 'react';

interface AlertProps {
  variant: 'error' | 'success' | 'info';
  title?: string;
  children: ReactNode;
}

/** Page-level notification. Errors use role="alert"; other notices use role="status". */
export default function Alert({ variant, title, children }: AlertProps) {
  const icon = variant === 'success' ? '✓' : variant === 'error' ? '!' : 'i';
  return (
    <div className={`alert alert-${variant}`} role={variant === 'error' ? 'alert' : 'status'}>
      <span className="alert-icon" aria-hidden="true">
        {icon}
      </span>
      <div className="alert-body">
        {title && <p className="alert-title">{title}</p>}
        <div className="alert-message">{children}</div>
      </div>
    </div>
  );
}
