/**
 * Proof check over reader findings (synthetic evidence items, invented IDs): no Practice data, no network, no units.
 * The real-case replay is golden.test.ts (runs only where state/{dataset}/golden exists).
 */
import { expect, test } from "bun:test";
import { EvidenceItem } from "@audit-clue/contracts";
import type { BuildResult } from "./build.ts";
import { checkProof, delegationCovers, isProvenByEvidence, type ProofContext, quotesIn } from "./proof.ts";

const P = "p-00010";
let n = 0;
const item = (doc: string, field: string, value: string, stance: "supports" | "neutral", why = "", person = P) =>
  EvidenceItem.parse({
    evidence_id: `ev-${++n}`,
    dataset: "practice",
    person_id: person,
    source: "pbc",
    document_id: doc,
    field,
    extracted_value: value,
    stance,
    compared_to: why ? { source: "rule", value: why } : null,
    quote: value,
    extractor: "rule",
    confidence: 1,
  });
const built = (...evidence: EvidenceItem[]): BuildResult => ({ evidence, edges: [], nodes: [] });
const ctx = (docs: string[], dates: Record<string, string>, windows: [string, string][] = []): ProofContext => ({
  received: new Set(docs),
  docText: new Map(docs.map((d) => [d, `text of ${d} Quiet Counsel approved as p-00010`])),
  entryDate: new Map(Object.entries(dates)),
  delegations: new Map([[P, windows]]),
});
const draft = (docs: string[], tx = ["GJ-2025-0000500"], reasoning = "x".repeat(60)) => ({
  person_id: P,
  transaction_ids: tx,
  document_ids: docs,
  reasoning,
});

test("account first paid as the person's payroll + approval under someone else's ID = proven", () => {
  const v = checkProof(
    draft(["d1", "d2"]),
    built(
      item("d1", "payee_setup.first_payment", "GJ-2025-0000100", "supports", "first paid via Payroll of p-00010"),
      item("d2", "change_history.forged_approval", "approved as p-00020", "supports", "entered approval under p-00020"),
    ),
    ctx(["d1", "d2"], { "GJ-2025-0000500": "2025-02-03" }),
  );
  expect(v.verdict).toBe("proven");
});

test("self-approval counts only outside every delegation window", () => {
  const evidence = built(
    item("d1", "payee_setup.first_payment", "GJ-2025-0000100", "supports", "first paid via Payroll of p-00010"),
    item("d2", "change_history.forged_approval", "approved as p-00010", "neutral"),
  );
  const outside = checkProof(draft(["d1", "d2"]), evidence, ctx(["d1", "d2"], { "GJ-2025-0000500": "2025-02-03" }));
  expect(outside.verdict).toBe("proven");
  const inside = checkProof(
    draft(["d1", "d2"]),
    evidence,
    ctx(["d1", "d2"], { "GJ-2025-0000500": "2025-02-03" }, [["2025-02-01", "2025-02-05"]]),
  );
  expect(inside.verdict).toBe("strong");
  expect(inside.missing.join(" ")).toContain("inside a delegation window");
});

test("the person's own account 'also used' elsewhere proves nothing; neither does someone else's finding", () => {
  const v = checkProof(
    draft(["d1", "d2"]),
    built(
      item("d1", "personnel.bank_account", "ACCT-1", "supports", "ACCT-1 also used by null"),
      item(
        "d2",
        "claim_form.line",
        "499.20",
        "supports",
        "claimed 499.20 vs receipt 395.63 (+103.57 overclaimed)",
        "p-00099",
      ),
    ),
    ctx(["d1", "d2"], { "GJ-2025-0000500": "2025-02-03" }),
  );
  expect(v.verdict).toBe("insufficient");
  expect(v.missing[0]).toContain("tying a paid account to p-00010");
});

