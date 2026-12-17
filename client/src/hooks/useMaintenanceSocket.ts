import { useEffect } from 'react';
import { io, Socket } from 'socket.io-client';
import { useAppSelector, useAppDispatch } from '../store';
import { maintenanceApi } from '../store/api/maintenanceApi';
import { getDeviceFingerprint } from '../utils/deviceFingerprint';
import toast from 'react-hot-toast';

/**
 * Real-time WebSocket hook for the Maintenance module.
 *
 * Connects to the same-origin Socket.IO server and listens for maintenance events:
 * - ticket:created → invalidates ticket list + stats
 * - ticket:assigned → invalidates ticket list + detail + stats
 * - ticket:updated → invalidates ticket list + detail (covers WO start/hold/resume)
 * - ticket:completed → invalidates everything
 * - ticket:escalated → invalidates ticket detail
 * - ticket:cancelled → invalidates ticket list + stats
 * - ticket:rated → invalidates ticket list + detail
 */

let socketRef: Socket | null = null;
let consumerCount = 0;

function releaseSocketIfUnused() {
  if (consumerCount <= 0 && socketRef) {
    socketRef.disconnect();
    socketRef = null;
  }
}

export function useMaintenanceSocket() {
  const { accessToken } = useAppSelector((s) => s.auth);
  const dispatch = useAppDispatch();

  useEffect(() => {
    if (!accessToken) {
      if (socketRef) {
        socketRef.disconnect();
        socketRef = null;
      }
      return;
    }

    const authPayload = {
      token: accessToken,
      deviceFingerprint: getDeviceFingerprint(),
    };

    if (!socketRef) {
      socketRef = io({
        auth: authPayload,
        path: '/socket.io',
        transports: ['websocket', 'polling'],
        reconnection: true,
      });
    } else {
      socketRef.auth = authPayload;
      if (!socketRef.connected) {
        socketRef.connect();
      }
    }

    const socket = socketRef;
    consumerCount += 1;

    const invalidateTickets = () => {
      dispatch(maintenanceApi.util.invalidateTags(['Tickets', 'MaintenanceStats']));
    };

    const invalidateTicketDetail = (ticketId: string) => {
      dispatch(maintenanceApi.util.invalidateTags([
        { type: 'TicketDetail', id: ticketId },
        'Tickets',
        'MaintenanceStats',
      ]));
    };

    // ── Named Event Handlers (for exact cleanup without clobbering sibling consumers) ──
    const onTicketCreated = (data: { ticketId: string; ticketNumber: string; priority: string }) => {
      invalidateTickets();
      toast(`New ticket ${data.ticketNumber} (${data.priority})`, { icon: '🔧', duration: 4000 });
    };
    const onTicketAssigned = (data: { ticketId: string; ticketNumber: string }) => {
      invalidateTicketDetail(data.ticketId);
    };
    const onTicketUpdated = (data: { ticketId: string; status: string }) => {
      invalidateTicketDetail(data.ticketId);
    };
    const onTicketCompleted = (data: { ticketId: string }) => {
      invalidateTicketDetail(data.ticketId);
      dispatch(maintenanceApi.util.invalidateTags(['WorkOrders']));
    };
    const onTicketEscalated = (data: { ticketId: string }) => {
      invalidateTicketDetail(data.ticketId);
    };
    const onTicketCancelled = () => {
      invalidateTickets();
    };
    const onTicketRated = (data: { ticketId: string }) => {
      invalidateTicketDetail(data.ticketId);
    };

    socket.on('ticket:created', onTicketCreated);
    socket.on('ticket:assigned', onTicketAssigned);
    socket.on('ticket:updated', onTicketUpdated);
    socket.on('ticket:completed', onTicketCompleted);
    socket.on('ticket:escalated', onTicketEscalated);
    socket.on('ticket:cancelled', onTicketCancelled);
    socket.on('ticket:rated', onTicketRated);

    return () => {
      socket.off('ticket:created', onTicketCreated);
      socket.off('ticket:assigned', onTicketAssigned);
      socket.off('ticket:updated', onTicketUpdated);
      socket.off('ticket:completed', onTicketCompleted);
      socket.off('ticket:escalated', onTicketEscalated);
      socket.off('ticket:cancelled', onTicketCancelled);
      socket.off('ticket:rated', onTicketRated);
      consumerCount = Math.max(0, consumerCount - 1);
      releaseSocketIfUnused();
    };
  }, [accessToken, dispatch]);
}
