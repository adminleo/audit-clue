/** The only global UI: dataset, requests used, the "Next" action, ⌘K and the avatar menu. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { ConfigResponse, Lead, PeopleResponse, PlannerNext } from "@audit-clue/contracts";
import { api, useApi } from "../api.ts";
import { Mark } from "../components/Brand.tsx";
import { useSession } from "../session.tsx";

const Next = PlannerNext.nullable();
const TX = /^GJ-\d{4}-\d+$/i;

/** Opens a workspace panel: in place on the workspace, otherwise on the workspace. */
function usePanelLink() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const onWorkspace = pathname === "/app" || pathname.startsWith("/app/person/") || pathname.startsWith("/app/guide");
  return (query: string) => void navigate(onWorkspace ? `${pathname}?${query}` : `/app?${query}`);
}

function Palette({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const panel = usePanelLink();
  const people = useApi("/api/people", PeopleResponse);
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const items = useMemo(() => {
    const s = q.trim().toLowerCase();
    const go = (to: string) => () => void navigate(to);
    const cmds = [
      { label: "Log · every request and why", run: () => panel("log=1") },
      { label: "Graph explorer · shared accounts and clusters", run: go("/app/graph") },
      { label: "Data · ledger overview, records, figures", run: go("/admin") },
    ];
    const tx = TX.test(q.trim())
      ? [{ label: `Open entry ${q.trim().toUpperCase()}`, run: () => panel(`entry=${q.trim().toUpperCase()}`) }]
      : [];
    const ppl = (people.data ?? [])
      .filter(
        (p) => !s || p.name.toLowerCase().includes(s) || p.person_id.includes(s) || p.title.toLowerCase().includes(s),
      )
      .slice(0, 8)
      .map((p) => ({ label: `${p.name} · ${p.title} · ${p.person_id}`, run: go(`/app/person/${p.person_id}`) }));
    return [...tx, ...ppl, ...cmds.filter((c) => !s || c.label.toLowerCase().includes(s))];
  }, [q, people.data, navigate, panel]);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink/20 pt-[12vh]" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[560px] overflow-hidden rounded-xl bg-panel shadow-2xl"
      >
        <input
          autoFocus
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setI(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            if (e.key === "ArrowDown") setI((x) => Math.min(items.length - 1, x + 1));
            if (e.key === "ArrowUp") setI((x) => Math.max(0, x - 1));
            if (e.key === "Enter" && items[i]) {
              items[i].run();
              onClose();
            }
          }}
          placeholder="Person, p-…, GJ-… or a command"
          aria-label="Search"
          className="w-full border-b border-line px-5 py-4 text-[16px] outline-none"
        />
        <ul className="m-0 max-h-[50vh] list-none overflow-y-auto p-1.5">
          {items.map((it, k) => (
            <li key={it.label}>
              <button
                type="button"
                onMouseEnter={() => setI(k)}
                onClick={() => {
                  it.run();
                  onClose();
                }}
                className={`w-full rounded-md px-3.5 py-2.5 text-left text-[14px] ${k === i ? "bg-bg text-ink" : "text-ink-2"}`}
              >
                {it.label}
              </button>
            </li>
          ))}
          {items.length === 0 && (
            <li className="px-3.5 py-3 text-[14px] text-muted">
              {people.data ? "Nothing matches." : "Loading people…"}
            </li>
          )}
        </ul>
      </div>
    </div>
  );
}

export function TopBar() {
  const { user, logout } = useSession();
  const navigate = useNavigate();
  const panel = usePanelLink();
  const config = useApi("/api/config", ConfigResponse);
  const [palette, setPalette] = useState(false);
  const [menu, setMenu] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const c = config.data;
  const final = c?.dataset === "final";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [menu]);

  async function next() {
    setNote(null);
    try {
      const n = await api("/api/planner/next", Next);
      if (!n?.lead_id) return setNote("Nothing left worth a request.");
      const lead = await api(`/api/leads/${encodeURIComponent(n.lead_id)}`, Lead);
      void navigate(`/app/person/${lead.person_id}`);
    } catch (err) {
      setNote((err as Error).message);
    }
  }

  const initials = user.name
    .split(" ")
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("");
  const ghost =
    "inline-flex min-h-9 items-center gap-2 rounded-md border border-white/30 px-3 text-[13px] text-white transition hover:bg-white/10";

  return (
    <header
      className={`sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 text-white ${final ? "bg-final" : "bg-ink"}`}
    >
      <div className="flex items-center gap-3">
        <Link to="/app" className="flex items-center gap-2 text-white no-underline">
          <Mark className="h-5 w-5" />
          <span className="text-[15px] font-semibold tracking-[-0.02em]">Audit Clue</span>
        </Link>
        {c && (
          <span className="rounded bg-white/15 px-2 py-0.5 text-[11px] font-bold tracking-[0.08em]">
            {final ? "FINAL" : "PRACTICE"}
            {c.dry_run && " · nothing is sent"}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        {note && <span className="text-[13px] text-white/80">{note}</span>}
        {c && (
          <button
            type="button"
            onClick={() => panel("log=1")}
            className={ghost}
            title="Each request fetches the paperwork for one ledger entry. It counts against our score: fewer is better. Click for the log."
          >
            <span className="num">{c.budget.used}</span> of <span className="num">{c.budget.limit}</span> requests
            <span className="inline-block h-1 w-16 overflow-hidden rounded-full bg-white/25">
              <span
                className="block h-full bg-white"
                style={{ width: `${c.budget.limit ? Math.min(100, (c.budget.used / c.budget.limit) * 100) : 0}%` }}
              />
            </span>
          </button>
        )}
        <button
          type="button"
          onClick={() => void next()}
          className={`inline-flex min-h-9 items-center rounded-md bg-white px-3.5 text-[13px] font-semibold ${final ? "text-final" : "text-ink"}`}
        >
          Next best request →
        </button>
        <button type="button" onClick={() => setPalette(true)} className={ghost} aria-label="Search, ⌘K">
          <span className="num text-[12px]">⌘K</span>
        </button>
        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setMenu((m) => !m)}
            aria-label={`${user.name}, menu`}
            className="grid h-9 w-9 place-items-center rounded-full bg-white text-[12px] font-semibold text-ink"
          >
            {initials}
          </button>
          {menu && (
            <div className="absolute right-0 mt-2 w-52 overflow-hidden rounded-lg border border-line bg-panel py-1 text-[14px] text-ink shadow-xl">
              <p className="m-0 border-b border-line px-3.5 py-2 text-[12px] text-muted">
                {user.name} · {user.role}
              </p>
              <Link
                to="/admin"
                onClick={() => setMenu(false)}
                className="block px-3.5 py-2 text-ink no-underline hover:bg-bg"
              >
                Data
              </Link>
              {user.role === "admin" && (
                <Link
                  to="/app/users"
                  onClick={() => setMenu(false)}
                  className="block px-3.5 py-2 text-ink no-underline hover:bg-bg"
                >
                  Users
                </Link>
              )}
              <button
                type="button"
                onClick={() => void logout()}
                className="block w-full px-3.5 py-2 text-left hover:bg-bg"
              >
                Log out
              </button>
            </div>
          )}
        </div>
      </div>
      {palette && <Palette onClose={() => setPalette(false)} />}
    </header>
  );
}