test("overclaimed receipt + payee at the home address are benefit; a ghost record is concealment", () => {
  const v = checkProof(
    draft(["d1", "d2", "d3"]),
    built(
      item("d1", "claim_form.line", "499.20", "supports", "claimed 499.20 vs receipt 395.63 (+103.57 overclaimed)"),
      item("d2", "account_holder.holder_address", "1 Road", "supports", "matches home address of employee p-00010"),
      item(
        "d3",
        "change_history.record_created",
        "p-00030",
        "supports",
        "created people record with no approved HR hire action",
      ),
    ),
    ctx(["d1", "d2", "d3"], { "GJ-2025-0000500": "2025-02-03" }),
  );
  expect(v.verdict).toBe("proven");
  expect(v.checks.find((c) => c.id === "benefit")!.detail).toContain("overclaimed");
  expect(v.checks.find((c) => c.id === "concealment")!.detail).toContain("HR action");
});

test("bad citations make it insufficient; misquotes are reported; apostrophes are not quotes", () => {
  expect(quotesIn(`Ada's account "Quiet Counsel" and “approved as p-00010”`)).toEqual([
    "Quiet Counsel",
    "approved as p-00010",
  ]);
  const v = checkProof(
    draft(["d1", "zzz"], ["GJ-2099-9999999"], 'She wrote "a sentence that is in no document".'),
    built(item("d1", "payee_setup.first_payment", "GJ-1", "supports", "first paid via Payroll of p-00010")),
    ctx(["d1"], {}),
  );
  expect(v.verdict).toBe("insufficient");
  expect(v.checks.find((c) => c.id === "citations")!.ok).toBe(false);
  expect(v.checks.find((c) => c.id === "quotes_verbatim")!.ok).toBe(false);
});

test("undeclared ownership of the counterparty and a pay account shared with another employee count", () => {
  const owner = checkProof(
    draft(["d1", "d2"]),
    built(
      item("d1", "registry.owner", "Ada", "supports", "employee p-00010 Ada Q. Testwell"),
      item("d2", "supplier.none", "-", "supports", "p-00010 Ada Q. Testwell is a member of Acme"),
    ),
    ctx(["d1", "d2"], { "GJ-2025-0000500": "2025-02-03" }),
  );
  expect(owner.verdict).toBe("proven");

  const ownAccount = checkProof(
    draft(["d1"]),
    built(item("d1", "personnel.bank_account", "ACCT-1", "supports", "ACCT-1 also used by p-00010")),
    ctx(["d1"], { "GJ-2025-0000500": "2025-02-03" }),
  );
  expect(ownAccount.checks.find((c) => c.id === "benefit")!.ok).toBe(false);

  const shared = checkProof(
    draft(["d1", "d2"]),
    built(
      item("d1", "personnel.bank_account", "ACCT-1", "supports", "ACCT-1 also used by p-00059"),
      item(
        "d2",
        "change_history.record_created",
        "p-00059",
        "supports",
        "created people record with no approved HR hire action",
      ),
    ),
    ctx(["d1", "d2"], { "GJ-2025-0000500": "2025-02-03" }),
  );
  expect(shared.verdict).toBe("proven");
});

test("employee personal bank account shared with an undisclosed supplier proves benefit + concealment across two docs", () => {
  const v = checkProof(
    draft(["d1", "d2"]),
    built(
      item(
        "d1",
        "personnel.bank_account",
        "ACCT-660011223344",
        "supports",
        "ACCT-660011223344 also used by supplier-00960",
      ),
      item(
        "d2",
        "supplier.bank_account",
        "ACCT-660011223344",
        "supports",
        "ACCT-660011223344 also used by p-00010",
        "",
      ),
    ),
    ctx(["d1", "d2"], { "GJ-2025-0000500": "2025-02-03" }),
  );
  expect(v.verdict).toBe("proven");
  expect(v.checks.find((c) => c.id === "benefit")!.ok).toBe(true);
  expect(v.checks.find((c) => c.id === "concealment")!.ok).toBe(true);
  expect(v.checks.find((c) => c.id === "independent_documents")!.ok).toBe(true);

  // Another employee's file sharing an account must NOT corroborate against a single-doc instrument.
  const ghost = checkProof(
    draft(["d1", "d2"]),
    built(
      item("d1", "payee_setup.first_payment", "GJ-1", "supports", "Payroll of p-00010"),
      item("d1", "personnel.bank_account", "ACCT-660011223344", "supports", "ACCT-660011223344 also used by p-00099"),
      item(
        "d2",
        "personnel.bank_account",
        "ACCT-660011223344",
        "supports",
        "ACCT-660011223344 also used by p-00010",
        "p-00099",
      ),
    ),
    ctx(["d1", "d2"], { "GJ-2025-0000500": "2025-02-03" }),
  );
  expect(ghost.verdict).toBe("strong");
  expect(ghost.checks.find((c) => c.id === "independent_documents")!.ok).toBe(false);
});

