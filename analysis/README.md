# Offline Forensic Analysis Scripts (`analysis/`)

Zero-unit Python exploration, anomaly-matrix, and Docling benchmarking scripts used to investigate the free Audit Clue downloads (`ledger.csv.gz` + `records.zip`) without calling `/pbc` or `/accuse`.

> **These scripts are methods, not answers:** names, person IDs, employee numbers and counterparties are replaced by placeholders (`<person>`, `p-XXXXX`, `<employee-no>`, `<counterparty>`); fill them from your own dataset.

> **Compliance with `AGENTS.md`:** Scripts that make direct API calls (`/pbc` or `/accuse`) are intentionally excluded. All live document requests belong in `apps/server/src/pbc/client.ts`, and accusations go exclusively through the server's 2FA gate.

## How to run (0 metered units)

Requires Python 3.11+ with `pandas`, `numpy`, `beautifulsoup4`, `lxml` (plus `matplotlib`/`docling` for plotting and OCR benchmarks):

```bash
export AUDIT_CLUE_DATASET=practice          # or final (never hardcoded)
export AUDIT_CLUE_DATA_DIR=./data/practice/raw
python analysis/profile_data.py
python analysis/forensic_scan.py
python analysis/full_anomaly_matrix.py
```

Path resolution is handled centrally by `analysis/_paths.py` (checks `AUDIT_CLUE_DATA_DIR`, then `data/{AUDIT_CLUE_DATASET}/raw`, then `training/`).

## Script inventory

| Group                   | Scripts                                                                                                                                                                 | Purpose                                                                                                                                 |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **Profiling & EDA**     | `profile_data.py`, `visualize_and_explore.py`                                                                                                                           | Free-data profiling, ledger/zip schema checks, exploratory charts                                                                       |
| **Broad anomaly scan**  | `forensic_scan.py`, `full_anomaly_matrix.py`, `deep_leads.py`, `zero_unit_checklist.py`                                                                                 | Multi-pattern zero-unit scan across GL wires, AP duplicates, payroll ghosts, expense thresholds, Benford/round numbers, and disclosures |
| **Targeted sweeps**     | `check_remaining_patterns.py`, `hunt_remaining3.py`, `deep_remaining3.py`, `pinpoint_last3.py`, `hunt_last2.py`, `deep_dive_last2.py`, `surgical_last2.py`              | Deep checks of trial balances, covenants, accruals/reversals, delegations, stock counts, fixed-asset capitalization, and AP-to-CD match |
| **Blind-spot & edge**   | `check_blindspots.py`, `laser_last2.py`, `check_expense_and_sales.py`, `find_culprit6.py`, `check_final_clues.py`, `investigate_c6.py`, `check_undisclosed_supplier.py` | `<$25k` goods AP with approver (3-way-match bypass) + fast payment lag, early-billed revenue cutoffs, post-final-pay checks, self-appr  |
| **Docling benchmarks**  | `benchmark_docling.py`, `benchmark_pdf_raw.py`, `plot_benchmark.py`, `summarize_pbc.py`                                                                                 | PDF/image parsing latency benchmarks and local cached-bundle summarizer                                                                 |
| **PBC triage playbook** | [`PBC_PLAYBOOK.md`](PBC_PLAYBOOK.md)                                                                                                                                    | Adaptive 2-stage minimal PBC request set and conditional Stage 2 expansion/stopping matrix (0-unit planning, dataset-agnostic)          |

---

## Comparison vs. Collaborator (`adminleo`) Published Analysis

