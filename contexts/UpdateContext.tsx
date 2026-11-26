import { useVersionCheck } from '@/hooks/useVersionCheck';
import { createContext, useContext, type ReactNode } from 'react';

const UpdateContext = createContext<ReturnType<typeof useVersionCheck> | null>(null);

export function UpdateProvider({ children }: { children: ReactNode }) {
  const updates = useVersionCheck();
  return <UpdateContext.Provider value={updates}>{children}</UpdateContext.Provider>;
}

export function useAppUpdate() {
  const updates = useContext(UpdateContext);
  if (!updates) throw new Error('useAppUpdate requires UpdateProvider');
  return updates;
}
