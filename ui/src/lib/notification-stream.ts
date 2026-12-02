import { getAuthToken, notificationsApi } from './api';

export type NotificationConnection = 'connecting' | 'live' | 'reconnecting' | 'offline' | 'unauthorized';
const listeners = new Set<() => void>();
const statusListeners = new Set<() => void>();
let status: NotificationConnection = 'connecting';
let stop: (() => void) | undefined;

export const getNotificationConnection = () => status;
export const getServerNotificationConnection = (): NotificationConnection => 'connecting';
export function subscribeNotificationConnection(listener: () => void) {
  statusListeners.add(listener);
  return () => { statusListeners.delete(listener); };
}

function setStatus(next: NotificationConnection) {
  if (status === next) return;
  status = next;
  statusListeners.forEach(listener => listener());
}

/** Exactly one authenticated stream per browser tab, shared by the bell and notification center. */
export function subscribeNotificationUpdates(listener: () => void) {
  listeners.add(listener);
  if (!stop) stop = startStream();
  return () => {
    listeners.delete(listener);
    if (!listeners.size) { stop?.(); stop = undefined; }
  };
}

function startStream(): () => void {
  let stopped = false;
  let controller: AbortController | undefined;
  let reconnect: ReturnType<typeof setTimeout> | undefined;
  let pendingChange: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let blockedToken: string | null = null;
  let activeToken: string | null = null;

  const refresh = () => {
    if (pendingChange || stopped) return;
    // Coalesce bursts and multi-row read updates into one snapshot request per subscriber.
    pendingChange = setTimeout(() => {
      pendingChange = undefined;
      listeners.forEach(listener => listener());
    }, 60);
  };

  const connect = async () => {
    if (stopped || controller) return;
    const token = getAuthToken();
    if (!token || token === blockedToken) { setStatus('unauthorized'); return; }
    if (!navigator.onLine) { setStatus('offline'); return; }
    activeToken = token;
    const current = new AbortController();
    controller = current;
    setStatus(attempts ? 'reconnecting' : 'connecting');
    let graceful = false;
    let watchdog: ReturnType<typeof setTimeout>;
    const armWatchdog = (milliseconds: number) => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => current.abort(), milliseconds);
    };
    armWatchdog(15000);
    try {
      const response = await notificationsApi.openEvents(current.signal);
      if (response.status === 401 || response.status === 403) {
        blockedToken = token;
        setStatus('unauthorized');
        return;
      }
      if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
        throw new Error('Notification stream unavailable');
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        while (!stopped && !current.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          armWatchdog(45000);
          buffer += decoder.decode(value, { stream: true });
          if (buffer.length > 65536) throw new Error('Notification stream frame exceeded limit');
          let separator: RegExpExecArray | null;
          while ((separator = /\r?\n\r?\n/.exec(buffer))) {
            const frame = buffer.slice(0, separator.index);
            buffer = buffer.slice(separator.index + separator[0].length);
            const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
            if (!data) continue; // Heartbeat comments keep the transport alive without fetching snapshots.
            const event: { type?: string } = JSON.parse(data);
            if (event.type === 'ready') {
              attempts = 0;
              setStatus('live');
              refresh(); // Recover anything written while the client was disconnected.
            } else if (event.type === 'change') refresh();
            else if (event.type === 'reconnect') graceful = true;
            else if (event.type === 'retry') throw new Error('Notification stream restarting');
          }
        }
      } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
    } catch {
      // Lost connections are recovered below; notification content remains in the database.
    } finally {
      clearTimeout(watchdog!);
      if (controller === current) controller = undefined;
      if (!stopped && blockedToken !== getAuthToken()) {
        setStatus(navigator.onLine ? 'reconnecting' : 'offline');
        const delay = graceful ? 100 : Math.min(30000, 1000 * 2 ** Math.min(attempts++, 5));
        reconnect = setTimeout(() => { void connect(); }, delay);
      }
    }
  };

  const resume = () => {
    if (stopped) return;
    if (getAuthToken() !== activeToken) {
      blockedToken = null;
      attempts = 0;
      controller?.abort();
    }
    if (document.visibilityState === 'visible') refresh();
    if (!controller) {
      clearTimeout(reconnect);
      void connect();
    }
  };
  const offline = () => { setStatus('offline'); controller?.abort(); };
  // REST fallback is only active while the stream is unavailable, never during normal live delivery.
  const fallback = setInterval(() => {
    if (status !== 'live' && status !== 'unauthorized' && navigator.onLine && document.visibilityState === 'visible') refresh();
  }, 30000);
  window.addEventListener('focus', resume);
  window.addEventListener('online', resume);
  window.addEventListener('offline', offline);
  window.addEventListener('storage', resume);
  document.addEventListener('visibilitychange', resume);
  void connect();
  return () => {
    stopped = true;
    controller?.abort();
    clearTimeout(reconnect);
    clearTimeout(pendingChange);
    clearInterval(fallback);
    window.removeEventListener('focus', resume);
    window.removeEventListener('online', resume);
    window.removeEventListener('offline', offline);
    window.removeEventListener('storage', resume);
    document.removeEventListener('visibilitychange', resume);
    setStatus('connecting');
  };
}
