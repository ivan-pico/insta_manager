import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useAccounts } from '../api/hooks';
import type { Account } from '../api/types';
import { DEFAULT_TIMEZONE } from '../lib/dates';

const STORAGE_KEY = 'im.activeAccountId';

type ActiveAccountValue = {
  accounts: Account[];
  isLoading: boolean;
  activeAccount: Account | null;
  activeAccountId: string | null;
  timezone: string;
  setActiveAccountId: (id: string) => void;
};

const ActiveAccountContext = createContext<ActiveAccountValue | null>(null);

function readStored(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function ActiveAccountProvider({ children }: { children: ReactNode }) {
  const { data, isPending } = useAccounts();
  const [selected, setSelected] = useState<string | null>(readStored);

  const accounts = useMemo(() => data ?? [], [data]);
  const activeAccount = accounts.find((a) => a.id === selected) ?? accounts[0] ?? null;

  const setActiveAccountId = useCallback((id: string) => {
    setSelected(id);
    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch {
      // almacenamiento no disponible: solo en memoria
    }
  }, []);

  const value: ActiveAccountValue = {
    accounts,
    isLoading: isPending,
    activeAccount,
    activeAccountId: activeAccount?.id ?? null,
    timezone: activeAccount?.timezone ?? DEFAULT_TIMEZONE,
    setActiveAccountId,
  };

  return <ActiveAccountContext.Provider value={value}>{children}</ActiveAccountContext.Provider>;
}

export function useActiveAccount(): ActiveAccountValue {
  const ctx = useContext(ActiveAccountContext);
  if (!ctx) throw new Error('useActiveAccount debe usarse dentro de <ActiveAccountProvider>');
  return ctx;
}
