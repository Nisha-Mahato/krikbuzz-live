import { useCallback, useEffect, useState } from 'react';
import * as api from '../api';
import type { PublicUser } from '../../shared/types';

const TOKEN_KEY = 'krikbuzz:token';

function readToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function writeToken(token: string | null): void {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage can be unavailable in private mode; the in-memory session still works.
  }
}

export interface AuthState {
  user: PublicUser | null;
  token: string | null;
  ready: boolean;
  login: (email: string, password: string) => Promise<PublicUser>;
  signup: (name: string, email: string, password: string) => Promise<PublicUser>;
  logout: () => void;
}

export function useAuth(): AuthState {
  const [token, setToken] = useState<string | null>(() => readToken());
  const [user, setUser] = useState<PublicUser | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const existing = readToken();
    if (!existing) {
      setReady(true);
      return;
    }
    api
      .fetchMe(existing)
      .then((me) => {
        if (cancelled) return;
        setToken(existing);
        setUser(me);
      })
      .catch(() => {
        if (cancelled) return;
        writeToken(null);
        setToken(null);
        setUser(null);
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onStorage = (event: StorageEvent): void => {
      if (event.key !== TOKEN_KEY) return;
      if (!event.newValue) {
        setToken(null);
        setUser(null);
        return;
      }
      setToken(event.newValue);
      api
        .fetchMe(event.newValue)
        .then((me) => setUser(me))
        .catch(() => {
          writeToken(null);
          setToken(null);
          setUser(null);
        });
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const adopt = useCallback((auth: api.AuthResponse): PublicUser => {
    writeToken(auth.token);
    setToken(auth.token);
    setUser(auth.user);
    return auth.user;
  }, []);

  const login = useCallback(
    async (email: string, password: string): Promise<PublicUser> => {
      const auth = await api.login({ email, password });
      return adopt(auth);
    },
    [adopt]
  );

  const signup = useCallback(
    async (name: string, email: string, password: string): Promise<PublicUser> => {
      const auth = await api.signup({ name, email, password });
      return adopt(auth);
    },
    [adopt]
  );

  const logout = useCallback((): void => {
    writeToken(null);
    setToken(null);
    setUser(null);
  }, []);

  return { user, token, ready, login, signup, logout };
}
