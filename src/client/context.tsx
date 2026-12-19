import { createContext, useContext } from "react";
import type { Status } from "./types";

export interface AppState {
  status: Status | null;
  refresh: () => Promise<void>;
  error: string | null;
  setError: (error: string | null) => void;
  /** Asks before spending: resolves true when the person accepts the cost. */
  confirmSpend: (what: string, estimate: number, detail?: string) => Promise<boolean>;
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const v = useContext(AppContext);
  if (!v) throw new Error("useApp outside AppContext");
  return v;
}
