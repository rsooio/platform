import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { dataApi, errorText } from './api.ts';
import type { PlatformRecord } from './types.ts';

export interface ToastState {
  id: number;
  message: string;
  kind: 'ok' | 'error';
}

interface AdminContextValue {
  records: PlatformRecord[];
  reload: () => Promise<void>;
  notify: (message: string, kind?: 'ok' | 'error') => void;
  loaded: boolean;
  toast: ToastState | null;
}

const AdminContext = createContext<AdminContextValue | null>(null);

export function AdminProvider({ children }: { children?: ReactNode }) {
  const [records, setRecords] = useState<PlatformRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const timerRef = useRef<number | undefined>(undefined);

  const notify = useCallback((message: string, kind: 'ok' | 'error' = 'ok') => {
    setToast({ id: Date.now(), message, kind });
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setToast(null), kind === 'error' ? 4500 : 2200);
  }, []);

  const reload = useCallback(async () => {
    setRecords(await dataApi.list());
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        await reload();
      } catch (err) {
        notify(errorText(err), 'error');
      } finally {
        setLoaded(true);
      }
    })();
  }, [reload, notify]);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  return <AdminContext.Provider value={{ records, reload, notify, loaded, toast }}>{children}</AdminContext.Provider>;
}

export function useAdmin(): AdminContextValue {
  const value = useContext(AdminContext);
  if (!value) throw new Error('useAdmin 必须在 AdminProvider 内使用');
  return value;
}
