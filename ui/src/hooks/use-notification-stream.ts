"use client";

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { getNotificationConnection, getServerNotificationConnection, subscribeNotificationConnection, subscribeNotificationUpdates } from '@/lib/notification-stream';

export function useNotificationStream(onChange: () => void) {
  const callback = useRef(onChange);
  useEffect(() => { callback.current = onChange; }, [onChange]);
  useEffect(() => subscribeNotificationUpdates(() => callback.current()), []);
  return useSyncExternalStore(subscribeNotificationConnection, getNotificationConnection, getServerNotificationConnection);
}
