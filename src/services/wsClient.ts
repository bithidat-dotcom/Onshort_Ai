import { resolveWsUrl } from '../utils/apiConfig';

export type RealtimeEvent =
  | { type: 'connected'; clientId: string; ts: number }
  | { type: 'pong'; ts: number }
  | { type: 'library:updated'; videoId?: string; action: 'upload' | 'update' | 'delete' }
  | { type: 'dub:ready'; videoId: string; lang: string };

type EventListener = (ev: RealtimeEvent) => void;

const listeners = new Set<EventListener>();
let socket: WebSocket | null = null;
let reconnectTimer: number | null = null;
let pingTimer: number | null = null;
let reconnectAttempt = 0;
let initialized = false;
let wsDisabled = false;

export function isRealtimeWsConnected(): boolean {
  return Boolean(socket && socket.readyState === WebSocket.OPEN);
}

function clearTimers(): void {
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (pingTimer !== null) {
    window.clearInterval(pingTimer);
    pingTimer = null;
  }
}

function scheduleReconnect(): void {
  if (wsDisabled || reconnectTimer !== null) return;
  const delayMs = Math.min(25_000, 1200 * Math.pow(1.6, Math.min(reconnectAttempt, 6)));
  reconnectAttempt += 1;
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    connectWs();
  }, delayMs);
}

function connectWs(): void {
  if (wsDisabled || typeof window === 'undefined' || !('WebSocket' in window)) return;
  if (
    socket &&
    (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }

  let everOpened = false;
  try {
    const ws = new WebSocket(resolveWsUrl('/ws'));
    socket = ws;

    ws.onopen = () => {
      everOpened = true;
      reconnectAttempt = 0;
      clearTimers();
      pingTimer = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
          } catch {
            // ignore transient send failure
          }
        }
      }, 22_000);
    };

    ws.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(String(msg.data)) as RealtimeEvent;
        if (parsed && typeof parsed.type === 'string') {
          for (const cb of listeners) {
            cb(parsed);
          }
        }
      } catch {
        // ignore non-JSON frames
      }
    };

    ws.onerror = () => {
      // Handled cleanly in onclose
    };

    ws.onclose = () => {
      clearTimers();
      if (socket === ws) {
        socket = null;
      }
      // On serverless static hosts without WS upgrade support, stop futile retries after 3 initial misses
      if (!everOpened && reconnectAttempt >= 3) {
        wsDisabled = true;
        return;
      }
      if (listeners.size > 0) {
        scheduleReconnect();
      }
    };
  } catch {
    scheduleReconnect();
  }
}

export function subscribeRealtimeEvents(listener: EventListener): () => void {
  listeners.add(listener);
  if (!initialized && typeof window !== 'undefined') {
    initialized = true;
    window.addEventListener('online', () => {
      wsDisabled = false;
      reconnectAttempt = 0;
      connectWs();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        connectWs();
      }
    });
  }
  connectWs();
  return () => {
    listeners.delete(listener);
  };
}

export function resetRealtimeWs(): void {
  wsDisabled = false;
  reconnectAttempt = 0;
  try {
    socket?.close();
  } catch {
    // ignore
  }
  socket = null;
  clearTimers();
  if (listeners.size > 0) connectWs();
}
