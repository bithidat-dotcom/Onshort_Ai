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

function buildWsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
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
  if (reconnectTimer !== null) return;
  const delayMs = Math.min(20_000, 1000 * Math.pow(1.6, Math.min(reconnectAttempt, 6)));
  reconnectAttempt += 1;
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    connectWs();
  }, delayMs);
}

function connectWs(): void {
  if (typeof window === 'undefined' || !('WebSocket' in window)) return;
  if (
    socket &&
    (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }

  try {
    const ws = new WebSocket(buildWsUrl());
    socket = ws;

    ws.onopen = () => {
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
      // Handled gracefully by onclose reconnect backoff without uncaught errors
    };

    ws.onclose = () => {
      clearTimers();
      if (socket === ws) {
        socket = null;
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
    window.addEventListener('online', () => connectWs());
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