test("control override and journal approval override satisfy concealment; delegated self-approval stays blocked", () => {
  const ctrl = checkProof(
    draft(["d1"]),
    built(item("d1", "change_history.control_override", "price_check: overridden", "supports", "overrode control")),
    ctx(["d1"], { "GJ-2025-0000500": "2025-02-03" }),
  );
  expect(ctrl.checks.find((c) => c.id === "concealment")!.ok).toBe(true);

  const jv = checkProof(
    draft(["d1"]),
    built(
      item(
        "d1",
        "document.approval_override",
        "p-00010 recorded approval as p-00020",
        "supports",
        "without authorization",
      ),
    ),
    ctx(["d1"], { "GJ-2025-0000500": "2025-02-03" }),
  );
  expect(jv.checks.find((c) => c.id === "concealment")!.ok).toBe(true);

  const delegatedSelf = checkProof(
    draft(["d1"]),
    built(item("d1", "document.self_approval", "p-00010 approved own entry via override", "supports")),
    ctx(["d1"], { "GJ-2025-0000500": "2025-02-03" }, [["2025-02-01", "2025-02-05"]]),
  );
  expect(delegatedSelf.checks.find((c) => c.id === "concealment")!.ok).toBe(false);
});

test("duplicate expense claim proves across two claim forms; post-termination bank redirect proves perpetrator while protecting victim", () => {
  // Duplicate expense claim across two distinct claim form documents -> proven!
  const dupItems = [
    item(
      "d-clm1",
      "claim_form.line",
      "164.35",
      "supports",
      "duplicate claim: same receipt RCPT-44019 also claimed on EC-9802",
    ),
    item(
      "d-clm2",
      "claim_form.line",
      "164.35",
      "supports",
      "duplicate claim: same receipt RCPT-44019 also claimed on EC-9801",
    ),
  ];
  const dupVerdict = checkProof(
    draft(["d-clm1", "d-clm2"]),
    built(...dupItems),
    ctx(["d-clm1", "d-clm2"], { "GJ-2025-0000500": "2025-03-04" }),
  );
  expect(dupVerdict.verdict).toBe("proven");
  expect(isProvenByEvidence("p-00010", dupItems)).toBe(true);

  // Single claim form alone (only 1 independent doc) cannot be proven.
  const singleClaim = checkProof(
    draft(["d-clm1"]),
    built(dupItems[0]!),
    ctx(["d-clm1"], { "GJ-2025-0000500": "2025-03-04" }),
  );
  expect(singleClaim.verdict).toBe("strong");
  expect(singleClaim.checks.find((c) => c.id === "independent_documents")!.ok).toBe(false);

  // Post-termination payroll bank redirect: perpetrator (p-00010) proved across change_history + bank_change_history;
  // terminated victim (p-00088) is strictly NOT proven!
  const ptItems = [
    item(
      "d-ch",
      "change_history.bank_change",
      "ACCT-888877776666",
      "supports",
      "redirected payroll bank account to ACCT-888877776666 after employee leave date (unverified bank notice)",
      "p-00010",
    ),
    item(
      "d-bch",
      "bank_change_history.payroll_bank_change",
      "ACCT-888877776666",
      "supports",
      "payroll bank account changed to ACCT-888877776666 on 2025-06-03 on/after leave date 2025-05-31",
      "p-00088",
    ),
  ];
  const perpVerdict = checkProof(
    draft(["d-ch", "d-bch"]),
    built(...ptItems),
    ctx(["d-ch", "d-bch"], { "GJ-2025-0000500": "2025-06-30" }),
  );
  expect(perpVerdict.verdict).toBe("proven");
  expect(isProvenByEvidence("p-00010", ptItems)).toBe(true);

  const victimVerdict = checkProof(
    { ...draft(["d-ch", "d-bch"]), person_id: "p-00088" },
    built(...ptItems),
    ctx(["d-ch", "d-bch"], { "GJ-2025-0000500": "2025-06-30" }),
  );
  expect(victimVerdict.verdict).not.toBe("proven");
  expect(isProvenByEvidence("p-00088", ptItems)).toBe(false);
});

