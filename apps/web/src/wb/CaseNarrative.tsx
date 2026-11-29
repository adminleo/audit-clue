/**
 * The case in brief, at the top of a case: what happened, why it is not an honest mistake, what proves it, why the
 * people around them are not to blame. The server decides the facts and their sources; Gemini, when on, only words
 * them. The facts show at once and the worded brief fades in when it arrives; every sentence keeps its source chips.
 */
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { WbNarrative } from "@audit-clue/contracts";
import { api } from "../api.ts";
import { useWb } from "./data.tsx";
import { SourceChip } from "./ui.tsx";

/** Worded briefs already asked for in this page session, per case and facts hash. */
const asked = new Map<string, Promise<WbNarrative>>();

export function CaseNarrative({ caseId }: { caseId: string }) {
  const path = `/api/wb/cases/${encodeURIComponent(caseId)}/narrative`;
  const plain = useWb(path, WbNarrative);
  // Keyed by case: moving to the next case never shows the last one's brief.
  const [got, setGot] = useState<{ caseId: string; n: WbNarrative } | null>(null);
  const worded = got?.caseId === caseId ? got.n : null;
  const [secs, setSecs] = useState(0);
  const p = plain.data;
  const wording = !!p && !p.worded_by && p.gemini.enabled && !p.gemini.note && !worded;

  useEffect(() => {
    if (!wording || !p) return;
    let live = true;
    const key = `${caseId}:${p.hash}`;
    let ask = asked.get(key);
    if (!ask) {
      ask = api(path, WbNarrative, { method: "POST" });
      asked.set(key, ask);
      ask.catch(() => asked.delete(key));
    }
    const t = setInterval(() => live && setSecs((s) => s + 1), 1000);
    ask
      .then((n) => live && setGot({ caseId, n }))
      .catch(() => live && setGot({ caseId, n: { ...p, gemini: { ...p.gemini, note: "Gemini could not word it." } } }))
      .finally(() => clearInterval(t));
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [wording, p, caseId, path]);

  const shown = worded ?? p;
  if (!shown || !shown.sections.length) return null;
  return (
    <section aria-label="The case in brief" className="mb-10 rounded-xl border border-line bg-panel p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">The case in brief</h2>
        <p className="text-[11px] text-faint" aria-live="polite">
          {wording ? (
            <>
              Wording with Gemini… <span className="num">{secs}</span> s
            </>
          ) : shown.worded_by ? (
            "Worded by Gemini from the audit's facts · every sentence carries its source"
          ) : (
            (shown.gemini.note ?? "The audit's facts, as found")
          )}
        </p>
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={shown.worded_by ?? "plain"}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
          className="mt-3 space-y-4"
        >
          {shown.sections.map((s) => (
            <div key={s.id}>
              <h3 className="text-[14px] font-semibold">{s.title}</h3>
              <ul className="mt-1 space-y-1.5 text-[14px] leading-relaxed text-ink-2">
                {s.sentences.map((x, i) => (
                  <li key={i}>
                    {x.text}{" "}
                    <span className="inline-flex flex-wrap gap-1 align-middle">
                      {x.sources.slice(0, 3).map((src) => (
                        <SourceChip key={src.source_id} source={src} />
                      ))}
                      {x.sources.length > 3 && <span className="text-[12px] text-muted">+{x.sources.length - 3}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </motion.div>
      </AnimatePresence>
    </section>
  );
}
