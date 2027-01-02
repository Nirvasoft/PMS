import { useEffect, useRef } from 'react';
import { useAppSelector, useAppDispatch } from '../store';
import { maintenanceApi } from '../store/api/maintenanceApi';
import {
  acquireSharedSocket,
  updateSharedSocketToken,
  releaseSharedSocket,
} from '../utils/socketManager';
import toast from 'react-hot-toast';

/**
 * Real-time WebSocket hook for the Maintenance module.
 *
 * Reuses the shared singleton Socket.IO connection via `socketManager` (no duplicate
 * connection, no reconnect storm on JWT refresh) and deduplicates event listener
 * registration across multiple mounted consumers so toasts and tag invalidations fire once.
 */

let maintenanceConsumerCount = 0;
let detachMaintenanceListeners: (() => void) | null = null;

export function useMaintenanceSocket() {
  const { accessToken } = useAppSelector((s) => s.auth);
  const dispatch = useAppDispatch();
  const isAuthenticated = Boolean(accessToken);
  const tokenRef = useRef<string | null>(accessToken);
  tokenRef.current = accessToken;

  useEffect(() => {
    updateSharedSocketToken(accessToken);
  }, [accessToken]);

  useEffect(() => {
    if (!isAuthenticated || !tokenRef.current) {
      return;
    }

    const socket = acquireSharedSocket(tokenRef.current);
    maintenanceConsumerCount += 1;

    // Attach maintenance listeners once even if multiple pages/widgets mount this hook
    if (maintenanceConsumerCount === 1 && !detachMaintenanceListeners) {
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

      const onTicketCreated = (data: { ticketId: string; ticketNumber: string; priority: string }) => {
        invalidateTickets();
        toast(`New ticket ${data.ticketNumber} (${data.priority})`, {
          id: `ticket-created-${data.ticketId}`,
          icon: '🔧',
          duration: 4000,
        });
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

      detachMaintenanceListeners = () => {
        socket.off('ticket:created', onTicketCreated);
        socket.off('ticket:assigned', onTicketAssigned);
        socket.off('ticket:updated', onTicketUpdated);
        socket.off('ticket:completed', onTicketCompleted);
        socket.off('ticket:escalated', onTicketEscalated);
        socket.off('ticket:cancelled', onTicketCancelled);
        socket.off('ticket:rated', onTicketRated);
      };
    }

    return () => {
      maintenanceConsumerCount = Math.max(0, maintenanceConsumerCount - 1);
      if (maintenanceConsumerCount === 0 && detachMaintenanceListeners) {
        detachMaintenanceListeners();
        detachMaintenanceListeners = null;
      }
      releaseSharedSocket();
    };
  }, [isAuthenticated, dispatch]);
}