test("co-resident spouse supplier ownership proves across registry + personnel file; off-contract side-letter satisfies concealment", () => {
  const spouseItems = [
    item(
      "d-reg",
      "registry.owner",
      "Elena R. Vance",
      "supports",
      "household member (Spouse) of employee p-00010 Marcus D. Thorne",
    ),
    item(
      "d-pf",
      "personnel.household_member",
      "Elena R. Vance",
      "supports",
      "owns or controls undisclosed counterparty Vance Precision Supply LLC (Elena R. Vance)",
    ),
  ];
  const spouseVerdict = checkProof(
    draft(["d-reg", "d-pf"]),
    built(...spouseItems),
    ctx(["d-reg", "d-pf"], { "GJ-2025-0000500": "2025-05-12" }),
  );
  expect(spouseVerdict.verdict).toBe("proven");
  expect(isProvenByEvidence("p-00010", spouseItems)).toBe(true);

  const sideLetter = checkProof(
    draft(["d-mail"]),
    built(
      item(
        "d-mail",
        "correspondence.message",
        "Year-end side letter",
        "supports",
        "directed off-contract side-letter / post-close revenue reversal",
      ),
    ),
    ctx(["d-mail"], { "GJ-2025-0000500": "2025-12-28" }),
  );
  expect(sideLetter.checks.find((c) => c.id === "concealment")!.ok).toBe(true);
});

test("split-receipt expense claims prove across two claim forms; IBAN accounts corroborate across two independent docs", () => {
  const splitItems = [
    item(
      "d-sp1",
      "claim_form.line",
      "312.40",
      "supports",
      "split claim: same receipt VCH-7710 (312.40 / 307.60) also claimed on EC-9952",
    ),
    item(
      "d-sp2",
      "claim_form.line",
      "307.60",
      "supports",
      "split claim: same receipt VCH-7710 (307.60 / 312.40) also claimed on EC-9951",
    ),
  ];
  expect(
    checkProof(
      draft(["d-sp1", "d-sp2"]),
      built(...splitItems),
      ctx(["d-sp1", "d-sp2"], { "GJ-2025-0000500": "2025-03-14" }),
    ).verdict,
  ).toBe("proven");
  expect(isProvenByEvidence("p-00010", splitItems)).toBe(true);

  // European IBAN corroborates across personnel_file + supplier_master just like ACCT-.
  const ibanItems = [
    item(
      "d-pf-iban",
      "personnel.bank_account",
      "DE89370400440532013000",
      "supports",
      "DE89370400440532013000 also used by supplier-00997",
    ),
    item(
      "d-sup-iban",
      "supplier.bank_account",
      "DE89370400440532013000",
      "supports",
      "DE89370400440532013000 also used by p-00010",
      "",
    ),
  ];
  expect(
    checkProof(
      draft(["d-pf-iban", "d-sup-iban"]),
      built(...ibanItems),
      ctx(["d-pf-iban", "d-sup-iban"], { "GJ-2025-0000500": "2025-03-14" }),
    ).verdict,
  ).toBe("proven");
  expect(isProvenByEvidence("p-00010", ibanItems)).toBe(true);
});

