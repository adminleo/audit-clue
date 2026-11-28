import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Figure } from "@audit-clue/contracts";
import { api, useApi } from "../api.ts";
import { Async } from "../Layout.tsx";
import { FigureImage, figurePng, figureSvg, usePollWhile } from "./FigureParts.tsx";

export function FigureDetail() {
  const { figureId } = useParams();
  const state = useApi(`/api/admin/figures/${figureId}`, Figure);
  usePollWhile(state, (f) => f.status === "pending");
  return (
    <section>
      <p>
        <Link to="/admin/figures">← Figures</Link>
      </p>
      <Async state={state}>{(f) => <Detail figure={f} />}</Async>
    </section>
  );
}

function Detail({ figure: f }: { figure: Figure }) {
  const navigate = useNavigate();
  const [photoShown, setPhotoShown] = useState(0);
  const [error, setError] = useState<string | null>(null);

  async function redraw() {
    setError(null);
    try {
      const next = await api("/api/admin/figures", Figure, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          request: f.request,
          labels: f.labels,
          language: f.language,
          photo: f.photo,
          fresh: true,
        }),
      });
      void navigate(`/admin/figures/${next.figure_id}`);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="figure-detail">
      <div className="figure-stage">
        {f.has_photo && f.status === "done" ? (
          <div className="blend">
            <img src={figurePng(f.figure_id)} alt="" style={{ opacity: photoShown }} />
            <img src={figureSvg(f.figure_id)} alt={f.request} style={{ opacity: 1 - photoShown * 0.85 }} />
          </div>
        ) : (
          <FigureImage figure={f} />
        )}
        {f.has_photo && f.status === "done" && (
          <label className="blend-control">
            Drawing
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={photoShown}
              onChange={(e) => setPhotoShown(Number(e.target.value))}
            />
            Photo
          </label>
        )}
      </div>
      <aside>
        <h1>{f.preset_id ? "Ledger figure" : "Figure"}</h1>
        <p>{f.request}</p>
        <dl className="meta-list">
          <dt>Status</dt>
          <dd>{f.status}</dd>
          <dt>Options</dt>
          <dd>
            labels {f.labels ? "on" : "off"} · {f.language} · photo {f.photo ? "asked" : "off"}
          </dd>
          <dt>Drawn</dt>
          <dd>
            {new Date(f.created_at).toLocaleString("en-GB")}
            {f.latency_ms !== null && ` in ${(f.latency_ms / 1000).toFixed(1)} s`}
          </dd>
          {f.svg_bytes !== null && (
            <>
              <dt>Size</dt>
              <dd>{(f.svg_bytes / 1024).toFixed(0)} KB SVG</dd>
            </>
          )}
        </dl>
        <div className="actions">
          {f.status === "done" && (
            <a className="button" href={figureSvg(f.figure_id)} download={`figure-${f.figure_id}.svg`}>
              Download SVG
            </a>
          )}
          {f.has_photo && (
            <a className="button" href={figurePng(f.figure_id)} download={`figure-${f.figure_id}.png`}>
              Download photo
            </a>
          )}
          <button type="button" disabled={f.status === "pending"} onClick={() => void redraw()}>
            Redraw
          </button>
          {!f.preset_id && (
            <Link className="button" to={`/admin/figures?request=${encodeURIComponent(f.request)}`}>
              Edit the words
            </Link>
          )}
        </div>
        {error && <p className="error">{error}</p>}
      </aside>
    </div>
  );
}
