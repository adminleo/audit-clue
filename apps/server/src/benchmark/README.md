# Evaluation Benchmark (`apps/server/src/benchmark/`)

Reproducible two-part evaluation harness for measuring detector, document-invariant, and planner performance before spending live units on the Final.

## Benchmarks

1. **Seeded Synthetic Companies (`generator.ts` + `oracle.ts`)**
   - Generates deterministic companies (`DEFAULT_PROFILES`: seeds `101`, `202`, `303`) with **varied fiscal year-ends** (`2025-12-31`, `2025-06-30`, `2026-03-31`) and **varied thresholds** (`POL-EXP` `$500 / $750 / $350`, `POL-PROC` `$25k / $15k / $40k`, payment terms `30 / 45 / 15 days`).
   - Plants **5 solo schemes** (`P1`, `P2`, `P3`, `P5`, `P13`), **2 colluding pairs** (`4` additional culprits: procurement+AP and sales+billing cutoff), and **7 innocent look-alikes** (`corrected_duplicate`, `split_delivery`, `shared_household`, `valid_delegation`, `clean_expense`, `active_advance_billing`, `approved_rehire`).
   - **Sealed hidden evidence (`HiddenOracle`):** runs start with free records only; calling `oracle.request(txId, reason)` reveals that entry's supporting bundle and consumes 1 simulated unit. `AnswerKey` stays strictly inside the evaluator.

2. **Practice Cache Replay (`practice.ts` + `PracticeCacheOracle`)**
   - Replays free Practice records (`ledger.csv.gz` + `records.zip`) against an existing local PBC cache without making network calls or spending live units.
   - Reports exact **cache coverage** (`cachedHits / proposedEntries`) and **evidence found per request** (`total`, `supporting`, `refuting`, `graphEdges`).
   - Computes culprit precision & recall **only** when independently verified labels are passed via `--labels <path>`; otherwise reports `null`.

## How to run

```bash
bun test apps/server/src/benchmark
bun run apps/server/src/benchmark/cli.ts
bun run apps/server/src/benchmark/cli.ts --budget 25 --practice-data ./data/practice/raw --practice-cache ./cache/practice
```

## `answer-key-v1` investigator (`investigator-v1.ts`)

