import { type FormEvent, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { z } from "zod";
import { ESPRESSO_LANGUAGES, Figure, FigurePreset } from "@audit-clue/contracts";
import { api, useApi } from "../api.ts";
import { Async } from "../Layout.tsx";
import { EspressoBadge, FigureImage, usePollWhile } from "./FigureParts.tsx";

const Presets = z.array(FigurePreset);
const Figures = z.array(Figure);
const languageName = new Intl.DisplayNames(["en"], { type: "language" });

const EXAMPLES = [
  "flowchart of a three-way match: purchase order, goods receipt and supplier invoice must agree before payment",
  "decision tree for approving a change to a supplier's bank details",
  "2×2 matrix of fraud risks by likelihood and impact: duplicate payments (high, high), ghost employees (low, high), padded expense claims (high, low), petty cash theft (low, low)",
  "map of Germany with Berlin, Hamburg and Munich marked",
  "a steel office safe",
];

async function post(path: string, body: unknown) {
  return api(path, Figure, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function FiguresPage() {
  return (
    <>
      <section>
        <h1>Figures</h1>
        <EspressoBadge />
      </section>
      <PresetsSection />
      <Studio />
      <Gallery />
    </>
  );
}

function PresetsSection() {
  const presets = useApi("/api/admin/figures/presets", Presets);
  const [error, setError] = useState<string | null>(null);
  usePollWhile(presets, (list) => list.some((p) => p.figure?.status === "pending"));

  async function drawPreset(id: string, fresh: boolean) {
    setError(null);
    try {
      await post(`/api/admin/figures/presets/${id}`, { fresh });
    } catch (err) {
      setError((err as Error).message);
    }
    presets.reload();
  }

  return (
    <section>
      <div className="section-head">
        <h2>From the ledger</h2>
        <Async state={presets}>
          {(list) => {
            const missing = list.filter((p) => p.request && !p.figure);
            return (
              <button
                type="button"
                disabled={!missing.length}
                onClick={() => missing.forEach((p) => void drawPreset(p.preset_id, false))}
              >
                {missing.length ? `Draw ${missing.length} missing` : "All drawn"}
              </button>
            );
          }}
        </Async>
      </div>
      <p className="muted">
        Each request is written from this dataset's own figures, so the chart shows the ledger, not a guess. The words
        sent are under each figure.
      </p>
      {error && <p className="error">{error}</p>}
      <Async state={presets}>
        {(list) => (
          <div className="figure-grid">
            {list.map((p) => (
              <article key={p.preset_id} className="figure-tile">
                <header>
                  <h3>{p.title}</h3>
                  <p className="muted">{p.description}</p>
                </header>
                {p.figure ? (
                  <FigureImage figure={p.figure} link />
                ) : (
                  <div className="figure-state muted">{p.unavailable ?? "Not drawn yet."}</div>
                )}
                <footer>
                  {p.request && (
                    <button
                      type="button"
                      disabled={p.figure?.status === "pending"}
                      onClick={() => void drawPreset(p.preset_id, Boolean(p.figure))}
                    >
                      {p.figure ? "Redraw" : "Draw"}
                    </button>
                  )}
                  {p.request && (
                    <details>
                      <summary>Request</summary>
                      <p>{p.request}</p>
                    </details>
                  )}
                </footer>
              </article>
            ))}
          </div>
        )}
      </Async>
    </section>
  );
}

function Studio() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [request, setRequest] = useState(params.get("request") ?? "");
  const [labels, setLabels] = useState(true);
  const [language, setLanguage] = useState("en");
  const [photo, setPhoto] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSending(true);
    try {
      const figure = await post("/api/admin/figures", { request, labels, language, photo });
      void navigate(`/admin/figures/${figure.figure_id}`);
    } catch (err) {
      setError((err as Error).message);
      setSending(false);
    }
  }

  return (
    <section>
      <h2>Draw anything</h2>
      <p className="muted">
        Name the kind of picture: “bar chart of…”, “flowchart of…”, “map of…”, a textbook diagram, or one real thing to
        draw. Put the figures in the words.
      </p>
      <form className="studio" onSubmit={submit}>
        <textarea
          rows={3}
          maxLength={8000}
          aria-label="What to draw"
          placeholder="bar chart of votes: Yes 412, No 288, Abstain 37"
          value={request}
          onChange={(e) => setRequest(e.target.value)}
        />
        <div className="examples">
          {EXAMPLES.map((ex) => (
            <button key={ex} type="button" onClick={() => setRequest(ex)}>
              {ex.length > 60 ? `${ex.slice(0, 57)}…` : ex}
            </button>
          ))}
        </div>
        <div className="row">
          <label>
            <input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} /> Name the parts
          </label>
          <label>
            Labels in{" "}
            <select value={language} onChange={(e) => setLanguage(e.target.value)}>
              {ESPRESSO_LANGUAGES.map((code) => (
                <option key={code} value={code}>
                  {languageName.of(code) ?? code}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input type="checkbox" checked={photo} onChange={(e) => setPhoto(e.target.checked)} /> Add a photo
          </label>
          <button type="submit" className="primary" disabled={sending || request.trim().length < 3}>
            {sending ? "Sending…" : "Draw"}
          </button>
        </div>
        <p className="muted small">
          Labels, language and photo shape drawings and diagrams; charts and maps label themselves.
        </p>
        {error && <p className="error">{error}</p>}
      </form>
    </section>
  );
}

function Gallery() {
  const figures = useApi("/api/admin/figures", Figures);
  usePollWhile(figures, (list) => list.some((f) => f.status === "pending"));
  return (
    <section>
      <h2>All figures</h2>
      <Async state={figures}>
        {(list) =>
          list.length ? (
            <div className="gallery">
              {list.map((f) => (
                <figure key={f.figure_id}>
                  <FigureImage figure={f} link />
                  <figcaption title={f.request}>{f.request}</figcaption>
                </figure>
              ))}
            </div>
          ) : (
            <p className="muted">Nothing drawn yet.</p>
          )
        }
      </Async>
    </section>
  );
}
