/**
 * Socket.IO event names shared by the server and future client features.
 * Use namespaced names ("domain:action") so events stay easy to organise:
 *   appointment:status-updated
 *   availability:slot-changed
 *   notification:new
 */
export const SOCKET_EVENTS = {
  CONNECTION: 'connection',
  DISCONNECT: 'disconnect',
  CONNECT_ERROR: 'connect_error',
  SYSTEM_PING: 'system:ping',
  SYSTEM_PONG: 'system:pong',
  // Phase 07 live dashboard invalidation events. Payloads contain IDs and
  // minimal scheduling fields only; clients re-fetch authoritative data.
  APPOINTMENT_UPDATED: 'appointment:updated',
  WAITLIST_OFFER: 'waitlist:offer',
} as const;

export type SocketEventName = (typeof SOCKET_EVENTS)[keyof typeof SOCKET_EVENTS];

export interface SocketPingResponse {
  ok: boolean;
  timestamp: string;
}

export interface AppointmentUpdatedPayload {
  appointmentId: string;
  doctorId: string;
  patientId: string;
  startTime: string;
  status: string;
  action: 'created' | 'cancelled' | 'updated';
}

export interface WaitlistOfferPayload {
  entryId: string;
  doctorId: string;
  startTime: string;
  endTime: string;
  expiresAt: string;
}
