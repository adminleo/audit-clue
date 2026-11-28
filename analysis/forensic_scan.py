"""
Comprehensive Zero-Unit Forensic Scanner across all 13+ Audit Clue fraud patterns
for Anron Manufacturing, Inc. (Practice dataset).
"""

from __future__ import annotations

import collections
import html
import io
import json
import re
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd

from _paths import REPO_ROOT as ROOT, get_data_dir, get_cache_dir
LEDGER_PATH = get_data_dir() / "ledger.csv.gz"
ZIP_PATH = get_data_dir() / "records.zip"
DOCLING_DIR = ROOT / "analysis" / "docling_extracted"


def read_records_csv(z: zipfile.ZipFile, member: str) -> pd.DataFrame:
    raw = z.read(member).decode("utf-8", errors="replace")
    lines = raw.splitlines()
    start = 0
    if member != "index.csv":
        for i, ln in enumerate(lines):
            if ln.strip() == "":
                start = i + 1
                break
    return pd.read_csv(io.StringIO("\n".join(lines[start:])))


def strip_html(raw: str) -> str:
    clean = re.sub(r"<(style|script|svg)[^>]*>.*?</\1>", " ", raw, flags=re.S | re.I)
    clean = re.sub(r"<[^>]+>", " ", clean)
    return html.unescape(re.sub(r"\s+", " ", clean)).strip()


