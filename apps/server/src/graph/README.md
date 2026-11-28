# graph — the evidence graph (WS-G)

One persistent graph per dataset in chDB (`graph_nodes`, `graph_edges`) that every source writes into once and everyone queries.

```bash
bun run --filter @audit-clue/server graph   # rebuild the free-data edges (stop the server first)
bun test apps/server/src/graph              # field-guide fixture test, no network, no units
```

The server builds the graph on first use after an ingest (`ensureGraph`, compares the ledger's table time) and loads it into graphology per dataset; any write is picked up on the next query.

## Writing edges (WS-D, humans): `addEdges(db, edges, nodes?)`

```ts
import { addEdges, addressId } from "../graph/index.ts";

await addEdges(db, [
  {
    source: "p-00031",
    target: "supplier-00004",
    relation: "owns", // snake_case verb
    origin: "document", // ledger | records | document | human
    document_id: "DOC-…", // or zip_path, or tx_ids: every edge needs a source
    quote: "Zara K. Pemwood 100 percent", // verbatim, ≤ 500 chars
    stance: "supports", // optional; "refutes" for exculpating links
  },
]);
```

- **Idempotent**: key = source | target | relation | origin | (document_id or zip_path). Writing the same edge again replaces it (last write wins), it never duplicates.
- **Node IDs**: `p-…` person, `supplier-…` / `customer-…` party, `ACCT-…` bank account, `REG-…` registry no., `addr:<normalised>` address (use `addressId(text)`), `PO-/INV-/GR-…` business document, `GJ-…` entry. New IDs of these kinds are created and labelled from the records; anything else must come in `nodes` (`{id, type, label, title?}`), else `addEdges` throws.
- Relations the queries know: `owns`, `manages`, `holds_account`, `paid_to_account`, `registered_at` (strongest in path explanations), plus anything else (`onboarded`, `requested`, `accepted`, `declared_interest`, `wrote_to`, …).
- Free-data edges (`keyed`, `approved`, `approved_claims_of`, `sold_to`, `reports_to`, `delegated_to`, `declared_interest`) are rebuilt on ingest; document and human edges stay.

## Queries and API

| Route                           | Answer                                                                                                                            |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/graph/person/:id`     | person + neighbours (all document edges, top 8 per ledger/records relation, links among neighbours)                               |
| `GET /api/graph/node/:id`       | same for any node (click to expand)                                                                                               |
| `GET /api/graph/path?from=&to=` | best-explained path, hops in order; edge cost: document < records < ledger, ownership first, busy hubs cost more                  |
| `GET /api/graph/shared`         | accounts, addresses, registry nos. linked to ≥ 2 parties; `mixed` = person + supplier/customer first                              |
| `GET /api/graph/clusters`       | suspects (people with leads) linked directly or via one non-routine, non-person node (routine = touched by > max(10, 5 %) people) |

Responses use the Graph contract (edges carry `document_id`, `quote`, `origin`; nodes may be `registry`). `/api/persons/:id` serves the same neighbourhood as `PersonCase.graph`.
