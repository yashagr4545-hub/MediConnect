interface ValidationMessageProps {
  id: string;
  message?: string | null;
}

/**
 * Field-level error. Uses an icon and text, not colour alone, and is linked to
 * its input through aria-describedby. role="alert" announces the message.
 */
export default function ValidationMessage({ id, message }: ValidationMessageProps) {
  if (!message) return null;
  return (
    <p id={id} className="field-error" role="alert">
      <span className="field-error-icon" aria-hidden="true">
        !
      </span>
      <span>{message}</span>
    </p>
  );
}
