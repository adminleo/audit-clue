"""
Targeted zero-unit deep dive into all candidate fraud clusters in Anron Manufacturing (Practice)
to narrow down the exact 6 schemes before spending minimal PBC units.
"""

from __future__ import annotations

import collections
import io
import re
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd

from _paths import REPO_ROOT as ROOT, get_data_dir, get_cache_dir
LEDGER_PATH = get_data_dir() / "ledger.csv.gz"
ZIP_PATH = get_data_dir() / "records.zip"


def read_records_csv(z: zipfile.ZipFile, member: str) -> pd.DataFrame:
    raw = z.read(member).decode("utf-8", errors="replace")
    lines = raw.splitlines()
    start = 0
    for i, ln in enumerate(lines):
        if ln.strip() == "":
            start = i + 1
            break
    return pd.read_csv(io.StringIO("\n".join(lines[start:])))


def main():
    df = pd.read_csv(LEDGER_PATH, dtype=str, low_memory=False)
    df["Debit"] = pd.to_numeric(df["Debit"], errors="coerce").fillna(0.0)
    df["Credit"] = pd.to_numeric(df["Credit"], errors="coerce").fillna(0.0)
    df["Date"] = pd.to_datetime(df["Posting date"], format="%m/%d/%Y", errors="coerce")
    df["YM"] = df["Date"].dt.strftime("%Y-%m")
    df["Acc"] = df["Account"].str.replace(r"^Source account\s+", "", regex=True)
    non_open = df[df["Entry number"] != "GJ-2025-0000001"].copy()

    with zipfile.ZipFile(ZIP_PATH) as z:
        staff = read_records_csv(z, "company/staff-directory.csv")
        suppliers = read_records_csv(z, "company/supplier-list.csv")
        disclosures = read_records_csv(z, "disclosures/all.csv")
        items = read_records_csv(z, "item_master/list.csv")

    emp_by_no = staff.set_index(staff["Employee no"].astype(str)).to_dict("index")

    # 1. ALL suffix/prefix duplicate AP invoices (same Supplier, exact same amount, diff inv ref)
    print("================ 1. AP DUPLICATE-SUFFIX PATTERN BY SUPPLIER & PREPARER ================")
    ap_inv = non_open[(non_open["Source"] == "Accounts Payable") & (non_open["Acc"] == "AP 001 Accounts payable") & (non_open["Credit"] > 0)].copy()
    ap_pay = non_open[(non_open["Source"] == "Cash Disbursements") & (non_open["Acc"] == "AP 001 Accounts payable") & (non_open["Debit"] > 0)].copy()

    def parse_ap(memo):
        m = re.search(r"(?:AP pymt\s*-\s*)?(.+?)\s+inv\s+([A-Za-z0-9\-]+)", str(memo), re.I)
        return (m.group(1).strip(), m.group(2).strip()) if m else ("", "")

    ap_inv[["Supplier", "InvRef"]] = ap_inv["Memo"].apply(lambda s: pd.Series(parse_ap(s)))
    ap_pay[["Supplier", "InvRef"]] = ap_pay["Memo"].apply(lambda s: pd.Series(parse_ap(s)))

    # Normalize invoice ref by stripping -A, -1, -2, R, R-, CR-, /1 etc.
    def norm_inv(s):
        s = str(s).strip()
        s = re.sub(r"^(CR-|R-|DUP-)", "", s)
        s = re.sub(r"(-A|-1|-2|R)$", "", s)
        return s

    ap_inv["NormInv"] = ap_inv["InvRef"].apply(norm_inv)
    g_norm = ap_inv.groupby(["Supplier", "NormInv"]).agg(
        cnt=("Entry number", "count"),
        refs=("InvRef", list),
        amts=("Credit", list),
        entries=("Entry number", list),
        preps=("Preparer", list),
        apprs=("Approver", list),
        dates=("Posting date", list),
    ).reset_index()
    dup_norm = g_norm[g_norm["cnt"] > 1].copy()
    print(f"Total normalized duplicate invoice groups: {len(dup_norm)}")
    print("By Supplier:")
    print(dup_norm.groupby("Supplier").agg(groups=("cnt", "count"), preps=("preps", lambda s: collections.Counter(x for lst in s for x in lst).most_common(3))))
    print("\nSample normalized duplicate groups (showing ALL non-voided):")
    # Check which AP entries were voided
    ap_void_refs = set(non_open[(non_open["Source"] == "Accounts Payable") & (non_open["Debit"] > 0)]["Document number"])
    for _, r in dup_norm.iterrows():
        voided = any(ref in ap_void_refs for ref in r["refs"])
        if not voided:
            print(f"  {r['Supplier']:35s} | refs={r['refs']} | amts={r['amts']} | entries={r['entries']} | preps={r['preps']} | apprs={r['apprs']} | dates={r['dates']}")

    # Also check ALL 71 same-supplier same-amount payments <=21d apart grouped by supplier!
    ap_pay_s = ap_pay[ap_pay["Supplier"] != ""].sort_values(["Supplier", "Debit", "Date"]).copy()
    ap_pay_s["prev_d"] = ap_pay_s.groupby(["Supplier", "Debit"])["Date"].shift(1)
    ap_pay_s["prev_ref"] = ap_pay_s.groupby(["Supplier", "Debit"])["InvRef"].shift(1)
    ap_pay_s["gap"] = (ap_pay_s["Date"] - ap_pay_s["prev_d"]).dt.days
    nd = ap_pay_s[(ap_pay_s["gap"] <= 30) & (ap_pay_s["InvRef"] != ap_pay_s["prev_ref"])]
    print("\nSame Supplier + Exact Amount payments <=30d apart (diff InvRef) BY SUPPLIER:")
    print(nd.groupby("Supplier").agg(cnt=("Entry number", "count"), total=("Debit", "sum"), sample_refs=("InvRef", lambda s: list(s)[:4])))

    # 2. GENERAL JOURNAL WIRE PAYMENTS — ALL PAYEES!
    print("\n================ 2. ALL GENERAL JOURNAL WIRE PAYMENTS & MANUAL ACCRUALS ================")
    gen_w = non_open[(non_open["Source"] == "General") & (non_open["Memo"].str.contains("Wire payment", case=False, na=False)) & (non_open["Debit"] > 0)].copy()
    gen_w["Payee"] = gen_w["Memo"].str.replace(r"^Wire payment\s*-\s*", "", regex=True)
    # Show all distinct payees (excluding Federal/State tax)
    gw_agg = gen_w.groupby("Payee").agg(
        cnt=("Entry number", "count"),
        tot=("Debit", "sum"),
        min_a=("Debit", "min"),
        max_a=("Debit", "max"),
        preps=("Preparer", lambda s: dict(collections.Counter(s))),
        apprs=("Approver", lambda s: dict(collections.Counter(s))),
        accs=("Acc", lambda s: list(set(s))),
        sample=("Entry number", "first"),
    ).reset_index().sort_values("cnt", ascending=False)
    for _, r in gw_agg.iterrows():
        print(f"  WIRE: {r['Payee']:45s} | n={r['cnt']:2d} | ${r['tot']:11,.2f} (${r['min_a']:,.2f}..${r['max_a']:,.2f}) | acc={r['accs']} | prep={r['preps']} | appr={r['apprs']} | {r['sample']}")

    # Check ALL General journal entries that are NOT "Wire payment" and NOT "Accrual -" and NOT "Reversal of accrual"
    gen_other = non_open[(non_open["Source"] == "General") & (~non_open["Memo"].str.contains(r"^(?:Wire payment|Accrual|Reversal|Depreciation|Monthly|Payroll)", case=False, na=False)) & (non_open["Debit"] > 0)].copy()
    print(f"\nOther General journal entries (non-wire/accrual/depr): {gen_other['Entry number'].nunique()} entries")
    for _, r in gen_other.groupby(["Entry number", "Posting date", "Document number", "Memo", "Preparer", "Preparer ID", "Approver", "Approver ID"], as_index=False)["Debit"].sum().sort_values("Debit", ascending=False).head(30).iterrows():
        print(f"  GEN-OTH: {r['Entry number']} {r['Posting date']} ${r['Debit']:12,.2f} | {r['Memo'][:60]:60s} | Prep:{r['Preparer']} Appr:{r['Approver']}")

    # Check non-reversing accruals or unbalanced accruals by account / preparer!
    print("\n================ 3. ACCRUALS VS REVERSALS BY MONTH & PREPARER ================")
    accr = non_open[(non_open["Source"] == "General") & (non_open["Memo"].str.contains("Accrual", case=False, na=False))].copy()
    accr_acc = accr[accr["Acc"] == "ACCRUED 001 Accrued expenses"]
    print("ACCRUED 001 monthly net (Credit=accrued, Debit=reversed):")
    print(accr_acc.groupby("YM").agg(dr=("Debit", "sum"), cr=("Credit", "sum"), n_dr=("Debit", lambda s: (s > 0).sum()), n_cr=("Credit", lambda s: (s > 0).sum())))
    print("ACCRUED 001 by Preparer:")
    print(accr_acc.groupby(["Preparer", "Preparer ID"]).agg(dr=("Debit", "sum"), cr=("Credit", "sum"), net=("Credit", lambda s: s.sum())))

    # 3. PAYROLL: ALL EMPLOYEES VS PEER TITLE MEDIAN SALARY + LEAVERS/JOINERS
    print("\n================ 4. PAYROLL: SALARY OUTLIERS VS PEER TITLE MEDIAN ================")
    pay = non_open[(non_open["Source"] == "Payroll") & (non_open["Acc"] == "WAGES 001 Wages and salaries")].copy()
    pay["EmpNo"] = pay["Memo"].str.extract(r"employee\s+(\d+)", expand=False)
    pe = pay.groupby("EmpNo").agg(
        months=("YM", "nunique"),
        first_m=("YM", "min"),
        last_m=("YM", "max"),
        med_w=("Debit", "median"),
        max_w=("Debit", "max"),
        tot_w=("Debit", "sum"),
        sample=("Entry number", "first"),
        sample_last=("Entry number", "last"),
    ).reset_index()
    pe["Name"] = pe["EmpNo"].map(lambda x: emp_by_no.get(x, {}).get("Name", ""))
    pe["PID"] = pe["EmpNo"].map(lambda x: emp_by_no.get(x, {}).get("Person ID", ""))
    pe["Title"] = pe["EmpNo"].map(lambda x: emp_by_no.get(x, {}).get("Title", ""))
    pe["Dept"] = pe["EmpNo"].map(lambda x: emp_by_no.get(x, {}).get("Department", ""))
    pe["Mgr"] = pe["EmpNo"].map(lambda x: emp_by_no.get(x, {}).get("Manager", ""))
    pe["title_med"] = pe.groupby("Title")["med_w"].transform("median")
    pe["ratio"] = pe["med_w"] / pe["title_med"]
    print("Top 20 highest salary vs peer Title median:")
    for _, r in pe.sort_values("ratio", ascending=False).head(20).iterrows():
        print(f"  {r['EmpNo']} {r['Name']:25s} ({r['PID']}, {r['Title']:28s}, mgr={r['Mgr']}) | {r['first_m']}..{r['last_m']} ({r['months']:2d}m) | med=${r['med_w']:8,.2f} vs peer=${r['title_med']:8,.2f} ({r['ratio']:.2f}x) | {r['sample']}")

    # Check if any employee has unusual gaps in payroll months (e.g. skipped a month or paid after leaving!)
    all_months = sorted(pay["YM"].unique())
    m_idx = {m: i for i, m in enumerate(all_months)}
    print("\nEmployees with GAPS in payroll months:")
    for emp_no, g in pay.groupby("EmpNo"):
        ms = sorted(g["YM"].unique())
        span = m_idx[ms[-1]] - m_idx[ms[0]] + 1
        if span != len(ms):
            info = emp_by_no.get(emp_no, {})
            print(f"  GAP: {emp_no} {info.get('Name')} ({info.get('Person ID')}) months={ms}")

    # 4. CASH RECEIPTS & REVENUE CUTOFF / BILL-AND-HOLD / UNPAID CUSTOMERS
    print("\n================ 5. CASH RECEIPTS FORMAT & TRUE UNPAID AR ================")
    cr = non_open[non_open["Source"] == "Cash Receipts"]
    print("Sample Cash Receipts memos:")
    for m in cr["Memo"].head(8).tolist():
        print("  ", m)
    # Match Sales invoices to Cash Receipts by Document number / INV-xxxxx!
    sales_ar = non_open[(non_open["Source"] == "Sales") & (non_open["Acc"] == "AR 001 Accounts receivable") & (non_open["Debit"] > 0)].copy()
    sales_ar["InvNo"] = sales_ar["Document number"]
    sales_ar["Cust"] = sales_ar["Memo"].str.extract(r"^(.+?)\s+inv\s+", expand=False)
    sales_ar["SR"] = sales_ar["Memo"].str.extract(r"SR\s+(\d+)", expand=False)

    cr_ar = non_open[(non_open["Source"] == "Cash Receipts") & (non_open["Acc"] == "AR 001 Accounts receivable") & (non_open["Credit"] > 0)].copy()
    cr_ar["InvNo"] = cr_ar["Memo"].str.extract(r"(INV-\d+)", expand=False)
    paid_invs = set(cr_ar["InvNo"].dropna())

    cn_ar = non_open[(non_open["Source"] == "Sales") & (non_open["Acc"] == "AR 001 Accounts receivable") & (non_open["Credit"] > 0)].copy()
    print(f"Sales AR invoices: {len(sales_ar)} | Matched paid InvNo in Cash Receipts: {sales_ar['InvNo'].isin(paid_invs).sum()}")

    # Check unpaid invoices from Jan–Nov 2025 (overdue by year-end!)
    old_unpaid = sales_ar[(sales_ar["Date"] <= "2025-11-30") & (~sales_ar["InvNo"].isin(paid_invs))].copy()
    print(f"Sales invoices <= 2025-11-30 with NO Cash Receipt by 2026-01-30: {len(old_unpaid)} (${old_unpaid['Debit'].sum():,.2f})")
    print("Top customers with old unpaid invoices (<=2025-11-30):")
    print(old_unpaid.groupby("Cust").agg(cnt=("Entry number", "count"), tot=("Debit", "sum"), srs=("SR", lambda s: list(set(s))), sample=("Entry number", "first")).sort_values("tot", ascending=False).head(15))

    # Check Dec 2025 sales invoices that were NEVER paid OR reversed in Jan 2026, grouped by SR & Customer!
    dec_sales = sales_ar[sales_ar["YM"] == "2025-12"].copy()
    dec_sales["is_paid"] = dec_sales["InvNo"].isin(paid_invs)
    dec_sales["Day"] = dec_sales["Date"].dt.day
    print("\nDec 2025 Sales Invoices in last 5 days (Dec 27-31) by Sales Rep:")
    late_dec = dec_sales[dec_sales["Day"] >= 26]
    print(late_dec.groupby("SR").agg(cnt=("Entry number", "count"), tot=("Debit", "sum"), paid=("is_paid", "sum"), sample=("Entry number", "first")).sort_values("tot", ascending=False))

    # Check COGS vs Sales Revenue ratio by entry/date (sales booked with NO COGS / NO shipment?!)
    print("\n================ 6. SALES WITHOUT MATCHING INVENTORY/COGS (NO SHIPMENT!) ================")
    cogs = non_open[non_open["Acc"] == "COGS 001 Cost of goods sold"].copy()
    cogs["InvNo"] = cogs["Memo"].str.extract(r"(INV-\d+)", expand=False)
    print("Sample COGS memos:", cogs["Memo"].head(5).tolist())
    cogs_invs = set(cogs["InvNo"].dropna())
    prod_sales = non_open[(non_open["Acc"] == "SERVICE REVENUE 001 Product sales") & (non_open["Credit"] > 0)].copy()
    prod_sales["InvNo"] = prod_sales["Document number"]
    prod_sales["SR"] = prod_sales["Memo"].str.extract(r"SR\s+(\d+)", expand=False)
    prod_sales["Cust"] = prod_sales["Memo"].str.extract(r"^(.+?)\s+inv\s+", expand=False)
    no_cogs = prod_sales[~prod_sales["InvNo"].isin(cogs_invs)]
    print(f"Product sales entries: {len(prod_sales)} | Product sales WITHOUT matching COGS entry: {len(no_cogs)} (${no_cogs['Credit'].sum():,.2f})")
    if len(no_cogs) > 0:
        print("Product sales WITHOUT COGS by Month:")
        print(no_cogs.groupby("YM").agg(cnt=("Entry number", "count"), tot=("Credit", "sum")))
        print("Product sales WITHOUT COGS by Sales Rep:")
        print(no_cogs.groupby("SR").agg(cnt=("Entry number", "count"), tot=("Credit", "sum"), sample=("Entry number", "first")))
        print("Sample Product sales WITHOUT COGS:")
        for _, r in no_cogs.sort_values("Credit", ascending=False).head(15).iterrows():
            print(f"  NO-COGS: {r['Entry number']} {r['Posting date']} {r['InvNo']} ${r['Credit']:11,.2f} | SR {r['SR']} | {r['Cust']}")

    # 5. CHECK PROPERTY / LEASE / RENT / LOAN / DIVIDEND ANOMALIES
    print("\n================ 7. EXPENSE ACCOUNTS BY SUPPLIER / REPAIRS VS CAPEX / OTHER ================")
    # Check AP invoices to non-equipment suppliers booked to FIXED ASSET, or weird accounts
    ap_dr = non_open[(non_open["Source"] == "Accounts Payable") & (non_open["Debit"] > 0)].copy()
    ap_dr["Sup"] = ap_dr["Memo"].apply(lambda s: parse_ap(s)[0])
    sup_cat = suppliers.set_index("Name")["Category"].to_dict()
    ap_dr["SupCat"] = ap_dr["Sup"].map(lambda x: sup_cat.get(x, "UNKNOWN"))
    print("AP Debit Account vs Supplier Category cross-tab:")
    print(pd.crosstab(ap_dr["Acc"], ap_dr["SupCat"]))

    # Check Bank source entries
    print("\n================ 8. BANK SOURCE ENTRIES ================")
    bk = non_open[non_open["Source"] == "Bank"].copy()
    bk["Prefix"] = bk["Memo"].str.split().str[:4].str.join(" ")
    print(bk.groupby("Prefix").agg(entries=("Entry number", "nunique"), dr=("Debit", "sum"), cr=("Credit", "sum"), sample=("Entry number", "first")))


if __name__ == "__main__":
    main()