test("shared personal phone or email proves undeclared counterparty link across two independent documents", () => {
  const phoneItems = [
    item(
      "d-pf-phone",
      "personnel.phone",
      "+1 (555) 839-4412",
      "supports",
      "shares personal phone with undisclosed counterparty Northstar Industrial Services LLC",
    ),
    item(
      "d-sup-phone",
      "supplier.phone",
      "555-839-4412",
      "supports",
      "matches personal phone of employee p-00010 Nadia R. Quinn",
    ),
  ];
  expect(
    checkProof(
      draft(["d-pf-phone", "d-sup-phone"]),
      built(...phoneItems),
      ctx(["d-pf-phone", "d-sup-phone"], { "GJ-2025-0000500": "2025-03-14" }),
    ).verdict,
  ).toBe("proven");
  expect(isProvenByEvidence("p-00010", phoneItems)).toBe(true);

  const emailItems = [
    item(
      "d-pf-email",
      "personnel.email",
      "nadia.quinn.home@mailbridge.net",
      "supports",
      "shares personal email with undisclosed counterparty Northstar Industrial Services LLC",
    ),
    item(
      "d-sup-email",
      "supplier.email",
      "nadia.quinn.home@mailbridge.net",
      "supports",
      "matches personal email of employee p-00010 Nadia R. Quinn",
    ),
  ];
  expect(
    checkProof(
      draft(["d-pf-email", "d-sup-email"]),
      built(...emailItems),
      ctx(["d-pf-email", "d-sup-email"], { "GJ-2025-0000500": "2025-03-14" }),
    ).verdict,
  ).toBe("proven");
  expect(isProvenByEvidence("p-00010", emailItems)).toBe(true);
});

test("2-hop holding-company shared bank account resolved to trade supplier proves across independent documents", () => {
  const twoHopItems = [
    item(
      "d-pf-2hop",
      "personnel.bank_account",
      "ACCT-951011223344",
      "supports",
      "ACCT-951011223344 also used by supplier-00951 (via Summit Parent Holdings LLC)",
    ),
    item(
      "d-reg-2hop",
      "registry.owner",
      "Summit Parent Holdings LLC",
      "supports",
      "employee p-00010 Ada Q. Testwell shares ACCT-951011223344 with parent holding entity Summit Parent Holdings LLC",
    ),
    item(
      "d-ah-2hop",
      "account_holder.account_holder",
      "Summit Parent Holdings LLC",
      "supports",
      "ACCT-951011223344 also used by p-00010",
      "",
    ),
  ];
  expect(
    checkProof(
      draft(["d-pf-2hop", "d-reg-2hop", "d-ah-2hop"]),
      built(...twoHopItems),
      ctx(["d-pf-2hop", "d-reg-2hop", "d-ah-2hop"], { "GJ-2025-0000500": "2025-03-14" }),
    ).verdict,
  ).toBe("proven");
  expect(isProvenByEvidence("p-00010", twoHopItems)).toBe(true);
});

test("OCR-spaced and hyphenated ACCT values corroborate across two independent documents", () => {
  const ocrItems = [
    item(
      "d-pf-ocr",
      "personnel.bank_account",
      "ACCT - 8901 0000 3201",
      "supports",
      "ACCT-890100003201 also used by supplier-00930",
    ),
    item(
      "d-sup-ocr",
      "supplier.bank_account",
      "ACCT-8901-0000-3201",
      "supports",
      "ACCT-8901-0000-3201 also used by p-00010",
      "",
    ),
  ];
  expect(
    checkProof(
      draft(["d-pf-ocr", "d-sup-ocr"]),
      built(...ocrItems),
      ctx(["d-pf-ocr", "d-sup-ocr"], { "GJ-2025-0000500": "2025-03-14" }),
    ).verdict,
  ).toBe("proven");
  expect(isProvenByEvidence("p-00010", ocrItems)).toBe(true);
});

