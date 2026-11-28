/** Shared pieces for figures drawn by F13 Espresso. SVGs are shown through <img>, so they stay inert. */
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { EspressoStatus, type Figure } from "@audit-clue/contracts";
import { type Loaded, useApi } from "../api.ts";

const POLL_MS = 1500;

/** Reloads `state` every 1.5 s while `pending(data)` holds. */
export function usePollWhile<T>(state: Loaded<T>, pending: (data: T) => boolean) {
  const busy = state.data !== undefined && pending(state.data);
  const { reload } = state;
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(reload, POLL_MS);
    return () => clearInterval(timer);
  }, [busy, reload]);
}

export const figureSvg = (id: string) => `/api/admin/figures/${id}/svg`;
export const figurePng = (id: string) => `/api/admin/figures/${id}/png`;

/** The drawing, or its pending/error state. */
export function FigureImage({ figure, link = false }: { figure: Figure; link?: boolean }) {
  if (figure.status === "pending") {
    return (
      <div className="figure-state" role="status">
        <span className="drawing-bar" />
        Drawing… charts take seconds, drawings up to a few minutes.
      </div>
    );
  }
  if (figure.status === "error") {
    return (
      <div className="figure-state error" role="alert">
        {figure.error?.message ?? "The picture could not be made."}
        {figure.error?.code && <span className="muted"> ({figure.error.code})</span>}
      </div>
    );
  }
  const img = <img className="figure-img" src={figureSvg(figure.figure_id)} alt={figure.request} loading="lazy" />;
  return link ? <Link to={`/admin/figures/${figure.figure_id}`}>{img}</Link> : img;
}

/** "Drawn by F13 Espresso" plus whether the key works and until when. */
export function EspressoBadge() {
  const { data: s } = useApi("/api/admin/espresso", EspressoStatus);
  const [now] = useState(() => Date.now());
  if (!s) return null;
  if (!s.reachable) return <p className="error">Espresso unavailable: {s.error}</p>;
  if (!s.key_expires) return <p className="muted">Drawn by F13 Espresso.</p>;
  const expires = new Date(s.key_expires);
  const hours = Math.round((expires.getTime() - now) / 3_600_000);
  const when = expires.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
  return (
    <p className={hours < 6 ? "error" : "muted"}>
      Drawn by F13 Espresso · key works until {when} ({hours > 0 ? `${hours} h left` : "expired"})
    </p>
  );
}