Below is a direct comparison between these Python scripts (`analysis/`) and the TypeScript/Bun + ClickHouse (chDB) analysis pipeline already published by `adminleo` on `origin/main` (through PR #10) and `origin/feature/parallel-docling` (PR #11).

### 1. Architectural comparison

| Dimension                  | `adminleo` published pipeline (`origin/main` + PR #11)                                                                   | Our `analysis/` Python scripts                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| **Runtime & scale**        | Bun/TypeScript + **ClickHouse (chDB)** SQL — built to scale cleanly to the 1M-line Final ledger                          | Python + `pandas`/`numpy` — fast for prototyping on 108k lines, needs SQL porting for 1M Final lines   |
| **Free-data detectors**    | `apps/server/src/detectors/v0.ts` — **3 generic rules** with job-title peer base rates + delegation filtering            | **15+ forensic checks** across all 5 policies (`POL-DOA`, `POL-EXP`, `POL-PAY`, `POL-PROC`, `POL-REV`) |
| **Document reader**        | `apps/server/src/evidence/` — deterministic CSV/HTML/unpdf + async GPU `docling-serve` (PR #11: text-layer skip + cache) | Offline Docling CPU/GPU benchmarks + cached bundle summarizer                                          |
| **Cross-document linking** | `apps/server/src/graph/` — persistent chDB graphology graph (`path`, `sharedNodes`, `clusters`)                          | Ad-hoc pandas joins + manual cross-checks across payee setup, personnel file, and registry extracts    |
| **Rule comparator**        | `apps/server/src/evidence/build.ts` — deterministic `supports`/`refutes` stance + verbatim quote + PDF `bbox` provenance | Manual verification rules during Practice validation                                                   |
| **Planner, LLM & 2FA**     | `planner/`, `llm/guide.ts` (sourced read-only Gemini Q&A), `espresso/` figures, Vonage 2FA + passkeys (PR #12)           | Not duplicated here (production app owns workflow, UI, and 2FA gate)                                   |

### 2. Detector coverage comparison (against all 6 verified Practice schemes)

On Practice, these scripts guided verification of **6 / 6 culprits** with **45 / 45 cited entries matched (100% entry precision)**. Comparing what `adminleo`'s current `detectors/v0.ts` catches out-of-the-box vs. what `analysis/` uncovered:

| Pattern / Scheme                                                 | `adminleo` `detectors/v0.ts` (current `main`)     | `analysis/` Python scripts | Gap & what to port to ClickHouse SQL                                                                                        |
| ---------------------------------------------------------------- | ------------------------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **Self-approved manual journals outside delegation** (`POL-DOA`) | **Covered** (`selfApproval`)                      | Covered                    | Already in `v0.ts` with delegation window check and peer base rate                                                          |
| **Expense claims clustered just under $500 limit** (`POL-EXP`)   | **Covered** (`expenseNearLimit`)                  | Covered                    | Enhance `v0.ts` by filtering out integer daily-allowance claims (fractional vs. integer totals eliminates false positives)  |
| **Approvals over role authority limit** (`POL-DOA` / P6)         | **Covered** (`approvalOverLimit`)                 | Covered                    | Already in `v0.ts`                                                                                                          |
| **Ghost employees on payroll** (`POL-PAY` / P5)                  | **Missing**                                       | **Covered**                | Port: mid-year hires in hourly/production roles with zero pay variance (`stddevPop(debit) = 0`) and zero expense claims     |
| **Duplicate AP invoices under altered numbers** (`POL-PAY` / P2) | **Missing**                                       | **Covered**                | Port: exact same `(supplier, amount)` within 3–30 days with altered invoice refs (`-A`, `R-`, `/2`, or re-numbered)         |
| **Forged-approver manual wires to single payee** (`POL-DOA`/P4)  | **Missing**                                       | **Covered**                | Port: manual GL `WIRE-` journals to non-disclosed single payee with unusual account/preparer or low payee frequency         |
| **Undisclosed supplier + 3-way-match bypass** (`POL-PROC` / P1)  | **Missing** (only checked post-PBC in `build.ts`) | **Covered**                | Port: goods AP `< $25k` carrying an `Approver` (failed 3-way match) combined with payment lag `<= 5 days` vs. supplier norm |
| **Early-billed revenue cutoff / bonus cliff** (`POL-REV` / P8)   | **Missing**                                       | **Covered**                | Port: `Sales` posting date earlier than `Inventory` COGS shipment date, especially cross-quarter / cross-year               |
| **Accruals, reclasses, capex, stock counts** (P9–P13)            | **Missing**                                       | **Covered**                | Port: unreversed period-end accruals, P&L-to-BS reclasses, non-equipment fixed-asset debits, site stock-count spikes        |

### 3. Document-reader (`evidence/build.ts`) findings to port

`adminleo`'s `apps/server/src/evidence/build.ts` already implements strong deterministic rules (registry owner/officer match, `requester == acceptor`, empty stores log, undeclared interest, shared `ACCT-*` across parties, fast payment `< 50%` of terms). Our Practice run exposed **4 additional high-signal document rules** worth adding to `facts.ts` / `build.ts` before Sunday's Final:

1. **Shared physical address across `payee_setup` / `account_holder` and `personnel_file`:** In two separate Practice schemes (forged GL wires and undisclosed goods supplier), the culprit's personal home address appeared verbatim on `payee_setup` / `account_holder` while differing from the supplier's registered corporate address — even when the company registry named an external nominee.
2. **Change-history `override` (`approved as p-XXXXX`) & `dup_check` / `release_hold` events:** Parsing `entry_change_history-*.csv` rows where `Field = approval` (`override`) or `Field = bank_details` / `vendor_change_history` immediately flags forged approvals and diverted duplicate payments.
3. **Expense receipt vs. claim-form line comparator:** Parsing `claim_form-*.html` line amounts against `expense_receipt-*` totals (including GPU Docling OCR on `.jpg` receipts) catches receipt inflation deterministically without relying on the LLM.
4. **Payroll hire/onboarding check:** Flagging `personnel_file` / `entry_change_history` where HR created a payroll record with `HR actions: None recorded` and bank accounts shared with or set up by the HR actor.