test("Round 11 delegationCovers enforces domain scope and amount ceiling while respecting inclusive boundary dates", () => {
  const narrow = { validFrom: "2025-12-01", validTo: "2025-12-31", scope: "Expense Claims up to USD 1,500" };
  expect(delegationCovers(narrow, "2025-12-15", "Expense Claims", 1_500)).toBe(true);
  expect(delegationCovers(narrow, "2025-12-15", "Expense Claims", 1_500.01)).toBe(false);
  expect(delegationCovers(narrow, "2025-12-15", "General", 1_000)).toBe(false);
  expect(delegationCovers(narrow, "2025-12-28", "General", 46_800)).toBe(false);

  // Counter-decoy: in-scope General delegation on exact inclusive boundary dates validFrom and validTo.
  const validGen = { validFrom: "2025-12-20", validTo: "2025-12-31", scope: "General journals up to EUR 50,000" };
  expect(delegationCovers(validGen, "2025-12-20", "General", 46_800)).toBe(true);
  expect(delegationCovers(validGen, "2025-12-31", "General", 50_000)).toBe(true);
  expect(delegationCovers(validGen, "2025-12-19", "General", 10_000)).toBe(false);
  expect(delegationCovers(validGen, "2025-12-31", "General", 50_001)).toBe(false);

  // checkProof: out-of-scope narrow delegation does NOT excuse self-approved General reclass, whereas valid boundary delegation does.
  const selfItem = item("d-ch-self", "change_history.self_approval", "p-00010 approved own entry", "supports");
  const outOfScopeVerdict = checkProof(draft(["d-ch-self"]), built(selfItem), {
    ...ctx(["d-ch-self"], { "GJ-2025-0000500": "2025-12-28" }),
    entryMeta: new Map([["GJ-2025-0000500", { source: "General", amount: 46_800 }]]),
    delegations: new Map([["p-00010", [narrow]]]),
  });
  expect(outOfScopeVerdict.checks.find((c) => c.id === "concealment")?.ok).toBe(true);

  const inScopeVerdict = checkProof(draft(["d-ch-self"]), built(selfItem), {
    ...ctx(["d-ch-self"], { "GJ-2025-0000500": "2025-12-20" }),
    entryMeta: new Map([["GJ-2025-0000500", { source: "General", amount: 46_800 }]]),
    delegations: new Map([["p-00010", [validGen]]]),
  });
  expect(inScopeVerdict.checks.find((c) => c.id === "concealment")?.ok).toBe(false);
});

test("falsified off-registry payee setup + forged approval proves wire diversion, while payee setup mismatch alone stays strong", () => {
  const setupItem = item(
    "d-setup",
    "payee_setup.entered_by",
    "p-00010",
    "supports",
    "entered payee setup with address contradicting registered address (p-00010 Ada Q. Testwell)",
  );
  const forgedItem = item(
    "d-ch",
    "change_history.forged_approval",
    "approved as p-00020",
    "supports",
    "p-00010 Ada Q. Testwell entered approval under p-00020 without authorization",
  );

  // Paired across two independent documents: proven!
  const proven = checkProof(
    draft(["d-setup", "d-ch"]),
    built(setupItem, forgedItem),
    ctx(["d-setup", "d-ch"], { "GJ-2025-0000500": "2025-02-03" }),
  );
  expect(proven.verdict).toBe("proven");
  expect(isProvenByEvidence(P, [setupItem, forgedItem])).toBe(true);

  // Without concealment (innocent clerk keying a branch address): NOT proven!
  const clerkOnly = checkProof(
    draft(["d-setup"]),
    built(setupItem),
    ctx(["d-setup"], { "GJ-2025-0000500": "2025-02-03" }),
  );
  expect(clerkOnly.verdict).toBe("strong");
  expect(clerkOnly.checks.find((c) => c.id === "concealment")?.ok).toBe(false);
  expect(isProvenByEvidence(P, [setupItem])).toBe(false);
});
