import QRCode from 'qrcode';
import { ApiError } from './ApiError.js';

/**
 * Reusable QR code helper for future appointment features
 * (appointment identification, confirmation, patient check-in).
 *
 * SECURITY RULE: encode an opaque identifier or a short verification URL only.
 * Never encode patient names, medical records, phone numbers, national IDs or
 * any other sensitive personal information in a QR code.
 */

export type QrErrorCorrectionLevel = 'L' | 'M' | 'Q' | 'H';

export interface QrCodeOptions {
  /** Image width in pixels. */
  size?: number;
  /** Error correction level. "M" balances size and resilience. */
  errorCorrectionLevel?: QrErrorCorrectionLevel;
  /** Quiet zone around the code, in modules. */
  margin?: number;
}

/** Hard limit for encoded content. Keeps codes small and readable. */
export const QR_MAX_CONTENT_LENGTH = 512;

const DEFAULT_OPTIONS: Required<QrCodeOptions> = {
  size: 256,
  errorCorrectionLevel: 'M',
  margin: 2,
};

function assertValidContent(value: string): string {
  const content = value.trim();
  if (content.length === 0) {
    throw ApiError.badRequest('QR code content must not be empty');
  }
  if (content.length > QR_MAX_CONTENT_LENGTH) {
    throw ApiError.badRequest(`QR code content must not exceed ${QR_MAX_CONTENT_LENGTH} characters`);
  }
  return content;
}

function toLibraryOptions(options: QrCodeOptions) {
  const merged = { ...DEFAULT_OPTIONS, ...options };
  return {
    errorCorrectionLevel: merged.errorCorrectionLevel,
    width: merged.size,
    margin: merged.margin,
  } as const;
}

/** Generate a QR code as a PNG data URL (useful in API responses and e-mails). */
export async function generateQrCodeDataUrl(value: string, options: QrCodeOptions = {}): Promise<string> {
  return QRCode.toDataURL(assertValidContent(value), toLibraryOptions(options));
}

/** Generate a QR code as a PNG buffer (useful for file storage or streaming). */
export async function generateQrCodeBuffer(value: string, options: QrCodeOptions = {}): Promise<Buffer> {
  return QRCode.toBuffer(assertValidContent(value), { ...toLibraryOptions(options), type: 'png' });
}

/** Generate a QR code as an SVG string. */
export async function generateQrCodeSvg(value: string, options: QrCodeOptions = {}): Promise<string> {
  return QRCode.toString(assertValidContent(value), { ...toLibraryOptions(options), type: 'svg' });
}
