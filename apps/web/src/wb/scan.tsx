/** "Scan again": runs every detector over the free data (0 units) and refreshes red flags and cases. */
import { useState } from "react";
import { z } from "zod";
import { api } from "../api.ts";
import { useWbCtx } from "./data.tsx";
import { Btn } from "./ui.tsx";

const ScanResult = z.object({ leads: z.int(), people: z.int(), red_flags: z.int() });

export function ScanButton({
  kind = "secondary",
  label = "Scan again",
}: {
  kind?: "primary" | "secondary";
  label?: string;
}) {
  const { refresh, showToast } = useWbCtx();
  const [busy, setBusy] = useState(false);
  async function scan() {
    setBusy(true);
    try {
      const r = await api("/api/wb/scan", ScanResult, { method: "POST" });
      refresh();
      showToast({
        text: `Scanned the whole ledger: ${r.red_flags} red flags found something, ${r.leads} detector findings for ${r.people} people. No requests used.`,
        decision_id: null,
      });
    } catch (err) {
      showToast({ text: `Scan failed: ${(err as Error).message}`, decision_id: null, error: true });
    }
    setBusy(false);
  }
  return (
    <Btn
      size="sm"
      kind={kind}
      disabled={busy}
      onClick={() => void scan()}
      title="Runs every red flag and detector over the whole ledger again. Free: no requests are used."
    >
      {busy ? "Scanning…" : label}
    </Btn>
  );
}
