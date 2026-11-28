import { createContext, type ReactNode, useContext, useEffect } from "react";
import { useApi } from "../api.ts";
import { type Preview, PreviewHealth, renewUpdatedPreview } from "../preview-session.ts";

const PreviewContext = createContext<Preview | undefined>(undefined);

export function PreviewProvider({ children }: { children: ReactNode }) {
  const preview = useApi("/api/health", PreviewHealth).data?.preview;
  useEffect(() => {
    if (!preview?.sha) return;
    const controller = new AbortController();
    let checking = false;
    async function check() {
      if (!preview || document.visibilityState !== "visible" || checking) return;
      checking = true;
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
        if (await renewUpdatedPreview(window.location.origin, preview, signal)) window.location.reload();
      } catch {
        // A build may stop or the machine may go offline between the health and session requests.
      } finally {
        checking = false;
      }
    }
    const timer = window.setInterval(check, 20_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [preview]);
  return <PreviewContext.Provider value={preview}>{children}</PreviewContext.Provider>;
}

export function PreviewRevision({ offerCase = false }: { offerCase?: boolean }) {
  const preview = useContext(PreviewContext);
  if (!preview) return null;
  const { label, sha } = preview;
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 text-[12px] text-muted">
      <span className="whitespace-nowrap">
        {label}
        {sha && (
          <>
            {" · "}
            <code title={sha}>{sha.slice(0, 7)}</code>
          </>
        )}
      </span>
      {offerCase && (
        <a href="/preview" className="font-medium text-accent underline underline-offset-2">
          Open sample case
        </a>
      )}
    </div>
  );
}
