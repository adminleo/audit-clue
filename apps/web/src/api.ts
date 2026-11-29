/** Typed access to the backend HTTP API; every response is validated against the contracts. */
import { useCallback, useEffect, useState } from "react";
import type { z } from "zod";
import { useOpenDataset } from "./dataset.ts";

export async function api<T extends z.ZodType>(path: string, schema: T, init?: RequestInit): Promise<z.infer<T>> {
  const res = await fetch(path, init);
  const body = await res.json();
  if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
  return schema.parse(body);
}

export type Loaded<T> = { data?: T; error?: string; reload: () => void };

/**
 * Fetches on mount, on `reload()` and when another dataset is opened; keeps the previous data while a reload is in
 * flight. A null `path` fetches nothing.
 */
export function useApi<T extends z.ZodType>(path: string | null, schema: T): Loaded<z.infer<T>> {
  const [state, setState] = useState<{ data?: z.infer<T>; error?: string }>({});
  const [tick, setTick] = useState(0);
  const dataset = useOpenDataset();
  useEffect(() => {
    if (path === null) return;
    let live = true;
    api(path, schema).then(
      (data) => live && setState({ data }),
      (err: Error) => live && setState({ error: err.message }),
    );
    return () => {
      live = false;
    };
  }, [path, schema, tick, dataset]);
  return { ...state, reload: useCallback(() => setTick((t) => t + 1), []) };
}
