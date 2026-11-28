import cytoscape, { type Core } from "cytoscape";
import { useEffect, useRef } from "react";
import type { GraphEdge, GraphNode } from "@audit-clue/contracts";

const FONT = "Inter, system-ui, sans-serif";
const INK = "#0e0f11";
const MUTED = "#6b7079";
const LINE = "#d0d0cb";
const ACCENT = "#2547d0";
const SUPPORTS = "#15803d";

/** Ego graph of one person: them in the centre, colleagues on the inner ring, suppliers and customers outside. */
export function EvidenceGraph({
  nodes,
  edges,
  onSelect,
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  onSelect: (e: GraphEdge | null) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const cy = useRef<Core | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const inst = cytoscape({
      container: ref.current,
      elements: [
        ...nodes.map((n) => ({ data: { ...n, label: n.label.length > 28 ? n.label.slice(0, 27) + "…" : n.label } })),
        ...edges.map((e, i) => ({
          data: {
            id: `e${i}`,
            source: e.source,
            target: e.target,
            label: e.relation,
            idx: i,
            stance: e.stance ?? "",
            weight: Math.min(4, 1 + Math.log10(1 + (e.count ?? 1))),
          },
        })),
      ],
      style: [
        {
          selector: "node",
          style: {
            label: "data(label)",
            "font-family": FONT,
            "font-size": 11,
            color: INK,
            "text-valign": "bottom",
            "text-margin-y": 7,
            "text-wrap": "wrap",
            "text-max-width": "130px",
            "background-color": "#fff",
            "border-width": 1.5,
            "border-color": INK,
            width: 20,
            height: 20,
          },
        },
        {
          selector: 'node[type = "supplier"]',
          style: { shape: "round-rectangle", "border-color": MUTED, color: MUTED },
        },
        { selector: 'node[type = "customer"]', style: { shape: "diamond", "border-color": MUTED, color: MUTED } },
        {
          selector: 'node[type = "bank_account"], node[type = "address"], node[type = "document"]',
          style: { shape: "round-tag", "border-color": MUTED, "border-style": "dashed" },
        },
        {
          selector: "node[?focus]",
          style: {
            "background-color": ACCENT,
            "border-color": ACCENT,
            width: 36,
            height: 36,
            "font-weight": 600,
            "font-size": 13,
            color: INK,
          },
        },
        {
          selector: "edge",
          style: {
            label: "",
            "font-family": FONT,
            "font-size": 10,
            color: ACCENT,
            "text-background-color": "#fff",
            "text-background-opacity": 1,
            "text-background-padding": "3px",
            width: "data(weight)",
            "line-color": LINE,
            "target-arrow-color": LINE,
            "target-arrow-shape": "triangle",
            "arrow-scale": 0.7,
            "curve-style": "bezier",
          },
        },
        {
          selector: 'edge[stance = "refutes"]',
          style: { "line-color": SUPPORTS, "target-arrow-color": SUPPORTS, "line-style": "dashed" },
        },
        {
          selector: "edge:selected",
          style: { label: "data(label)", "line-color": ACCENT, "target-arrow-color": ACCENT, width: 2.5 },
        },
        { selector: "node:selected", style: { "border-width": 3 } },
        { selector: "node:active, edge:active", style: { "overlay-opacity": 0 } },
      ],
      layout: {
        name: "concentric",
        concentric: (n: cytoscape.NodeSingular) => (n.data("focus") ? 3 : n.data("type") === "person" ? 2 : 1),
        levelWidth: () => 1,
        minNodeSpacing: 26,
        spacingFactor: 0.85,
        avoidOverlap: true,
        padding: 40,
        animate: false,
      } as cytoscape.LayoutOptions,
      wheelSensitivity: 0.2,
      minZoom: 0.4,
      maxZoom: 2.5,
    });
    inst.on("tap", "edge", (ev) => onSelect(edges[ev.target.data("idx") as number] ?? null));
    inst.on("tap", (ev) => {
      if (ev.target === inst) onSelect(null);
    });
    cy.current = inst;
    return () => inst.destroy();
  }, [nodes, edges, onSelect]);

  return <div ref={ref} className="h-full w-full" />;
}
