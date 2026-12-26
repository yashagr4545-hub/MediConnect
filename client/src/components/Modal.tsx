import { useEffect, useId, useRef, type ReactNode } from 'react';

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** When false, Escape and backdrop clicks do not close the dialog. */
  canClose?: boolean;
  size?: 'md' | 'lg';
}

/**
 * Accessible modal dialog: role="dialog", aria-modal, labelled title, focus
 * moved into the dialog, Escape and backdrop close, and focus returned to the
 * opener when it closes.
 */
export default function Modal({ title, onClose, children, canClose = true, size = 'md' }: ModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => {
      if (opener && document.contains(opener)) opener.focus();
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && canClose) {
        event.preventDefault();
        onClose();
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [canClose, onClose]);

  return (
    <div
      className="mc-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && canClose) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className={`mc-modal mc-modal-${size}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className="mc-modal-head">
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            className="mc-modal-close"
            aria-label="Close dialog"
            onClick={onClose}
            disabled={!canClose}
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
        <div className="mc-modal-body">{children}</div>
      </div>
    </div>
  );
}
