/**
 * Account → Team. Everyone is in a team: someone in none gets a personal one ("Ann Lee's team") from the server. It
 * shows the team's code to share, who is in it, and Leave. Alone in your team you can start a named team or join one
 * with a teammate's code; what you shared moves with you. Datasets saved by anyone in the team are shared with all.
 */
import { type FormEvent, type ReactNode, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { api } from "../api.ts";
import { ENTER, Reveal, rowExit } from "../motion.tsx";
import { useSession } from "../session.tsx";
import { sameEmail, setTeam, type Team, TeamResponse, useTeam } from "../team.ts";
import { when } from "../wb/format.ts";
import { Btn } from "../wb/ui.tsx";

const field =
  "mt-1.5 w-full rounded-lg border border-line-2 bg-panel px-3 py-2 text-[14px] text-ink outline-none transition placeholder:text-faint focus:border-ink focus:ring-4 focus:ring-ink/5";
const label = "block text-[13px] font-medium text-ink-2";
const post = (path: string, body?: unknown) =>
  api(path, TeamResponse, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
/** Letters only, upper case, at most six: what a join code can be. */
const asCode = (s: string) =>
  s
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 6);

function Note({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="mt-2 text-[13px] text-refutes">
      {error}
    </p>
  ) : null;
}

export function TeamSection({ section }: { section: (title: string, note: string, body: ReactNode) => ReactNode }) {
  const team = useTeam();
  return section(
    "Team",
    "People in one team share their datasets: one saved by anyone appears for everyone. You can be in one team at a time.",
    team === undefined ? (
      <p className="px-5 py-4 text-[14px] text-muted">Loading…</p>
    ) : team ? (
      <TeamView team={team} />
    ) : (
      <p className="px-5 py-4 text-[14px] text-muted">
        Teams are not available: this server has no ClickHouse configured.
      </p>
    ),
  );
}

/** Alone in your team: start a named team or join one by code. What your team shared moves along. */
function MoveForms() {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"create" | "join" | null>(null);
  const [error, setError] = useState<{ form: "create" | "join"; text: string } | null>(null);

  async function run(form: "create" | "join", e: FormEvent) {
    e.preventDefault();
    setBusy(form);
    setError(null);
    try {
      const r =
        form === "create" ? await post("/api/team", { name: name.trim() }) : await post("/api/team/join", { code });
      setTeam(r.team);
    } catch (err) {
      setError({ form, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid divide-y divide-line border-t border-line md:grid-cols-2 md:divide-x md:divide-y-0">
      <form className="p-5" onSubmit={(e) => void run("create", e)}>
        <label className={label}>
          Start a named team
          <input
            className={field}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Cortea audit team"
            maxLength={60}
          />
        </label>
        <p className="mt-1.5 text-[12px] text-muted">It gets a new code; your datasets move to it.</p>
        <Btn className="mt-3" type="submit" disabled={name.trim().length < 2 || busy !== null}>
          {busy === "create" ? "Creating…" : "Create team"}
        </Btn>
        {error?.form === "create" && <Note error={error.text} />}
      </form>
      <form className="p-5" onSubmit={(e) => void run("join", e)}>
        <label className={label}>
          Join with a code
          <input
            className={`${field} font-mono tracking-[0.3em] uppercase`}
            value={code}
            onChange={(e) => setCode(asCode(e.target.value))}
            placeholder="ABCDEF"
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            aria-describedby="join-hint"
          />
        </label>
        <p id="join-hint" className="mt-1.5 text-[12px] text-muted">
          Six letters, from a teammate's Account page. Your datasets move with you.
        </p>
        <Btn className="mt-3" type="submit" disabled={code.length !== 6 || busy !== null}>
          {busy === "join" ? "Joining…" : "Join team"}
        </Btn>
        {error?.form === "join" && <Note error={error.text} />}
      </form>
    </div>
  );
}

function TeamView({ team }: { team: Team }) {
  const { user } = useSession();
  const [copied, setCopied] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const owner = team.members.find((m) => m.owner);
  const last = team.members.length === 1;
  const isMe = (email: string) => sameEmail(email, user.email);
  // Members come in the order they joined: the owner's heir is the next one.
  const heir = team.members.find((m) => !m.owner);

  async function copy() {
    try {
      await navigator.clipboard.writeText(team.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setError("Copying was blocked; select the code and copy it.");
    }
  }

  async function leave() {
    setBusy(true);
    setError(null);
    try {
      setTeam((await post("/api/team/leave")).team);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-4">
        <div className="min-w-0">
          <p className="truncate text-[16px] font-semibold text-ink">{team.name}</p>
          <p className="mt-0.5 text-[13px] text-muted">
            {owner ? `Owner: ${isMe(owner.email) ? "you" : owner.name}` : "Team"} ·{" "}
            {team.members.length === 1 ? "1 member" : `${team.members.length} members`}
          </p>
        </div>
        <div className="text-right">
          <p className="text-[12px] text-muted">Code for teammates</p>
          <div className="mt-1 flex items-center gap-2">
            <span className="select-all font-mono text-[20px] font-semibold tracking-[0.3em] text-ink">
              {team.code}
            </span>
            <Btn size="sm" onClick={() => void copy()} aria-live="polite">
              {copied ? "Copied" : "Copy"}
            </Btn>
          </div>
        </div>
      </div>
      <ul className="border-t border-line">
        <AnimatePresence initial={false}>
          {team.members.map((m) => (
            <motion.li
              key={m.email}
              layout="position"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto", transition: ENTER }}
              exit={rowExit}
              className="flex items-baseline justify-between gap-3 border-b border-line px-5 py-2.5 last:border-b-0"
            >
              <span className="min-w-0 truncate text-[14px] text-ink">
                {m.name}
                {isMe(m.email) && <span className="text-muted"> (you)</span>}
                <span className="ml-2 text-[13px] text-muted">{m.email}</span>
              </span>
              <span className="shrink-0 text-[12px] text-muted">
                {m.owner ? "owner" : `joined ${when(m.joined_at)}`}
              </span>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      {last ? (
        <MoveForms />
      ) : (
        <div className="border-t border-line px-5 py-3">
          {!leaving ? (
            <Btn size="sm" kind="ghost" onClick={() => setLeaving(true)}>
              Leave team
            </Btn>
          ) : null}
          <Reveal show={leaving}>
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-[13px] text-ink-2">
                {owner && isMe(owner.email)
                  ? `Leave the team? ${heir?.name ?? "The next member"} becomes its owner; its datasets stay with the team. You get a team of your own.`
                  : "Leave the team? Its datasets stay with the team. You get a team of your own."}
              </p>
              <Btn size="sm" kind="danger" onClick={() => void leave()} disabled={busy}>
                {busy ? "Leaving…" : "Leave"}
              </Btn>
              <Btn size="sm" kind="ghost" onClick={() => setLeaving(false)} disabled={busy}>
                Stay
              </Btn>
            </div>
          </Reveal>
        </div>
      )}
      {error && (
        <div className="px-5 pb-3">
          <Note error={error} />
        </div>
      )}
    </div>
  );
}
