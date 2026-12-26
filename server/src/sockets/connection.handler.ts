import type { Server, Socket } from 'socket.io';
import { Doctor, Patient } from '../models/index.js';
import { logger } from '../utils/logger.js';
import { SOCKET_ROOMS } from './emitter.js';
import { SOCKET_EVENTS, type SocketPingResponse } from './events.js';

function describeSocket(socket: Socket): string {
  const user = socket.data.user;
  return user ? `${socket.id} (user ${user.id}, role ${user.role})` : `${socket.id} (anonymous)`;
}

/**
 * Join the authenticated socket to its role-specific, per-profile rooms.
 * Another patient or doctor can never receive these room events.
 */
async function joinRoleRooms(socket: Socket): Promise<string[]> {
  const user = socket.data.user;
  if (!user) return [];
  const rooms: string[] = [];
  try {
    if (user.role === 'PATIENT') {
      const patient = await Patient.findOne({ userId: user.id }).select('_id').lean();
      if (patient) rooms.push(SOCKET_ROOMS.patient(String(patient._id)));
    } else if (user.role === 'DOCTOR') {
      const doctor = await Doctor.findOne({ userId: user.id }).select('_id').lean();
      if (doctor) rooms.push(SOCKET_ROOMS.doctor(String(doctor._id)));
    } else if (user.role === 'ADMIN') {
      rooms.push(SOCKET_ROOMS.admin());
    }
    for (const room of rooms) socket.join(room);
  } catch (error) {
    logger.error('Failed to assign socket rooms', error);
  }
  return rooms;
}

/**
 * Handle one authenticated or anonymous socket connection.
 * Add feature handlers here (or in separate modules) in later phases.
 */
function handleConnection(socket: Socket): void {
  logger.info(`Socket connected: ${describeSocket(socket)}`);

  void joinRoleRooms(socket).then((rooms) => {
    if (rooms.length > 0) {
      logger.info(`Socket ${socket.id} joined ${rooms.length} room(s)`);
    }
  });

  socket.on(SOCKET_EVENTS.SYSTEM_PING, (_payload: unknown, callback?: (response: SocketPingResponse) => void) => {
    const response: SocketPingResponse = { ok: true, timestamp: new Date().toISOString() };
    if (typeof callback === 'function') callback(response);
    socket.emit(SOCKET_EVENTS.SYSTEM_PONG, response);
  });

  socket.on(SOCKET_EVENTS.DISCONNECT, (reason: string) => {
    logger.info(`Socket disconnected: ${socket.id} (${reason})`);
  });
}

/** Register all top-level Socket.IO connection handlers. */
export function registerSocketHandlers(io: Server): void {
  io.on(SOCKET_EVENTS.CONNECTION, handleConnection);
}
