interface LoadingIndicatorProps {
  label?: string;
  /** Hide the visible label but keep it for screen readers. */
  hideLabel?: boolean;
}

/** Small accessible spinner. The label is announced to screen readers. */
export default function LoadingIndicator({ label = 'Loading', hideLabel = false }: LoadingIndicatorProps) {
  return (
    <span className="spinner-wrap">
      <span className="spinner" aria-hidden="true" />
      <span className={hideLabel ? 'sr-only' : 'spinner-label'}>{label}</span>
    </span>
  );
}
