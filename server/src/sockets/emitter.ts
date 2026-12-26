import type { Server } from 'socket.io';
import { logger } from '../utils/logger.js';
import {
  SOCKET_EVENTS,
  type AppointmentUpdatedPayload,
  type WaitlistOfferPayload,
} from './events.js';

let socketServer: Server | null = null;

/** Room names used for role-specific, per-profile broadcasts. */
export const SOCKET_ROOMS = {
  patient: (patientId: string) => `patient:${patientId}`,
  doctor: (doctorId: string) => `doctor:${doctorId}`,
  admin: () => 'admin',
} as const;

export function setSocketServer(io: Server | null): void {
  socketServer = io;
}

/**
 * Emit a minimal appointment invalidation event to the owning patient, the
 * doctor and the admin room. No names, contact details or notes are sent.
 * Safe no-op when Socket.IO is not initialised (for example in unit tests).
 */
export function emitAppointmentUpdated(payload: AppointmentUpdatedPayload): void {
  if (!socketServer) return;
  try {
    socketServer
      .to(SOCKET_ROOMS.patient(payload.patientId))
      .to(SOCKET_ROOMS.doctor(payload.doctorId))
      .to(SOCKET_ROOMS.admin())
      .emit(SOCKET_EVENTS.APPOINTMENT_UPDATED, payload);
  } catch (error) {
    logger.error('Failed to emit appointment update event', error);
  }
}

/** Notify one waiting patient about a released-slot offer. */
export function emitWaitlistOffer(patientId: string, payload: WaitlistOfferPayload): void {
  if (!socketServer) return;
  try {
    socketServer.to(SOCKET_ROOMS.patient(patientId)).emit(SOCKET_EVENTS.WAITLIST_OFFER, payload);
  } catch (error) {
    logger.error('Failed to emit waitlist offer event', error);
  }
}
