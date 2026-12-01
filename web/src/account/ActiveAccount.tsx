import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useAccounts } from '../api/hooks';
import type { Account } from '../api/types';
import { DEFAULT_TIMEZONE, browserTimezone } from '../lib/dates';

const STORAGE_KEY = 'im.activeAccountId';
/** Valor del selector para ver todas las cuentas a la vez. */
export const ALL_ACCOUNTS = 'all';

type ActiveAccountValue = {
  accounts: Account[];
  isLoading: boolean;
  /** Cuenta concreta (en «Todas las cuentas» es la primera: sirve de valor por defecto en el editor). */
  activeAccount: Account | null;
  activeAccountId: string | null;
  /** True si el selector está en «Todas las cuentas». */
  isAll: boolean;
  /** Cuenta por la que filtrar listados; `undefined` = todas. */
  viewAccountId: string | undefined;
  /** Zona horaria de la cuenta activa (en «Todas las cuentas», la del navegador). */
  timezone: string;
  /** Zona horaria de una cuenta concreta (cae a `timezone` si no existe). */
  timezoneFor: (accountId: string) => string;
  /** Nombre visible de una cuenta (@usuario o nombre interno). */
  accountName: (accountId: string) => string;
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
  const isAll = selected === ALL_ACCOUNTS && accounts.length > 0;
  const activeAccount = accounts.find((a) => a.id === selected) ?? accounts[0] ?? null;
  const timezone = isAll ? browserTimezone() : (activeAccount?.timezone ?? DEFAULT_TIMEZONE);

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
    isAll,
    viewAccountId: isAll ? undefined : (activeAccount?.id ?? undefined),
    timezone,
    timezoneFor: (id) => accounts.find((a) => a.id === id)?.timezone ?? timezone,
    accountName: (id) => {
      const a = accounts.find((x) => x.id === id);
      return a ? (a.username ? `@${a.username}` : a.label) : 'Cuenta eliminada';
    },
    setActiveAccountId,
  };

  return <ActiveAccountContext.Provider value={value}>{children}</ActiveAccountContext.Provider>;
}

export function useActiveAccount(): ActiveAccountValue {
  const ctx = useContext(ActiveAccountContext);
  if (!ctx) throw new Error('useActiveAccount debe usarse dentro de <ActiveAccountProvider>');
  return ctx;
}
