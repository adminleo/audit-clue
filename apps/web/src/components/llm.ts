import { useEffect, useState } from "react";
import { z } from "zod";
import { api } from "../api.ts";

// Response shape of /api/llm/status (server: apps/server/src/llm). Not in contracts yet, see llm/README.md.
export const LlmStatus = z.object({ enabled: z.boolean(), model: z.string().nullable() });

/** `true` once /api/llm/status says Gemini is configured; the Gemini features stay hidden otherwise. */
export function useLlmEnabled(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let live = true;
    api("/api/llm/status", LlmStatus).then(
      (s) => live && setEnabled(s.enabled),
      () => live && setEnabled(false),
    );
    return () => {
      live = false;
    };
  }, []);
  return enabled;
}
