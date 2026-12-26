/**
 * Small logger for application events. HTTP access logs use morgan.
 * Never pass secrets, tokens, passwords or patient data to these functions.
 */
function timestamp(): string {
  return new Date().toISOString();
}

export const logger = {
  info(message: string): void {
    console.log(`[${timestamp()}] INFO  ${message}`);
  },
  warn(message: string): void {
    console.warn(`[${timestamp()}] WARN  ${message}`);
  },
  error(message: string, error?: unknown): void {
    console.error(`[${timestamp()}] ERROR ${message}`);
    if (error instanceof Error && error.stack) {
      console.error(error.stack);
    }
  },
};
