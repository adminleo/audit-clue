/**
 * Workbench data: every screen reads /api/wb/* through `useWb`, and every auditor action goes through `useDecide`,
 * which logs the decision with its reason, refreshes all screens, and offers an Undo for a few seconds.
 */
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { AnimatePresence, motion } from "motion/react";
import type { z } from "zod";
import { WbDecision, type WbDecisionBody } from "@audit-clue/contracts";
import { api } from "../api.ts";
import { ENTER, EXIT } from "../motion.tsx";

type Toast = { id: number; text: string; decision_id: string | null; error?: boolean };

type Ctx = {
  version: number;
  refresh: () => void;
  toast: Toast | null;
  showToast: (t: Omit<Toast, "id">) => void;
  clearToast: () => void;
};

const DataCtx = createContext<Ctx | null>(null);
const TOAST_MS = 7000;

export function WbDataProvider({ children }: { children: ReactNode }) {
  const [version, setVersion] = useState(0);
  const [toast, setToast] = useState<Toast | null>(null);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const showToast = useCallback((t: Omit<Toast, "id">) => setToast({ ...t, id: Date.now() }), []);
  const clearToast = useCallback(() => setToast(null), []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast((t) => (t?.id === toast.id ? null : t)), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);
  const value = useMemo(
    () => ({ version, refresh, toast, showToast, clearToast }),
    [version, refresh, toast, showToast, clearToast],
  );
  return <DataCtx.Provider value={value}>{children}</DataCtx.Provider>;
}

export function useWbCtx() {
  const c = useContext(DataCtx);
  if (!c) throw new Error("useWbCtx outside WbDataProvider");
  return c;
}

// ---- loading indicator: how many workbench reads are in flight ---------------------------------------
let inFlight = 0;
const listeners = new Set<() => void>();
const bump = (d: number) => {
  inFlight += d;
  for (const l of listeners) l();
};
/** True while any workbench read is on its way (drives the loading bar under the header). */
export function useLoading(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => inFlight > 0,
  );
}

export type Loaded<T> = { data?: T; error?: string; loading: boolean; reload: () => void };

/** GET a workbench resource; refetches whenever any decision is made. Keeps old data while reloading. */
export function useWb<T extends z.ZodType>(path: string | null, schema: T): Loaded<z.infer<T>> {
  const { version } = useWbCtx();
  const [state, setState] = useState<{ data?: z.infer<T>; error?: string; key?: string }>({});
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    bump(1);
    api(path, schema)
      .then(
        (data) => live && setState({ data, key: path }),
        (err: Error) => live && setState({ error: err.message, key: path }),
      )
      .finally(() => bump(-1));
    return () => {
      live = false;
    };
  }, [path, schema, version, tick]);
  return {
    data: state.data,
    error: state.error,
    loading: !!path && state.key !== path,
    reload: useCallback(() => setTick((t) => t + 1), []),
  };
}

const post = (path: string, body: unknown) =>
  api(path, WbDecision, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

/** Records an auditor decision; the toast that follows can undo it. */
export function useDecide() {
  const { refresh, showToast } = useWbCtx();
  return useCallback(
    async (
      body: Omit<WbDecisionBody, "reason" | "value"> & { reason?: string | null; value?: string | null },
      text: string,
    ) => {
      try {
        const d = await post("/api/wb/decisions", { reason: null, value: null, ...body });
        refresh();
        showToast({ text, decision_id: d.decision_id });
        return d;
      } catch (err) {
        showToast({ text: (err as Error).message, decision_id: null, error: true });
        return null;
      }
    },
    [refresh, showToast],
  );
}

export function useUndo() {
  const { refresh, showToast } = useWbCtx();
  return useCallback(
    async (decisionId: string, reason: string | null = null) => {
      try {
        await post(`/api/wb/decisions/${decisionId}/undo`, { reason });
        refresh();
        showToast({ text: "Undone. The log keeps both lines.", decision_id: null });
      } catch (err) {
        showToast({ text: (err as Error).message, decision_id: null, error: true });
      }
    },
    [refresh, showToast],
  );
}

/** The bottom-left toast: what just happened, with Undo. */
export function Toaster() {
  const { toast, clearToast } = useWbCtx();
  const undo = useUndo();
  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          key={toast.id}
          role="status"
          className={`fixed bottom-6 left-6 z-50 flex max-w-md items-center gap-4 rounded-lg bg-ink px-4 py-3 text-[14px] text-white shadow-[0_8px_24px_-8px_rgba(0,0,0,0.25)] ${toast.error ? "ring-2 ring-open" : ""}`}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0, transition: ENTER }}
          exit={{ opacity: 0, y: 12, transition: EXIT }}
        >
          <span>{toast.text}</span>
          {toast.decision_id && (
            <button
              className="font-semibold underline underline-offset-2"
              onClick={() => {
                const id = toast.decision_id!;
                clearToast();
                void undo(id);
              }}
            >
              Undo
            </button>
          )}
          <button aria-label="Dismiss" className="ml-auto text-white/60 hover:text-white" onClick={clearToast}>
            ×
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