Free-data detectors corrected by the Practice answer key (generic: thresholds from the company's own policies and peer base rates), a family round-robin planner, and `evidence/proof.ts` as the accusation gate.

| Family     | Signal                                                                                                                 | Requests                                      |
| :--------- | :--------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------- |
| Expense    | claims in [0.9·limit, limit) with **non-whole** amounts, binomial z ≥ 3 vs. the company (whole amounts are allowances) | the claims closest to the limit               |
| Wires      | manual wires to payees **not in the supplier master**, prepared **outside** the preparer's delegation windows          | self-approved ones first                      |
| Duplicates | same supplier + amount, invoice number with a suffix/prefix variant, not voided                                        | the duplicate (the keyer is usually the trap) |
| Payroll    | pay ≥ 1.5× title median, or a mid-year hire with no other footprint                                                    | first payroll entry                           |
| Fast pay   | supplier median invoice→payment lag ≤ ¼ of the company's                                                               | fastest invoices                              |
| Cut-off    | sale invoiced on/before fiscal year-end, shipment (COGS relief `for INV-…`) after it                                   | largest ones                                  |
| v0         | baseline detectors                                                                                                     | —                                             |

Accusation: only when the proof check says **proven** (benefit + concealment + ≥ 2 documents), plus partners whose concealment appears in the same request bundle as a proven case (acting together); a person record created without an HR action is the instrument, never a partner. Cited entries: requests whose bundle carries the person's findings or their own actions (mail, change history).

```bash
bun run apps/server/src/benchmark/cli.ts --investigator v1     # or v1-strong, baseline
```

| Investigator (budget 25)            |  Culprits found   | Wrong | Look-alikes accused | Entry precision | Units |
| :---------------------------------- | :---------------: | :---: | :-----------------: | :-------------: | :---: |
| baseline-v0 (with #23's invariants) |     2/9 each      |   0   |          0          |       1.0       |  10   |
| answer-key-v1, gate `proven`        | **8/9, 7/9, 7/9** | **0** |        **0**        |    0.93–1.0     | 18–19 |
| answer-key-v1, gate `strong`        |   8/9, 7/9, 7/9   |   1   |          0          |    0.88–0.92    | 18–19 |

Still missed: the billing clerk of the revenue cut-off pair. #23's `release_hold` invariant treats any active `advance_billing` contract in the bundle as cover; it should match the contract of the released invoice's customer.

## Hardened companies (`HARDENED_PROFILES`)

Three more seeds with other limits and fiscal year-ends, **11 culprits** each: the original schemes plus two Practice did not have, and one more look-alike. Two of the three reword **every ledger memo** (`memoStyle: "alt"`: "Invoice INV-… – Supplier", "Payment: Supplier / INV-…", "Claim EC-… · emp #…", "Transfer: …"), so detectors bound to Practice's memo wording fail visibly.

| Added                             | Pattern | What is planted                                                                                                                                                                   |
| :-------------------------------- | :------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hard_p6_split`                   | P6      | the AP supervisor splits one supplier's orders into invoices just under their own approval limit, three per week, and approves them; the supplier is their own undeclared company |
| `hard_p13_capitalise`             | P13     | the controller moves consulting costs into fixed assets just before year-end by manual journal, approved by override under their own ID (no money leaves)                         |
| `framework_calloffs` (look-alike) | P6      | monthly call-offs just under a manager's limit under a signed framework contract, supplier owned by an outsider                                                                   |

`answer-key-v1` reads the ledger without relying on memo wording (document numbers from their column, employee numbers and supplier names by lookup in the free directories, payments by account), and adds two detectors: invoices clustered within a week just under the approver's own limit, and self-approved year-end journals moving expenses into assets outside delegation windows. Window dressing has no benefit to show, so it is accused when the documents show the bypass on the entries the ledger shows as the misstatement.

| Budget 25                     | Memo wording |    v1 before    |   **v1 now**    | Wrong | Look-alikes |
| :---------------------------- | :----------- | :-------------: | :-------------: | :---: | :---------: |
| Cobalt Drive Systems AG       | alt          |      1/11       |    **9/11**     |   0   |      0      |
| Fjord Sensor Works AS         | alt          |      1/11       |    **9/11**     |   0   |      0      |
| Atlas Composite GmbH          | Practice     |      7/11       |    **9/11**     |   0   |      0      |
| default companies (unchanged) | Practice     | 8/9 · 7/9 · 7/9 | 8/9 · 7/9 · 7/9 |   0   |      0      |

The two misses everywhere are the revenue cut-off pair (#23's `release_hold` cover rule, see above).

`detectorFamilies(free)` returns every detector's leads by name; on the real Practice free data its candidate entries include exact accused entries of 3 of the 6 confirmed culprits (expense claims, manual payments, ghost hires).

## `detect-pipeline` investigator (plans from `bun run detect`)

`--investigator pipeline` plans requests from the shipped detect pipeline instead of its own families: the v0 controls, the 13 v1 rules (with `memo.ts`, so other memo wording still reads) and the peer anomaly model. Requests are ranked by expected value per detector family, an entry that is a candidate for several people goes first, and once the proof check calls a person proven their remaining entries are skipped (unless someone not yet proven also wants the entry). Accusations still come only from the documents, gated on `proven`.

All six companies (3 default + 3 hardened, 60 culprits), budget 25:

| Investigator           | Found | Wrong | Look-alikes | Units  | Units per culprit found |
| :--------------------- | :---: | :---: | :---------: | :----: | :---------------------: |
| baseline-v0            | 12/60 |   0   |      0      |   56   |          4.67           |
| answer-key-v1 (proven) | 48/60 |   0   |      0      |  102   |          2.13           |
| detect-pipeline        | 48/60 |   0   |      0      | **77** |        **1.60**         |
| …without `memo.ts`     | 34/60 |   0   |      0      |   57   |          1.68           |
| …without the stop rule | 48/60 |   0   |      0      |  102   |          2.13           |

The stop rule saves the units; `memo.ts` keeps the two reworded companies at 9/11 (2/11 without it).

## Processor trap (`processorTrap`, all three hardened companies)

Two more HR business partners and a staff directory sorted by name: a detector that blames "the first HR person", or the clerk who keyed a supplier's invoices, now points at an innocent. Culprits of the off-ledger schemes (vendor bank change, goods never received, ghost hire) only show in the documents.

All six companies, budget 25, trapped hardened companies:

|                                     | Found | Wrong | Look-alikes | Units | Leads naming an innocent on a scheme's entries (before documents) |
| :---------------------------------- | :---: | :---: | :---------: | :---: | :---------------------------------------------------------------: |
| detect-pipeline, person leads only  | 48/60 |   0   |      0      |  81   |                                17                                 |
| detect-pipeline, scheme-first leads | 48/60 |   0   |      0      |  81   |     **1** (an AP supervisor's own approval over their limit)      |

Scheme-first leads stop like person leads: once a proven case cites the entry requested for a supplier or employee record, its other candidates are skipped.

## Workbench synthetic evaluation

Signed-in users can list the six published companies with `GET /api/benchmarks/synthetic`. The first `GET /api/benchmarks/synthetic/:id` evaluates the company; later reads reuse its latest completed report from this server. The report's `evaluated_at` is the completion time.
The Admin **Re-scan & update** action reruns the local investigation and all six companies. Each synthetic run regenerates the ledger and documents from the company's original seed and runs the current detection pipeline with up to 25 simulated document units. The evaluator opens the answer key after the investigator finishes.
The Admin response includes each company's score and completion time. **Refresh** reads completed scores from this server. API clients can request a single-company rerun with `POST /api/benchmarks/synthetic/:id`.
Detected people have a named lead or a document-backed proposal. A proposal earns benchmark credit when it cites an entry planted for that person.
Precision and recall score these proposals. The report also includes every employee, the evidence found and the planted scheme labels.

## Adversarial Red-Team & Blind Meta-Holdout Suite (`adversarial/`)

22 independent synthetic companies (`11` Challenges in `challenges/round-01..round-11.ts` + `11` blind Sealed Meta-Holdouts in `meta-holdout/mh-01..mh-11.ts`, `136` total culprits across `P1–P13` + `70+` simultaneous `P0` counter-decoys) covering:

- `P4` shell service suppliers, `P12` circular sales round-tripping, `P7` supplier price drift, `P9/P10` stock shrinkage & asset scrap disposal, `P11` capitalized opex, `P13` covenant reserve releases & prepaid hiding, `P8` credit-note side-letters & premature deferred-revenue releases, `P2` silent bank redirects & split-disbursement overpayments, `P3` duplicate & consecutive-day split expense receipts, `P5` post-termination & off-cycle payroll manipulation, `P6` biweekly & external `parentLineId` split POs, `P1` 2-hop holding companies, co-resident spouse vendors, shared phone/email, and 2-person phantom-receiving collusion rings sparing innocent keyers.
- Realistic Final stress conditions: `unavailable[]` document traps, OCR spacing/abbreviation noise, dense ERP export headers, numbered CoAs, `EUR`/`GBP`/`CHF`, EU `DD/MM/YYYY` & `DD.MM.YYYY` dates, delegation scope/amount enforcement, and 500-staff / 51k–60k-line 20-culprit Grand Final Dress Rehearsals.

```bash
bun run eval:adversarial --check                 # all 22 companies (136 culprits), exits 1 on any miss or FP
bun run eval:adversarial --meta-holdout --blind  # blind meta-holdout suite only
bun run eval:adversarial --filter=10             # 500-staff 20-culprit Grand Final Dress Rehearsal
```