def main():
    df = pd.read_csv(LEDGER_PATH, dtype=str, low_memory=False)
    df["Debit"] = pd.to_numeric(df["Debit"], errors="coerce").fillna(0.0)
    df["Credit"] = pd.to_numeric(df["Credit"], errors="coerce").fillna(0.0)
    df["Date"] = pd.to_datetime(df["Posting date"], format="%m/%d/%Y", errors="coerce")
    df["YM"] = df["Date"].dt.strftime("%Y-%m")
    df["Acc"] = df["Account"].str.replace(r"^Source account\s+", "", regex=True)
    df["Preparer ID"] = df["Preparer ID"].fillna("")
    df["Approver ID"] = df["Approver ID"].fillna("")
    non_open = df[df["Entry number"] != "GJ-2025-0000001"].copy()

    with zipfile.ZipFile(ZIP_PATH) as z:
        staff = read_records_csv(z, "company/staff-directory.csv")
        suppliers = read_records_csv(z, "company/supplier-list.csv")
        customers = read_records_csv(z, "company/customer-list.csv")
        disclosures = read_records_csv(z, "disclosures/all.csv")
        delegations = read_records_csv(z, "delegations/all.csv")
        auth = read_records_csv(z, "company/authority-matrix.csv")
        items = read_records_csv(z, "item_master/list.csv")
        opening = read_records_csv(z, "opening_items/all.csv")
        tax = read_records_csv(z, "tax_filings/all.csv")

        # Also read meeting minutes (HTMLs) + Docling PDFs for narrative clues!
        print("================ 0. MEETING MINUTES & BOARD RESOLUTIONS CLUES ================")
        for n in sorted(z.namelist()):
            if n.startswith(("meeting_minutes/", "board_resolution/", "covenant_certificate/")) and n.endswith(".html"):
                txt = strip_html(z.read(n).decode("utf-8", errors="replace"))
                print(f"[{n}] {txt[130:550]}")
        for p in sorted(DOCLING_DIR.glob("meeting_minutes__*.md")):
            txt = " ".join(p.read_text(encoding="utf-8").split())
            print(f"[PDF:{p.name}] {txt[:420]}")

    emp_by_no = staff.set_index(staff["Employee no"].astype(str)).to_dict("index")
    emp_by_pid = staff.set_index("Person ID").to_dict("index")

    # =========================================================================
    # P1 & P2 & P6 & P7: ACCOUNTS PAYABLE DEEP SCAN
    # =========================================================================
    print("\n================ 1. AP: FAST PAYMENTS (BY SUPPLIER, LAG ANOMALIES) ================")
    ap_inv = non_open[(non_open["Source"] == "Accounts Payable") & (non_open["Acc"] == "AP 001 Accounts payable") & (non_open["Credit"] > 0)].copy()
    ap_pay = non_open[(non_open["Source"] == "Cash Disbursements") & (non_open["Acc"] == "AP 001 Accounts payable") & (non_open["Debit"] > 0)].copy()

    def parse_ap(memo):
        if not isinstance(memo, str):
            return ("", "")
        m = re.search(r"(?:AP pymt\s*-\s*)?(.+?)\s+inv\s+([A-Za-z0-9\-]+)", memo, re.I)
        return (m.group(1).strip(), m.group(2).strip()) if m else ("", "")

    ap_inv[["Supplier", "InvRef"]] = ap_inv["Memo"].apply(lambda s: pd.Series(parse_ap(s)))
    ap_pay[["Supplier", "InvRef"]] = ap_pay["Memo"].apply(lambda s: pd.Series(parse_ap(s)))
    ap_inv["InvKey"] = np.where(ap_inv["InvRef"] != "", ap_inv["InvRef"], ap_inv["Document number"])
    ap_pay["InvKey"] = ap_pay["InvRef"]

    # Check ALL AP credit memos / reversals too
    ap_rev = non_open[(non_open["Source"] == "Accounts Payable") & (non_open["Acc"] == "AP 001 Accounts payable") & (non_open["Debit"] > 0)].copy()
    print(f"AP reversals/debits (voids/credit notes): {len(ap_rev)} lines")
    if len(ap_rev) > 0:
        for _, r in ap_rev.head(15).iterrows():
            print(f"  AP-REV: {r['Entry number']} {r['Posting date']} {r['Document number']} ${r['Debit']:,.2f} | {r['Memo']} | Prep:{r['Preparer']} Appr:{r['Approver']}")

    # Merge AP invoices & payments
    inv_g = ap_inv.groupby(["Supplier", "InvKey"], as_index=False).agg(
        inv_date=("Date", "min"),
        inv_amt=("Credit", "sum"),
        inv_cnt=("Entry number", "count"),
        inv_entries=("Entry number", list),
        preps=("Preparer", lambda s: list(set(s))),
        apprs=("Approver", lambda s: list(set(s))),
    )
    pay_g = ap_pay.groupby(["Supplier", "InvKey"], as_index=False).agg(
        pay_date=("Date", "min"),
        pay_dates=("Date", lambda s: [str(x.date()) for x in sorted(s)]),
        pay_amt=("Debit", "sum"),
        pay_cnt=("Entry number", "count"),
        pay_entries=("Entry number", list),
    )
    m_ap = pd.merge(inv_g, pay_g, on=["Supplier", "InvKey"], how="outer")
    m_ap["Lag"] = (m_ap["pay_date"] - m_ap["inv_date"]).dt.days

    # Check ALL disclosed suppliers
    disclosed_sups = set(disclosures["Supplier"].dropna().astype(str))
    print("\nDisclosed suppliers in disclosures/all.csv:", sorted(disclosed_sups - {"-"}))

    # Suppliers with fast payments (lag <= 9d) — compare count, lag variance, total spend, disclosed status
    matched = m_ap.dropna(subset=["Lag"]).copy()
    sup_lag = matched.groupby("Supplier").agg(
        n=("InvKey", "count"),
        total=("pay_amt", "sum"),
        med_lag=("Lag", "median"),
        min_lag=("Lag", "min"),
        max_lag=("Lag", "max"),
        std_lag=("Lag", "std"),
        le7=("Lag", lambda s: (s <= 7).sum()),
        le3=("Lag", lambda s: (s <= 3).sum()),
        first_date=("inv_date", "min"),
        last_date=("inv_date", "max"),
        sample_entry=("inv_entries", lambda s: s.iloc[0][0] if isinstance(s.iloc[0], list) else ""),
    ).reset_index()

    print("\n--- Suppliers with VERY fast payments (lag <= 3 days) ---")
    vfast = sup_lag[sup_lag["le3"] > 0].sort_values(["le3", "total"], ascending=False)
    for _, r in vfast.head(25).iterrows():
        disc = " [DISCLOSED]" if r["Supplier"] in disclosed_sups else ""
        print(f"  {r['Supplier']:42s} | n={r['n']:3d} | <=3d:{r['le3']:2d} | <=7d:{r['le7']:3d} | med={r['med_lag']:4.1f}d (min={r['min_lag']:.0f}, max={r['max_lag']:.0f}) | ${r['total']:12,.2f} | sample={r['sample_entry']}{disc}")

    print("\n--- Suppliers with HIGH lag spread (mix of fast <=8d and normal >=25d) ---")
    mixed = sup_lag[(sup_lag["le7"] > 0) & (sup_lag["max_lag"] >= 25)].sort_values("le7", ascending=False)
    for _, r in mixed.head(20).iterrows():
        disc = " [DISCLOSED]" if r["Supplier"] in disclosed_sups else ""
        print(f"  {r['Supplier']:42s} | n={r['n']:3d} | <=7d:{r['le7']:2d} | med={r['med_lag']:4.1f}d (min={r['min_lag']:.0f}, max={r['max_lag']:.0f}) | ${r['total']:12,.2f} | sample={r['sample_entry']}{disc}")

    print("\n--- Suppliers whose median lag <= 10d (ALL of them, even n < 3) ---")
    for _, r in sup_lag[sup_lag["med_lag"] <= 10].sort_values(["med_lag", "n"]).iterrows():
        disc = " [DISCLOSED]" if r["Supplier"] in disclosed_sups else ""
        print(f"  {r['Supplier']:42s} | n={r['n']:3d} | med={r['med_lag']:4.1f}d (min={r['min_lag']:.0f}, max={r['max_lag']:.0f}) | {str(r['first_date'].date())}..{str(r['last_date'].date())} | ${r['total']:12,.2f} | sample={r['sample_entry']}{disc}")

    # =========================================================================
    # P2: DUPLICATE PAYMENTS & UNMATCHED PAYMENTS
    # =========================================================================
    print("\n================ 2. AP: DUPLICATE PAYMENTS & SAME-AMOUNT PAYMENTS ================")
    dup_pay = m_ap[m_ap["pay_cnt"] > 1].copy()
    print(f"Exact same (Supplier, InvKey) paid >1x: {len(dup_pay)}")
    for _, r in dup_pay.iterrows():
        print(f"  DUP-INV: {r['Supplier']:38s} | {r['InvKey']:12s} | inv_cnt={r['inv_cnt']} pay_cnt={r['pay_cnt']} | amt=${r['pay_amt']:,.2f} | inv_entries={r['inv_entries']} | pay_entries={r['pay_entries']} | pay_dates={r['pay_dates']}")

    # Check payments with NO matching invoice in 2025 (could be opening_items, or fraudulent direct payment!)
    open_refs = set(opening["Document number"].astype(str)) if "Document number" in opening.columns else set()
    pay_no_inv = m_ap[m_ap["inv_cnt"].isna()].copy()
    print(f"\nPayments without 2025 AP invoice (before filtering opening items): {len(pay_no_inv)}")
    # Check opening_items columns
    print("opening_items cols:", list(opening.columns))
    if len(opening.columns) > 0:
        open_all_str = set(opening.astype(str).values.ravel())
        pay_no_inv_not_open = pay_no_inv[~pay_no_inv["InvKey"].isin(open_all_str)]
        print(f"Payments without 2025 AP invoice AND not in opening_items: {len(pay_no_inv_not_open)}")
        for _, r in pay_no_inv_not_open.head(15).iterrows():
            print(f"  ORPHAN-PAY: {r['Supplier']} | {r['InvKey']} | ${r['pay_amt']:,.2f} | {r['pay_entries']} | {r['pay_dates']}")

    # Same (Supplier, exact Amount) paid multiple times within 21 days (different invoice numbers?!)
    ap_pay_s = ap_pay[ap_pay["Supplier"] != ""].sort_values(["Supplier", "Debit", "Date"]).copy()
    ap_pay_s["prev_date"] = ap_pay_s.groupby(["Supplier", "Debit"])["Date"].shift(1)
    ap_pay_s["prev_inv"] = ap_pay_s.groupby(["Supplier", "Debit"])["InvKey"].shift(1)
    ap_pay_s["prev_entry"] = ap_pay_s.groupby(["Supplier", "Debit"])["Entry number"].shift(1)
    ap_pay_s["gap_d"] = (ap_pay_s["Date"] - ap_pay_s["prev_date"]).dt.days
    near_dups = ap_pay_s[(ap_pay_s["gap_d"] <= 21) & (ap_pay_s["InvKey"] != ap_pay_s["prev_inv"])]
    print(f"\nSame Supplier + EXACT same Amount paid <=21d apart with DIFFERENT InvRef: {len(near_dups)}")
    for _, r in near_dups.head(20).iterrows():
        print(f"  NEAR-DUP: {r['Supplier']:35s} | ${r['Debit']:10,.2f} | {r['prev_inv']} ({str(r['prev_date'].date())}, {r['prev_entry']}) -> {r['InvKey']} ({str(r['Date'].date())}, {r['Entry number']}) | gap={r['gap_d']:.0f}d")

    # =========================================================================
    # P6: SPLIT PURCHASES UNDER APPROVAL THRESHOLD ($10k, $50k, $250k)
    # =========================================================================
    print("\n================ 3. SPLIT PURCHASES (SAME SUPPLIER, SAME WEEK, JUST UNDER THRESHOLD) ================")
    for thresh, lo, name in [(10000, 7500, "$10k"), (50000, 38000, "$50k"), (250000, 180000, "$250k")]:
        sub = ap_inv[(ap_inv["Credit"] >= lo) & (ap_inv["Credit"] < thresh)].copy()
        sub["YW"] = sub["Date"].dt.strftime("%Y-W%U")
        wk = sub.groupby(["Supplier", "YW"]).agg(
            cnt=("Entry number", "count"),
            tot=("Credit", "sum"),
            amts=("Credit", list),
            entries=("Entry number", list),
        ).reset_index()
        splits = wk[wk["cnt"] >= 2].sort_values(["cnt", "tot"], ascending=False)
        print(f"\nThreshold {name} ({lo}..<{thresh}): {len(splits)} supplier-weeks with >=2 invoices")
        for _, r in splits.head(12).iterrows():
            print(f"  SPLIT-{name}: {r['Supplier']:38s} | {r['YW']} | cnt={r['cnt']} | tot=${r['tot']:,.2f} | amts={[round(x,2) for x in r['amts']]} | {r['entries']}")

    # Also check AP invoices with suppliers NOT in supplier-list.csv!
    known_sups = set(suppliers["Name"].astype(str))
    unknown_sup_invs = ap_inv[(ap_inv["Supplier"] != "") & (~ap_inv["Supplier"].isin(known_sups))]
    print(f"\nAP invoices to suppliers NOT in company/supplier-list.csv: {len(unknown_sup_invs)}")
    if len(unknown_sup_invs) > 0:
        print(unknown_sup_invs.groupby("Supplier").agg(cnt=("Entry number", "count"), tot=("Credit", "sum"), sample=("Entry number", "first")))

    # =========================================================================
    # P7: PRICE / AMOUNT DRIFT PER SUPPLIER OVER TIME
    # =========================================================================
    print("\n================ 4. SUPPLIER PRICE / INVOICE AMOUNT DRIFT OVER 2025 ================")
    ap_inv["MonthNum"] = (ap_inv["Date"].dt.year - 2025) * 12 + ap_inv["Date"].dt.month
    drift_rows = []
    for sup, g in ap_inv[ap_inv["Supplier"] != ""].groupby("Supplier"):
        if len(g) >= 8:
            early = g[g["MonthNum"] <= 4]["Credit"]
            late = g[g["MonthNum"] >= 9]["Credit"]
            if len(early) >= 3 and len(late) >= 3:
                corr = g["MonthNum"].corr(g["Credit"])
                ratio = late.median() / max(1.0, early.median())
                if corr > 0.55 and ratio > 1.25:
                    drift_rows.append((sup, len(g), corr, early.median(), late.median(), ratio, g["Credit"].sum(), g["Entry number"].iloc[-1]))
    drift_rows.sort(key=lambda x: -x[2])
    for x in drift_rows[:12]:
        print(f"  DRIFT: {x[0]:40s} | n={x[1]:3d} | corr={x[2]:.3f} | early_med=${x[3]:,.0f} -> late_med=${x[4]:,.0f} ({x[5]:.2f}x) | tot=${x[6]:,.0f} | sample={x[7]}")

    # =========================================================================
    # P3: EXPENSE CLAIMS DEEP SCAN
    # =========================================================================
    print("\n================ 5. EXPENSE CLAIMS DEEP SCAN ================")
    exp = non_open[(non_open["Source"] == "Expense Claims") & (non_open["Debit"] > 0)].copy()
    exp_e = exp.groupby(["Entry number", "Date", "Document number", "Memo", "Preparer", "Preparer ID", "Approver", "Approver ID"], as_index=False)["Debit"].sum()
    exp_p = exp_e.groupby(["Preparer", "Preparer ID"]).agg(
        n=("Entry number", "count"),
        tot=("Debit", "sum"),
        mean=("Debit", "mean"),
        med=("Debit", "median"),
        near500=("Debit", lambda s: ((s >= 450) & (s < 500)).sum()),
        over500=("Debit", lambda s: (s >= 500).sum()),
        sample_near=("Entry number", lambda s: s.iloc[0]),
    ).reset_index()
    exp_p["pct_near500"] = exp_p["near500"] / exp_p["n"]
    print("Top by count in [$450, $499.99]:")
    for _, r in exp_p.sort_values("near500", ascending=False).head(10).iterrows():
        info = emp_by_pid.get(r["Preparer ID"], {})
        print(f"  {r['Preparer']:25s} ({r['Preparer ID']}, {info.get('Title','')}, {info.get('Department','')}) | n={r['n']:3d} | $450-499:{r['near500']:2d} ({r['pct_near500']*100:4.1f}%) | >=$500:{r['over500']:2d} | tot=${r['tot']:,.2f}")

    # Check duplicate exact amounts by same claimant within 30 days
    exp_s = exp_e.sort_values(["Preparer ID", "Debit", "Date"])
    exp_s["prev_d"] = exp_s.groupby(["Preparer ID", "Debit"])["Date"].shift(1)
    exp_s["prev_e"] = exp_s.groupby(["Preparer ID", "Debit"])["Entry number"].shift(1)
    exp_s["gap"] = (exp_s["Date"] - exp_s["prev_d"]).dt.days
    exp_dups = exp_s[exp_s["gap"] <= 30]
    print(f"\nDuplicate exact expense amounts by same person <=30d apart: {len(exp_dups)}")
    if len(exp_dups) > 0:
        print(exp_dups.groupby(["Preparer", "Preparer ID"]).size().sort_values(ascending=False).head(10))
        for _, r in exp_dups.head(15).iterrows():
            print(f"  EXP-DUP: {r['Preparer']} ({r['Preparer ID']}) | ${r['Debit']:.2f} | {r['prev_e']} ({str(r['prev_d'].date())}) & {r['Entry number']} ({str(r['Date'].date())}) | {r['Memo']}")

    # Check expense claims where single approver approved >= $500 or self-approved
    print("\nExpense claims self-approved:")
    for _, r in exp_e[exp_e["Preparer ID"] == exp_e["Approver ID"]].iterrows():
        print(f"  EXP-SELF: {r['Entry number']} {str(r['Date'].date())} {r['Preparer']} ({r['Preparer ID']}) ${r['Debit']:.2f} | {r['Memo']}")

    # Check expense claims by category & peer z-score (e.g., high mean or high total within role)
    exp_e["Title"] = exp_e["Preparer ID"].map(lambda x: emp_by_pid.get(x, {}).get("Title", ""))
    exp_p["Title"] = exp_p["Preparer ID"].map(lambda x: emp_by_pid.get(x, {}).get("Title", ""))
    title_med = exp_p.groupby("Title")["tot"].transform("median")
    exp_p["ratio_vs_title_med"] = exp_p["tot"] / title_med.replace(0, np.nan)
    print("\nTop Expense Claimants vs Peer Title Median:")
    for _, r in exp_p.sort_values("ratio_vs_title_med", ascending=False).head(10).iterrows():
        print(f"  {r['Preparer']:25s} ({r['Preparer ID']}, {r['Title']:25s}) | n={r['n']:3d} | tot=${r['tot']:9,.2f} | {r['ratio_vs_title_med']:5.2f}x title median")

    # =========================================================================
    # P5: PAYROLL DEEP SCAN (GHOST EMPLOYEES, LEAVERS, JOINERS, ANOMALOUS PAY)
    # =========================================================================
    print("\n================ 6. PAYROLL DEEP SCAN ================")
    pay = non_open[(non_open["Source"] == "Payroll") & (non_open["Acc"] == "WAGES 001 Wages and salaries")].copy()
    pay["EmpNo"] = pay["Memo"].str.extract(r"employee\s+(\d+)", expand=False)
    pe = pay.groupby("EmpNo").agg(
        months=("YM", "nunique"),
        first_m=("YM", "min"),
        last_m=("YM", "max"),
        min_w=("Debit", "min"),
        med_w=("Debit", "median"),
        max_w=("Debit", "max"),
        tot_w=("Debit", "sum"),
        entries=("Entry number", list),
    ).reset_index()
    pe["Name"] = pe["EmpNo"].map(lambda x: emp_by_no.get(x, {}).get("Name", "UNKNOWN"))
    pe["PID"] = pe["EmpNo"].map(lambda x: emp_by_no.get(x, {}).get("Person ID", "UNKNOWN"))
    pe["Title"] = pe["EmpNo"].map(lambda x: emp_by_no.get(x, {}).get("Title", "UNKNOWN"))
    pe["Dept"] = pe["EmpNo"].map(lambda x: emp_by_no.get(x, {}).get("Department", "UNKNOWN"))
    pe["Mgr"] = pe["EmpNo"].map(lambda x: emp_by_no.get(x, {}).get("Manager", ""))

    # Employees in staff-directory who NEVER appear in payroll, or who started mid-year / left mid-year
    print(f"Unique employees paid in payroll: {len(pe)} | Staff directory rows: {len(staff)}")
    unpaid = set(staff["Employee no"].astype(str)) - set(pe["EmpNo"])
    print(f"In staff-directory but NEVER in payroll: {len(unpaid)}")
    # Employees paid for unusual month sets (started after 2025-01, or stopped and restarted, or huge wage jump)
    pe["wage_ratio"] = pe["max_w"] / pe["med_w"].replace(0, np.nan)
    print("\nEmployees who STARTED after 2025-01:")
    for _, r in pe[pe["first_m"] > "2025-01"].sort_values("first_m").iterrows():
        print(f"  JOINER: {r['EmpNo']} {r['Name']:25s} ({r['PID']}, {r['Title']}, {r['Dept']}, mgr={r['Mgr']}) | {r['first_m']}..{r['last_m']} ({r['months']}m) | med=${r['med_w']:,.2f} | sample={r['entries'][0]}")
    print("\nEmployees with BIG wage jump (max_w / med_w > 1.5, excluding Sales commissions):")
    for _, r in pe[(pe["wage_ratio"] > 1.5) & (pe["Dept"] != "Sales")].sort_values("wage_ratio", ascending=False).head(15).iterrows():
        print(f"  WAGE-JUMP: {r['EmpNo']} {r['Name']:25s} ({r['PID']}, {r['Title']}, {r['Dept']}) | med=${r['med_w']:,.2f} max=${r['max_w']:,.2f} ({r['wage_ratio']:.2f}x) | sample={r['entries'][-1]}")
    # Check duplicate payroll in same month for same employee!
    dup_pay_m = pay.groupby(["EmpNo", "YM"]).size()
    dup_pay_m = dup_pay_m[dup_pay_m > 1]
    print(f"\nEmployees paid >1x in the SAME month: {len(dup_pay_m)}")
    if len(dup_pay_m) > 0:
        print(dup_pay_m.head(20))

    # =========================================================================
    # P8 & P12: REVENUE CUTOFF, CREDIT NOTES, SALES REPS, ROUND-TRIPPING
    # =========================================================================
    print("\n================ 7. REVENUE, CREDIT NOTES & ROUND-TRIPPING ================")
    rev = non_open[non_open["Acc"].str.contains("REVENUE", case=False)].copy()
    rev["SR"] = rev["Memo"].str.extract(r"SR\s+(\d+)", expand=False)
    rev["Cust"] = rev["Memo"].str.extract(r"^(.+?)\s+(?:inv|credit note)\s+", expand=False)

    # Check credit notes across ALL months by customer & month
    cns = rev[rev["Debit"] > 0].copy()
    print(f"Total revenue debit/credit-note lines: {len(cns)} (${cns['Debit'].sum():,.2f})")
    print("Revenue debits by month:")
    print(cns.groupby("YM").agg(cnt=("Entry number", "count"), tot=("Debit", "sum")))
    print("\nTop 15 largest revenue debits/reversals across ALL months:")
    for _, r in cns.sort_values("Debit", ascending=False).head(15).iterrows():
        print(f"  REV-DR: {r['Entry number']} {r['Posting date']} {r['Document number']} ${r['Debit']:10,.2f} | {r['Memo']} | Prep:{r['Preparer']} Appr:{r['Approver']}")

    # Check Sales Rep monthly pattern (especially Q4 / Dec spike vs rest of year!)
    rev_cr = rev[rev["Credit"] > 0].copy()
    sr_m = rev_cr.groupby(["SR", "YM"])["Credit"].sum().unstack(fill_value=0)
    if len(sr_m) > 0:
        sr_m["avg_jan_nov"] = sr_m[[c for c in sr_m.columns if c.startswith("2025-") and c != "2025-12"]].mean(axis=1)
        sr_m["dec_ratio"] = sr_m.get("2025-12", 0) / sr_m["avg_jan_nov"].replace(0, np.nan)
        sr_m["jan26_ratio"] = sr_m.get("2026-01", 0) / sr_m["avg_jan_nov"].replace(0, np.nan)
        print("\nSales Reps (SR) Dec 2025 & Jan 2026 vs Jan-Nov avg:")
        for sr, r in sr_m.sort_values("dec_ratio", ascending=False).iterrows():
            info = emp_by_no.get(str(sr), {})
            print(f"  SR {sr} ({info.get('Name','?')}, {info.get('Person ID','?')}) | avg_1-11=${r['avg_jan_nov']:10,.0f} | Dec=${r.get('2025-12',0):10,.0f} ({r['dec_ratio']:.2f}x) | Jan26=${r.get('2026-01',0):10,.0f} ({r['jan26_ratio']:.2f}x)")

    # Customer / Supplier overlap check (round-tripping!)
    sup_names = set(suppliers["Name"].str.lower())
    cust_names = set(customers["Name"].str.lower())
    overlap = sup_names & cust_names
    print(f"\nExact Customer/Supplier name overlap: {overlap}")

    # Check customers with AR invoices that were NEVER paid (or huge unpaid AR balance!)
    ar = non_open[non_open["Acc"] == "AR 001 Accounts receivable"].copy()
    ar["Cust"] = ar["Memo"].str.extract(r"(?:AR rcpt\s*-\s*)?(.+?)\s+(?:inv|credit note|pymt|rcpt)\s+", expand=False)
    ar_c = ar.groupby("Cust").agg(dr=("Debit", "sum"), cr=("Credit", "sum"), n_dr=("Debit", lambda s: (s > 0).sum()), n_cr=("Credit", lambda s: (s > 0).sum())).reset_index()
    ar_c["net_unpaid"] = ar_c["dr"] - ar_c["cr"]
    ar_c["paid_pct"] = ar_c["cr"] / ar_c["dr"].replace(0, np.nan)
    print("\nTop 15 Customers by Unpaid AR (net_unpaid):")
    for _, r in ar_c.sort_values("net_unpaid", ascending=False).head(15).iterrows():
        print(f"  AR-UNPAID: {str(r['Cust']):40s} | billed=${r['dr']:11,.2f} ({r['n_dr']}) | paid/cr=${r['cr']:11,.2f} ({r['n_cr']}) | unpaid=${r['net_unpaid']:11,.2f} ({r['paid_pct']*100:4.1f}% paid)")

    # =========================================================================
    # P9, P10, P11, P13: INVENTORY, FIXED ASSETS, GENERAL JOURNAL, SELF-APPROVALS
    # =========================================================================
    print("\n================ 8. INVENTORY ADJUSTMENTS & SCRAP / WRITE-OFFS ================")
    inv_adj = non_open[(non_open["Acc"].str.contains("INVENTORY")) & (non_open["Source"] == "Inventory") & (~non_open["Memo"].str.contains("COGS|Receipt|Sale|Issue|Production", case=False, na=False))].copy()
    print("Inventory Source memo prefixes:")
    inv_src = non_open[non_open["Source"] == "Inventory"].copy()
    inv_src["MemoPrefix"] = inv_src["Memo"].str.split().str[:3].str.join(" ")
    print(inv_src.groupby("MemoPrefix").agg(entries=("Entry number", "nunique"), debits=("Debit", "sum"), credits=("Credit", "sum")))

    # Print all Stock count adjustment entries
    sc = non_open[non_open["Memo"].str.contains("Stock count|write|scrap|shrink|obsol", case=False, na=False)]
    sc_e = sc.groupby(["Entry number", "Posting date", "Document number", "Memo", "Preparer", "Preparer ID", "Approver", "Approver ID"], as_index=False)[["Debit", "Credit"]].sum()
    print(f"\nAll Stock count / write-off / scrap entries ({len(sc_e)}):")
    for _, r in sc_e.sort_values("Debit", ascending=False).iterrows():
        print(f"  {r['Entry number']} {r['Posting date']} {r['Document number']:20s} D=${r['Debit']:10,.2f} | {r['Memo']} | Prep:{r['Preparer']} Appr:{r['Approver']}")

    print("\n================ 9. FIXED ASSET ADDITIONS & IMPROPER CAPITALIZATION ================")
    fa = non_open[(non_open["Acc"].str.contains("FIXED ASSET|BUILDING")) & (non_open["Debit"] > 0)].copy()
    print(f"Total Fixed Asset / Building debit lines: {len(fa)} (${fa['Debit'].sum():,.2f})")
    fa["Sup"] = fa["Memo"].apply(lambda s: parse_ap(s)[0])
    # Map supplier category from supplier-list.csv!
    sup_cat = suppliers.set_index("Name")["Category"].to_dict()
    fa["SupCat"] = fa["Sup"].map(lambda x: sup_cat.get(x, "N/A"))
    print("Fixed Asset debits by Supplier Category:")
    print(fa.groupby(["SupCat", "Sup"]).agg(cnt=("Entry number", "count"), tot=("Debit", "sum"), min_d=("Debit", "min"), max_d=("Debit", "max"), sample=("Entry number", "first")).sort_values("tot", ascending=False).head(25))

    print("\n================ 10. SELF-APPROVALS OUTSIDE DELEGATION WINDOWS ================")
    delegations["Valid from"] = pd.to_datetime(delegations["Valid from"])
    delegations["Valid to"] = pd.to_datetime(delegations["Valid to"])
    self_e = non_open[(non_open["Preparer ID"] != "") & (non_open["Preparer ID"] == non_open["Approver ID"])].copy()
    self_u = self_e.groupby(["Entry number", "Date", "Posting date", "Source", "Document number", "Memo", "Preparer", "Preparer ID"], as_index=False)["Debit"].sum()
    out_of_deleg = []
    for _, r in self_u.iterrows():
        pid = r["Preparer ID"]
        dt = r["Date"]
        # Check if any delegation TO pid covers dt
        d_match = delegations[delegations["To"].str.contains(pid, na=False) & (delegations["Valid from"] <= dt) & (delegations["Valid to"] >= dt)]
        if len(d_match) == 0:
            out_of_deleg.append(r)
    print(f"Self-approved entries TOTAL: {len(self_u)} | OUTSIDE delegation window: {len(out_of_deleg)}")
    for r in out_of_deleg[:25]:
        print(f"  UNDELEG-SELF: {r['Entry number']} {r['Posting date']} {r['Source']:15s} ${r['Debit']:10,.2f} | {r['Preparer']} ({r['Preparer ID']}) | {r['Memo']}")

    print("\n================ 11. MANUAL GENERAL / TREASURY / BANK / PROPERTY JOURNALS ================")
    for src in ["General", "Treasury", "Property", "Bank"]:
        sub = non_open[(non_open["Source"] == src) & (non_open["Preparer"] != "SYSTEM")].copy()
        sub["MemoPrefix"] = sub["Memo"].str.split().str[:4].str.join(" ")
        print(f"\n--- Source={src} (human lines={len(sub)}, entries={sub['Entry number'].nunique()}) ---")
        g = sub.groupby("MemoPrefix").agg(entries=("Entry number", "nunique"), tot=("Debit", "sum"), sample=("Entry number", "first")).sort_values("tot", ascending=False)
        for mp, r in g.head(15).iterrows():
            print(f"  {r['entries']:4d} entries | ${r['tot']:12,.2f} | {r['sample']} | {mp}")


if __name__ == "__main__":
    main()
