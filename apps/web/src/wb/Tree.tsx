/**
 * A collapsible horizontal tree, left to right, d3-style tidy layout with smooth curved links: one component for the
 * whole system on the Analyst page and for one case's proof on its card. Dots: filled for a leaf or an open branch,
 * hollow for a collapsed branch (click to open). Colour by status: proven (green), missing (dashed amber ring, a
 * request away), cleared (coral: processor or cleared, not a suspect), free (gray: free data and red flags). The tree
 * scrolls sideways inside its own box when it is wider than the screen; the page never does. Motion follows the
 * user's reduced-motion setting.
 */
import { useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { MOVE } from "../motion.tsx";

export type TreeStatus = "proven" | "missing" | "cleared" | "free" | "neutral";

export type TreeNode = {
  id: string;
  label: string;
  /** Dimmer text after the label ("3 requests", "1 unit"). */
  detail?: string;
  status?: TreeStatus;
  children?: TreeNode[];
  /** Starts collapsed (its dot is hollow until opened). */
  collapsed?: boolean;
  /** A leaf's action: open the case, open the source. Gets the dot so the pen can start there. */
  onSelect?: (from: Element) => void;
  /** Full text on hover (labels are kept short). */
  title?: string;
};

const COLOUR: Record<TreeStatus, string> = {
  proven: "var(--checked)",
  missing: "var(--open)",
  cleared: "#d9694f",
  free: "var(--muted)",
  neutral: "var(--ink-2)",
};

type Placed = { node: TreeNode; x: number; y: number; depth: number; parent: Placed | null; open: boolean };

const ROW = 30;
const DOT = 5;
/** Rough width of a label character at 13px, for sizing the drawing. */
const CHAR = 6.9;

/** The root's detail goes on a second line under its label, so a long scale line does not push the tree away. */
const textWidth = (node: TreeNode, root = false) =>
  DOT * 2 +
  10 +
  (root
    ? Math.max(node.label.length, (node.detail?.length ?? 0) * 0.9)
    : node.label.length + (node.detail ? node.detail.length + 3 : 0)) *
    CHAR;

/** Tidy layout: leaves take the next row, a parent sits midway between its first and last child. Each column is as
 * wide as its widest visible label (at least `col`), so text never runs into the next column. */
function layout(root: TreeNode, collapsed: Set<string>, col: number) {
  const placed: Placed[] = [];
  let row = 0;
  const walk = (node: TreeNode, depth: number, parent: Placed | null): Placed => {
    const kids = node.children ?? [];
    const open = kids.length > 0 && !collapsed.has(node.id);
    const me: Placed = { node, depth, parent, open, x: 0, y: 0 };
    placed.push(me);
    if (open) {
      const children = kids.map((k) => walk(k, depth + 1, me));
      me.y = (children[0]!.y + children.at(-1)!.y) / 2;
    } else {
      me.y = row * ROW;
      row += 1;
    }
    return me;
  };
  walk(root, 0, null);
  const widths: number[] = [];
  for (const p of placed) widths[p.depth] = Math.max(widths[p.depth] ?? col, textWidth(p.node, p.depth === 0) + 24);
  const starts = widths.map((_, d) => widths.slice(0, d).reduce((a, w) => a + w, 0));
  for (const p of placed) p.x = starts[p.depth]!;
  const width = Math.max(...placed.map((p) => p.x + textWidth(p.node, p.depth === 0)));
  return { placed, width: Math.ceil(width) + 16, height: Math.max(row, 1) * ROW };
}

const link = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  const mx = (a.x + b.x) / 2;
  return `M ${a.x + DOT} ${a.y} C ${mx} ${a.y}, ${mx} ${b.y}, ${b.x - DOT} ${b.y}`;
};

