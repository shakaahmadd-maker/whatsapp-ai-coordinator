import { useCallback, useEffect, useState } from 'react';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function getDeviceLabel(): string {
  const ua = navigator.userAgent || '';
  if (/iphone|ipad|ipod/i.test(ua)) return 'iPhone / iPad';
  if (/android/i.test(ua)) return 'Android Device';
  if (/macintosh|mac os/i.test(ua)) return 'Mac Browser';
  if (/windows/i.test(ua)) return 'Windows Browser';
  return 'Web Browser';
}

export function useBrowserPush() {
  const [supported] = useState<boolean>(
    () => typeof window !== 'undefined' && 'Notification' in window
  );
  const [pushCapable] = useState<boolean>(
    () =>
      typeof window !== 'undefined' &&
      'Notification' in window &&
      'serviceWorker' in navigator &&
      'PushManager' in window
  );
  const [permission, setPermission] = useState<NotificationPermission>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'denied'
  );
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [subscriberCount, setSubscriberCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);

  const refreshPushState = useCallback(async () => {
    try {
      const res = await fetch('/api/push/status');
      if (res.ok) {
        const data = (await res.json()) as { subscriberCount?: number };
        setSubscriberCount(data.subscriberCount || 0);
      }
    } catch {
      // Ignore network hiccup
    }

    if (pushCapable && 'serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg?.pushManager) {
          const sub = await reg.pushManager.getSubscription();
          setIsSubscribed(Boolean(sub));
        }
      } catch {
        // Ignore registration errors
      }
    }
  }, [pushCapable]);

  useEffect(() => {
    void refreshPushState();
  }, [refreshPushState]);

  const enableNotifications = useCallback(async (): Promise<boolean> => {
    if (!supported) {
      setPushError('This browser does not support notifications.');
      return false;
    }
    setBusy(true);
    setPushError(null);
    try {
      const perm = await Notification.requestPermission();
      setPermission(perm);
      if (perm !== 'granted') {
        setPushError(
          'Notification permission was blocked. Allow notifications in your browser or site settings.'
        );
        return false;
      }

      if (pushCapable) {
        const statusRes = await fetch('/api/push/status');
        const statusData = (await statusRes.json().catch(() => ({}))) as {
          publicKey?: string;
        };

        const reg = await navigator.serviceWorker.ready;
        if (reg?.pushManager && statusData.publicKey) {
          let sub = await reg.pushManager.getSubscription();
          if (!sub) {
            sub = await reg.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: urlBase64ToUint8Array(statusData.publicKey) as BufferSource,
            });
          }
          const subRes = await fetch('/api/push/subscribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              subscription: sub.toJSON(),
              deviceLabel: getDeviceLabel(),
            }),
          });
          const subPayload = (await subRes.json().catch(() => ({}))) as {
            subscriberCount?: number;
            error?: string;
          };
          if (!subRes.ok) {
            throw new Error(subPayload.error || 'Could not register push device.');
          }
          setIsSubscribed(true);
          setSubscriberCount(subPayload.subscriberCount || 1);
          return true;
        }
      }

      // Permission granted in browser without PushManager (still supports tab/system Notification API)
      return true;
    } catch (err) {
      setPushError(
        err instanceof Error ? err.message : 'Unable to enable browser notifications.'
      );
      return false;
    } finally {
      setBusy(false);
    }
  }, [supported, pushCapable]);

  const disableNotifications = useCallback(async () => {
    setBusy(true);
    setPushError(null);
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = await reg?.pushManager?.getSubscription();
        if (sub) {
          await fetch('/api/push/unsubscribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ endpoint: sub.endpoint }),
          }).catch(() => {});
          await sub.unsubscribe().catch(() => {});
        }
      }
      setIsSubscribed(false);
      await refreshPushState();
    } finally {
      setBusy(false);
    }
  }, [refreshPushState]);

  const showBrowserNotification = useCallback(
    async (opts: { title: string; body: string; tag?: string }) => {
      if (!supported || Notification.permission !== 'granted') return;
      try {
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg && 'showNotification' in reg) {
            await reg.showNotification(opts.title, {
              body: opts.body,
              icon: '/pwa-192x192.png',
              badge: '/pwa-192x192.png',
              tag: opts.tag || 'ut-studio-alert',
              renotify: true,
            } as NotificationOptions);
            return;
          }
        }
        new Notification(opts.title, {
          body: opts.body,
          icon: '/pwa-192x192.png',
          tag: opts.tag || 'ut-studio-alert',
        });
      } catch {
        // Ignore OS notification blocked errors
      }
    },
    [supported]
  );

  const sendPushBroadcast = useCallback(
    async (opts: { title: string; body: string; url?: string }) => {
      setBusy(true);
      setPushError(null);
      try {
        const res = await fetch('/api/push/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(opts),
        });
        const data = (await res.json().catch(() => ({}))) as {
          delivered?: number;
          failed?: number;
          subscriberCount?: number;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Could not send popup notification.');
        }
        setSubscriberCount(data.subscriberCount || 0);
        // Also fire immediate local OS popup if this device isn't subscribed via PushManager yet
        if ((data.delivered || 0) === 0 && supported && Notification.permission === 'granted') {
          await showBrowserNotification({
            title: opts.title,
            body: opts.body,
            tag: `local-${Date.now()}`,
          });
        }
        return data;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Notification send failed.';
        setPushError(msg);
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [showBrowserNotification, supported]
  );

  return {
    supported,
    pushCapable,
    permission,
    isSubscribed,
    subscriberCount,
    busy,
    pushError,
    enableNotifications,
    disableNotifications,
    showBrowserNotification,
    sendPushBroadcast,
    refreshPushState,
  };
}
