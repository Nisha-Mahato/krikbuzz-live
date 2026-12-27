import { useEffect, useState } from 'react';
import { Bell, BellOff, BellRing, Loader2 } from 'lucide-react';
import * as api from '../api';
import type { PublicUser } from '../../shared/types';

interface WicketAlertsButtonProps {
  token: string | null;
  user: PublicUser | null;
  authReady: boolean;
  onRequireAuth: (mode: 'login' | 'signup') => void;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
}

function serviceWorkerReady(): Promise<ServiceWorkerRegistration> {
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) => {
      window.setTimeout(() => reject(new Error('Service worker is not ready yet. Reload the page and try again.')), 6000);
    })
  ]);
}

/**
 * Optional bonus: browser push notifications for wickets.
 * Hidden automatically when VAPID keys are not configured or the browser has no Push API.
 */
export function WicketAlertsButton({
  token,
  user,
  authReady,
  onRequireAuth
}: WicketAlertsButtonProps): JSX.Element | null {
  const [supported, setSupported] = useState(false);
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ok =
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window &&
      window.isSecureContext;
    setSupported(ok);
    if (!ok) return;
    let cancelled = false;
    api
      .fetchPushKey()
      .then((res) => {
        if (!cancelled && res.enabled && res.publicKey) setPublicKey(res.publicKey);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!supported || !publicKey) return;
    let cancelled = false;
    if (Notification.permission !== 'granted') {
      setSubscribed(false);
      return;
    }
    serviceWorkerReady()
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => {
        if (!cancelled) setSubscribed(Boolean(sub));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [supported, publicKey, user?.id]);

  if (!supported || !publicKey) return null;

  const toggle = async (): Promise<void> => {
    if (busy || !authReady) return;
    if (!user || !token) {
      onRequireAuth('login');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const reg = await serviceWorkerReady();
      if (subscribed) {
        const existing = await reg.pushManager.getSubscription();
        if (existing) {
          await api.unsubscribePush(token, existing.endpoint).catch(() => undefined);
          await existing.unsubscribe();
        }
        setSubscribed(false);
      } else {
        const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
        if (permission !== 'granted') {
          setError(
            permission === 'denied'
              ? 'Notifications are blocked. Allow them for this site in your browser settings.'
              : 'Notification permission was not granted.'
          );
          return;
        }
        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource
          });
        }
        const json = sub.toJSON();
        if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
          throw new Error('The browser did not return complete push keys.');
        }
        await api.subscribePush(token, {
          endpoint: json.endpoint,
          keys: { p256dh: json.keys.p256dh, auth: json.keys.auth }
        });
        setSubscribed(true);
      }
    } catch (err) {
      setError((err as Error).message || 'Could not update wicket alerts.');
    } finally {
      setBusy(false);
    }
  };

  const blocked = typeof Notification !== 'undefined' && Notification.permission === 'denied' && !subscribed;
  const label = subscribed
    ? 'Wicket alerts on — click to turn off'
    : blocked
      ? 'Wicket alerts blocked in browser settings'
      : 'Turn on wicket alerts';

  return (
    <span className="relative inline-flex">
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={busy || !authReady}
        aria-pressed={subscribed}
        aria-label={label}
        title={error ?? label}
        className={`btn h-9 w-9 !px-0 ${
          subscribed
            ? 'border border-lime-400/30 bg-lime-400/10 text-lime-300 hover:bg-lime-400/15'
            : 'btn-ghost'
        }`}
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : subscribed ? (
          <BellRing className="h-4 w-4" aria-hidden="true" />
        ) : blocked ? (
          <BellOff className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Bell className="h-4 w-4" aria-hidden="true" />
        )}
      </button>
      {error ? (
        <span className="sr-only" role="status" aria-live="polite">
          {error}
        </span>
      ) : null}
    </span>
  );
}