export function Tree({
  root,
  ariaLabel,
  columnWidth = 190,
  className = "",
}: {
  root: TreeNode;
  ariaLabel: string;
  columnWidth?: number;
  className?: string;
}) {
  const initial = useMemo(() => {
    const s = new Set<string>();
    const walk = (n: TreeNode) => {
      if (n.collapsed && n.children?.length) s.add(n.id);
      n.children?.forEach(walk);
    };
    walk(root);
    return s;
    // The starting state only: later data keeps what the reader opened or closed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [collapsed, setCollapsed] = useState(initial);
  const reduced = useReducedMotion();
  const move = reduced ? { duration: 0 } : MOVE;
  const { placed, width, height } = useMemo(() => layout(root, collapsed, columnWidth), [root, collapsed, columnWidth]);
  const pad = 14;

  const toggle = (id: string) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className={`max-w-full overflow-x-auto ${className}`} role="tree" aria-label={ariaLabel}>
      <svg width={width + pad * 2} height={height + pad} className="block text-[13px]" style={{ minWidth: width }}>
        <g transform={`translate(${pad} ${pad})`}>
          <AnimatePresence initial={false}>
            {placed
              .filter((p) => p.parent)
              .map((p) => (
                <motion.path
                  key={`l-${p.node.id}`}
                  d={link(p.parent!, p)}
                  initial={{ d: link(p.parent!, p.parent!), opacity: 0 }}
                  animate={{ d: link(p.parent!, p), opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={move}
                  fill="none"
                  stroke="var(--line-2, #d4d6da)"
                  strokeWidth={1.4}
                />
              ))}
          </AnimatePresence>
          <AnimatePresence initial={false}>
            {placed.map((p) => {
              const st = p.node.status ?? "neutral";
              const colour = COLOUR[st];
              const branch = (p.node.children?.length ?? 0) > 0;
              const hollow = (branch && !p.open) || st === "missing";
              const act = branch ? () => toggle(p.node.id) : p.node.onSelect;
              const from = p.parent ?? p;
              return (
                <motion.g
                  key={`n-${p.node.id}`}
                  initial={{ x: from.x, y: from.y, opacity: 0 }}
                  animate={{ x: p.x, y: p.y, opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={move}
                  role="treeitem"
                  aria-level={p.depth + 1}
                  aria-expanded={branch ? p.open : undefined}
                  aria-label={`${p.node.label}${p.node.detail ? `, ${p.node.detail}` : ""}`}
                  tabIndex={act ? 0 : -1}
                  className={act ? "cursor-pointer outline-none focus-visible:[&>circle]:stroke-[3]" : ""}
                  onClick={(e) => act?.(e.currentTarget)}
                  onKeyDown={(e) => {
                    if (act && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      act(e.currentTarget);
                    }
                  }}
                >
                  {p.node.title && <title>{p.node.title}</title>}
                  <circle
                    r={DOT}
                    fill={hollow ? "var(--panel, #fff)" : colour}
                    stroke={colour}
                    strokeWidth={1.6}
                    strokeDasharray={st === "missing" ? "2.4 2" : undefined}
                  />
                  <text x={DOT + 7} dy="0.34em" className="fill-ink">
                    <tspan className={p.depth === 0 ? "font-semibold" : branch ? "font-medium" : ""}>
                      {p.node.label}
                    </tspan>
                    {p.node.detail &&
                      (p.depth === 0 ? (
                        <tspan x={DOT + 7} dy="1.35em" className="fill-muted text-[12px]">
                          {p.node.detail}
                        </tspan>
                      ) : (
                        <tspan className="fill-muted"> · {p.node.detail}</tspan>
                      ))}
                  </text>
                </motion.g>
              );
            })}
          </AnimatePresence>
        </g>
      </svg>
    </div>
  );
}

/** The colour key, small, under a tree. */
export function TreeLegend({ items }: { items: TreeStatus[] }) {
  const WORD: Record<TreeStatus, string> = {
    proven: "proven with a source",
    missing: "missing, a request away",
    cleared: "cleared or processor, not a suspect",
    free: "free data and red flags",
    neutral: "",
  };
  return (
    <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
      {items.map((s) => (
        <span key={s} className="inline-flex items-center gap-1.5">
          <svg width="10" height="10" aria-hidden>
            <circle
              cx="5"
              cy="5"
              r="3.6"
              fill={s === "missing" ? "none" : COLOUR[s]}
              stroke={COLOUR[s]}
              strokeWidth="1.4"
              strokeDasharray={s === "missing" ? "2 1.6" : undefined}
            />
          </svg>
          {WORD[s]}
        </span>
      ))}
    </p>
  );
}
