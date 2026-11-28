"""
Comprehensive ZERO-UNIT forensic sweep of Anron Manufacturing, Inc. (Practice)
to uncover the remaining 3 of 6 culprits across all Field Guide & hidden patterns.
"""
from __future__ import annotations

import io
import re
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

from bs4 import BeautifulSoup
import numpy as np
import pandas as pd
import pypdfium2 as pdfium

from _paths import REPO_ROOT as ROOT, get_data_dir, get_cache_dir
LEDGER_PATH = get_data_dir() / "ledger.csv.gz"
ZIP_PATH = get_data_dir() / "records.zip"
OUT_PATH = ROOT / "analysis" / "hunt_remaining3_output.txt"


def read_record_csv(zf: zipfile.ZipFile, name: str) -> pd.DataFrame:
    raw = zf.read(name).decode("utf-8", errors="replace").replace("\r\n", "\n")
    lines = raw.split("\n")
    blank = next((i for i, l in enumerate(lines) if l.strip() == ""), -1)
    body = "\n".join(lines[blank + 1 :]) if blank >= 0 else raw
    return pd.read_csv(io.StringIO(body))


def read_html_text(zf: zipfile.ZipFile, name: str) -> str:
    soup = BeautifulSoup(zf.read(name).decode("utf-8", errors="replace"), "lxml")
    for t in soup(["style", "script", "svg"]):
        t.decompose()
    return soup.get_text(" ", strip=True)


def read_pdf_text(zf: zipfile.ZipFile, name: str) -> str:
    data = zf.read(name)
    pdf = pdfium.PdfDocument(data)
    out = []
    for i in range(len(pdf)):
        p = pdf[i]
        tp = p.get_textpage()
        out.append(tp.get_text_range())
        tp.close()
        p.close()
    pdf.close()
    return "\n".join(out)


def main() -> None:
    lines_out: list[str] = []

    def p(msg: str = "") -> None:
        lines_out.append(str(msg))

    zf = zipfile.ZipFile(ZIP_PATH)
    df = pd.read_csv(LEDGER_PATH, low_memory=False)
    df["Account"] = df["Account"].astype(str).str.replace(r"^Source account\s+", "", regex=True)
    df["dt"] = pd.to_datetime(df["Posting date"], format="%m/%d/%Y")
    df["ym"] = df["dt"].dt.strftime("%Y-%m")
    df["Debit"] = pd.to_numeric(df["Debit"], errors="coerce").fillna(0.0)
    df["Credit"] = pd.to_numeric(df["Credit"], errors="coerce").fillna(0.0)

    staff = read_record_csv(zf, "company/staff-directory.csv")
    suppliers = read_record_csv(zf, "company/supplier-list.csv")
    customers = read_record_csv(zf, "company/customer-list.csv")
    disclosures = read_record_csv(zf, "disclosures/all.csv")
    delegations = read_record_csv(zf, "delegations/all.csv")
    access = read_record_csv(zf, "access_rights/all.csv")
    authority = read_record_csv(zf, "authority_matrix/all.csv")

    emp_col = next((c for c in staff.columns if "emp" in c.lower()), staff.columns[0])
    pid_col = next((c for c in staff.columns if "person" in c.lower()), staff.columns[0])
    name_col = next((c for c in staff.columns if c.lower() == "name"), staff.columns[1])
    staff_by_pid = staff.set_index(pid_col).to_dict("index")
    staff_by_name = staff.set_index(name_col).to_dict("index")
    staff_by_emp = staff.set_index(staff[emp_col].astype(str)).to_dict("index")

    # =========================================================================
    # 0. POLICIES, AUTHORITY, DELEGATIONS, DISCLOSURES, ACCESS, KEY DOCS
    # =========================================================================
    p("================ 0. POLICIES & GOVERNANCE ================")
    for pol in sorted(n for n in zf.namelist() if n.startswith("policy/") or n in ("board_resolution/BR-2025-02.pdf", "capital_event/CE-2025-01.html", "property_purchase_file/PT-01.html")):
        txt = read_pdf_text(zf, pol) if pol.endswith(".pdf") else read_html_text(zf, pol)
        p(f"\n--- {pol} ---")
        p(txt[:2500])

    p("\n--- authority_matrix/all.csv ---")
    p(authority.to_string(index=False))
    p("\n--- delegations/all.csv ---")
    p(delegations.to_string(index=False))
    p("\n--- disclosures/all.csv ---")
    p(disclosures.to_string(index=False))
    p("\n--- access_rights/all.csv (unusual / broad / override roles) ---")
    p(access.to_string(index=False))

    # =========================================================================
    # 1. REVENUE CUTOFF: SALES INVOICE DATE VS COGS SHIPMENT DATE
    # =========================================================================
    p("\n================ 1. REVENUE CUTOFF (SALES VS COGS SHIPMENT DATES) ================")
    sales = df[(df["Source"] == "Sales") & (df["Account"].str.startswith("SERVICE REVENUE")) & (df["Credit"] > 0)].copy()
    sales["inv"] = sales["Document number"].astype(str).str.strip()
    sales["sr"] = sales["Memo"].str.extract(r"SR\s+(\d+)")
    sales["cust"] = sales["Memo"].str.extract(r"^(.+?)\s+inv\s+")
    sales_agg = (
        sales.groupby("Entry number")
        .agg(
            sale_dt=("dt", "first"),
            sale_ym=("ym", "first"),
            inv=("inv", "first"),
            amt=("Credit", "sum"),
            cust=("cust", "first"),
            sr=("sr", "first"),
            prep=("Preparer", "first"),
            prep_id=("Preparer ID", "first"),
            appr=("Approver", "first"),
            appr_id=("Approver ID", "first"),
            memo=("Memo", "first"),
            acc=("Account", "first"),
        )
        .reset_index()
    )

    cogs = df[(df["Source"] == "Inventory") & (df["Account"].str.startswith("COGS")) & (df["Debit"] > 0)].copy()
    cogs["inv"] = cogs["Memo"].str.extract(r"for\s+(INV-\d+)")
    cogs_agg = (
        cogs.groupby("inv")
        .agg(
            cogs_tx=("Entry number", "first"),
            cogs_dt=("dt", "first"),
            cogs_ym=("ym", "first"),
            cogs_amt=("Debit", "sum"),
            cogs_cnt=("Entry number", "nunique"),
        )
        .reset_index()
    )

    sc = sales_agg.merge(cogs_agg, on="inv", how="left")
    sc["ship_minus_bill_days"] = (sc["cogs_dt"] - sc["sale_dt"]).dt.days
    p(f"Total Sales invoices: {len(sc)} | Matched to COGS: {sc['cogs_dt'].notna().sum()}")
    p("Distribution of (ship_dt - bill_dt) days:")
    p(sc["ship_minus_bill_days"].describe().to_string())

    early = sc[sc["ship_minus_bill_days"] > 2].sort_values("ship_minus_bill_days", ascending=False)
    p(f"\nSales billed > 2 days BEFORE COGS shipment: {len(early)} entries, total=${early['amt'].sum():,.2f}")
    p("By sale_ym -> cogs_ym:")
    p(early.groupby(["sale_ym", "cogs_ym"]).agg(cnt=("Entry number", "count"), tot=("amt", "sum")).to_string())

    cross_yr = sc[(sc["sale_dt"] <= "2025-12-31") & (sc["cogs_dt"] >= "2026-01-01")].sort_values("sale_dt")
    p(f"\nCROSS YEAR-END (Billed in 2025, Shipped in 2026): {len(cross_yr)} entries, total=${cross_yr['amt'].sum():,.2f}")
    for _, r in cross_yr.iterrows():
        sr_name = staff_by_emp.get(str(r["sr"]), {}).get("Name", "?")
        p(
            f"  CUTOFF-YE: {r['Entry number']} bill={r['sale_dt'].date()} ship={r['cogs_dt'].date()} "
            f"(+{int(r['ship_minus_bill_days'])}d) {r['inv']} ${r['amt']:10,.2f} | "
            f"Cust={r['cust']} | SR={r['sr']} ({sr_name}) | Prep={r['prep']} ({r['prep_id']}) Appr={r['appr']} ({r['appr_id']}) | cogs_tx={r['cogs_tx']}"
        )

    p("\nTop customers with early billing (ship_minus_bill_days > 2) across ALL months:")
    p(
        early.groupby(["cust", "sr", "prep", "appr"])
        .agg(cnt=("Entry number", "count"), tot=("amt", "sum"), max_gap=("ship_minus_bill_days", "max"), sample=("Entry number", "first"))
        .sort_values("cnt", ascending=False)
        .head(30)
        .to_string()
    )

    # Check ALL cross-quarter early billing (Q1->Q2, Q2->Q3, Q3->Q4, Q4->2026Q1)
    sc["sale_q"] = sc["sale_dt"].dt.to_period("Q")
    sc["cogs_q"] = sc["cogs_dt"].dt.to_period("Q")
    cross_q = sc[sc["cogs_q"] > sc["sale_q"]].sort_values(["sale_q", "sale_dt"])
    p(f"\nALL CROSS-QUARTER early billing (cogs_q > sale_q): {len(cross_q)} entries, total=${cross_q['amt'].sum():,.2f}")
    p(
        cross_q.groupby(["sale_q", "cogs_q", "sr", "prep"])
        .agg(cnt=("Entry number", "count"), tot=("amt", "sum"), custs=("cust", "nunique"), sample=("Entry number", "first"))
        .to_string()
    )

    # Also check Jan 2026 credit notes and which invoices they credit!
    cn = df[(df["Source"] == "Sales") & (df["Account"].str.startswith("SERVICE REVENUE")) & (df["Debit"] > 0)].copy()
    cn_agg = (
        cn.groupby("Entry number")
        .agg(dt=("dt", "first"), doc=("Document number", "first"), amt=("Debit", "sum"), memo=("Memo", "first"), prep=("Preparer", "first"), appr=("Approver", "first"))
        .reset_index()
        .sort_values("dt")
    )
    p("\nCredit notes posted Dec 2025 - Jan 2026:")
    for _, r in cn_agg[cn_agg["dt"] >= "2025-12-01"].iterrows():
        p(f"  CN: {r['Entry number']} {r['dt'].date()} {r['doc']} ${r['amt']:10,.2f} | {r['memo']} | Prep={r['prep']} Appr={r['appr']}")

    # =========================================================================
    # 2. TRUE CUSTOMER AR COLLECTIONS (TOTAL BILLED VS TOTAL CASH RECEIPTS)
    # =========================================================================
    p("\n================ 2. TRUE CUSTOMER COLLECTIONS (SALES VS CASH RECEIPTS) ================")
    ar_sales = df[(df["Source"] == "Sales") & (df["Account"].str.startswith("AR "))].copy()
    ar_sales["cust"] = ar_sales["Memo"].str.extract(r"^(.+?)\s+(?:inv|credit note)\s+")
    sales_by_cust = ar_sales.groupby("cust").agg(billed=("Debit", "sum"), credited=("Credit", "sum"), inv_cnt=("Entry number", "nunique"))

    cr = df[(df["Source"] == "Cash Receipts") & (df["Account"].str.startswith("AR "))].copy()
    cr["cust"] = cr["Memo"].str.replace(r"^Deposit\s*-\s*", "", regex=True).str.strip()
    cr_by_cust = cr.groupby("cust").agg(collected=("Credit", "sum"), dep_cnt=("Entry number", "nunique"))

    cust_ar = sales_by_cust.join(cr_by_cust, how="outer").fillna(0.0)
    cust_ar["net_billed"] = cust_ar["billed"] - cust_ar["credited"]
    cust_ar["unpaid"] = cust_ar["net_billed"] - cust_ar["collected"]
    cust_ar["pct_paid"] = np.where(cust_ar["net_billed"] > 0, 100.0 * cust_ar["collected"] / cust_ar["net_billed"], 0.0)
    cust_ar["pct_cr"] = np.where(cust_ar["billed"] > 0, 100.0 * cust_ar["credited"] / cust_ar["billed"], 0.0)

    p("Bottom 20 customers by collection % (net_billed > $50k):")
    p(cust_ar[cust_ar["net_billed"] > 50000].sort_values("pct_paid").head(20).to_string())
    p("\nTop 15 customers by credit note % (billed > $50k):")
    p(cust_ar[cust_ar["billed"] > 50000].sort_values("pct_cr", ascending=False).head(15).to_string())
    p("\nTop 15 customers by overpayment (collected > net_billed):")
    p(cust_ar[cust_ar["collected"] > cust_ar["net_billed"] + 1].sort_values("unpaid").head(15).to_string())

    # =========================================================================
    # 3. STOCK COUNT ADJUSTMENTS — SIGNED (PHANTOM STOCK VS SHRINKAGE)
    # =========================================================================
    p("\n================ 3. STOCK COUNT ADJUSTMENTS (SIGNED INVENTORY IMPACT) ================")
    sc_inv = df[(df["Source"] == "Inventory") & (df["Memo"].str.contains("Stock count", case=False, na=False)) & (df["Account"].str.startswith("INVENTORY 001"))].copy()
    sc_inv["inv_delta"] = sc_inv["Debit"] - sc_inv["Credit"]
    sc_inv["site"] = sc_inv["Memo"].str.extract(r"(SITE-\d+)")
    sc_inv["qtr"] = sc_inv["Memo"].str.extract(r"(2025-Q\d)")
    for _, r in sc_inv.sort_values(["site", "qtr"]).iterrows():
        sign = "WRITE-UP (+)" if r["inv_delta"] > 0 else "WRITE-DN (-)"
        p(f"  {r['Entry number']} {r['dt'].date()} {r['site']} {r['qtr']} {sign} ${r['inv_delta']:+11,.2f} | Prep={r['Preparer']} Appr={r['Approver']}")
    p("\nTotal Inventory adjustment by Site:")
    p(sc_inv.groupby("site")["inv_delta"].agg(["count", "sum", "min", "max"]).to_string())

    # =========================================================================
    # 4. ALL GENERAL JOURNAL ENTRIES (429 OTHER + ACCRUALS + RECLASS + WIRE)
    # =========================================================================
    p("\n================ 4. ALL GENERAL JOURNAL ENTRY TYPES & ACCOUNTS ================")
    gj = df[df["Source"] == "General"].copy()
    gj_ent = (
        gj.groupby("Entry number")
        .agg(
            dt=("dt", "first"),
            ym=("ym", "first"),
            doc=("Document number", "first"),
            memo=("Memo", "first"),
            prep=("Preparer", "first"),
            prep_id=("Preparer ID", "first"),
            appr=("Approver", "first"),
            appr_id=("Approver ID", "first"),
            amt=("Debit", "sum"),
            dr_accs=("Account", lambda s: ",".join(sorted(set(s[gj.loc[s.index, "Debit"] > 0])))),
            cr_accs=("Account", lambda s: ",".join(sorted(set(s[gj.loc[s.index, "Credit"] > 0])))),
        )
        .reset_index()
    )
    gj_ent["mtype"] = gj_ent["memo"].apply(
        lambda m: "Wire"
        if m.startswith("Wire payment")
        else ("Accrual-rev" if m.startswith("Reversal of") else ("Accrual" if m.startswith("Accrual") else ("Depr" if "Depreciation" in m else ("Reclass" if m.startswith("Reclass") else "OTHER"))))
    )
    p("General journal breakdown by mtype:")
    p(gj_ent.groupby("mtype").agg(cnt=("Entry number", "count"), tot=("amt", "sum")).to_string())

    p("\nALL 'OTHER' General journal entries (not Wire/Accrual/Depr/Reclass):")
    other_gj = gj_ent[gj_ent["mtype"] == "OTHER"].sort_values("dt")
    for _, r in other_gj.head(60).iterrows():
        p(f"  GJ-OTHER: {r['Entry number']} {r['dt'].date()} ${r['amt']:11,.2f} | {r['memo']} | DR=[{r['dr_accs']}] CR=[{r['cr_accs']}] | Prep={r['prep']} Appr={r['appr']}")
    p(f"  (total OTHER count = {len(other_gj)})")

    p("\nALL Reclass entries touching non-OpEx accounts (Fixed Asset, Inventory, Rev, AR, AP, Cash, Loan, Equity):")
    recl = gj_ent[gj_ent["mtype"] == "Reclass"]
    p("Reclass DR/CR account pairs:")
    p(recl.groupby(["dr_accs", "cr_accs"]).agg(cnt=("Entry number", "count"), tot=("amt", "sum"), sample=("Entry number", "first")).sort_values("tot", ascending=False).head(30).to_string())

    p("\nALL Reclass entries by Month & Preparer/Approver (checking Dec spike or Fixed Asset capex!):")
    p(recl.groupby("ym").agg(cnt=("Entry number", "count"), tot=("amt", "sum")).to_string())
    p("Reclass by Preparer:")
    p(recl.groupby(["prep", "appr"]).agg(cnt=("Entry number", "count"), tot=("amt", "sum")).to_string())

    # Check if any Accrual was NOT reversed next month!
    accr = gj_ent[gj_ent["mtype"] == "Accrual"].copy()
    accr_rev = gj_ent[gj_ent["mtype"] == "Accrual-rev"].copy()
    p(f"\nAccruals count={len(accr)}, Accrual-rev count={len(accr_rev)}")
    p("Accruals by month (count & sum) vs Reversals next month:")
    p(pd.DataFrame({"accr_cnt": accr.groupby("ym")["amt"].count(), "accr_sum": accr.groupby("ym")["amt"].sum(), "rev_cnt": accr_rev.groupby("ym")["amt"].count(), "rev_sum": accr_rev.groupby("ym")["amt"].sum()}).fillna(0).to_string())

    # Check ALL Wire payees NOT in supplier list & check relocation allowances!
    wires = gj_ent[gj_ent["mtype"] == "Wire"].copy()
    p("\nALL Wire payments to people (relocation / bonus / non-vendor) or WAGES account:")
    for _, r in wires[wires["dr_accs"].str.contains("WAGES|PAYROLL|EMP", case=False) | wires["memo"].str.contains("relocation|bonus|allowance|advance|loan", case=False)].iterrows():
        p(f"  WIRE-EMP: {r['Entry number']} {r['dt'].date()} ${r['amt']:10,.2f} | {r['memo']} | DR={r['dr_accs']} | Prep={r['prep']} ({r['prep_id']}) Appr={r['appr']} ({r['appr_id']})")
        # Check if payee name is in staff directory
        m = re.match(r"Wire payment - ([A-Z][a-z]+ [A-Z]\. [A-Z][a-z]+)", r["memo"])
        if m:
            nm = m.group(1)
            in_staff = nm in staff_by_name
            p(f"     -> Name '{nm}' in staff-directory? {in_staff} {staff_by_name.get(nm, '')}")

    # =========================================================================
    # 5. EXPENSE CLAIMS: GROUPED BY ENTRY NUMBER (CLAIM LEVEL) + LINE LEVEL
    # =========================================================================
    p("\n================ 5. EXPENSE CLAIMS DETAILED PATTERNS ================")
    exp_lines = df[(df["Source"] == "Expense Claims") & (df["Debit"] > 0)].copy()
    exp = (
        exp_lines.groupby("Entry number")
        .agg(
            dt=("dt", "first"),
            ym=("ym", "first"),
            Debit=("Debit", "sum"),
            n_lines=("Line", "count"),
            Preparer=("Preparer", "first"),
            Preparer_ID=("Preparer ID", "first"),
            Approver=("Approver", "first"),
            Approver_ID=("Approver ID", "first"),
            Memo=("Memo", "first"),
            accs=("Account", lambda s: ",".join(sorted(set(s)))),
        )
        .reset_index()
        .rename(columns={"Preparer_ID": "Preparer ID", "Approver_ID": "Approver ID"})
    )
    exp["is_int"] = (exp["Debit"] % 1.0 == 0.0)
    exp["emp_no"] = exp["Memo"].str.extract(r"employee\s+(\d+)")
    exp["claim_no"] = exp["Memo"].str.extract(r"(EC-\d+)")

    # Check expense claims >= $500 WITHOUT second approval (Wait: check Approver vs Manager!)
    exp["mgr_id"] = exp["Preparer ID"].map(lambda x: staff_by_pid.get(x, {}).get("Manager", ""))
    exp["approver_is_mgr"] = exp["Approver ID"] == exp["mgr_id"]
    p(f"Total expense claims (entries): {len(exp)} | Claims >= $500: {(exp['Debit'] >= 500).sum()}")
    p("Claims >= $500 approved by direct manager (missing second approval?):")
    ge500_mgr = exp[(exp["Debit"] >= 500) & (exp["approver_is_mgr"])].sort_values("Debit", ascending=False)
    p(f"  Count >=$500 approved by direct manager: {len(ge500_mgr)}")
    for _, r in ge500_mgr.head(20).iterrows():
        p(f"  EXP-GE500-MGR: {r['Entry number']} {r['dt'].date()} ${r['Debit']:9,.2f} | {r['Preparer']} ({r['Preparer ID']}) | Appr={r['Approver']} ({r['Approver ID']}) | {r['Memo']}")

    # Check claims JUST UNDER $60 (receipt threshold: $50-$59.99) and JUST UNDER $500 ($450-$499.99)
    exp["u60"] = (exp["Debit"] >= 50) & (exp["Debit"] < 60)
    exp["u500"] = (exp["Debit"] >= 450) & (exp["Debit"] < 500)
    ec_stat = (
        exp.groupby(["Preparer", "Preparer ID"])
        .agg(
            n=("Entry number", "count"),
            tot=("Debit", "sum"),
            n_int=("is_int", "sum"),
            n_frac=("is_int", lambda s: (~s).sum()),
            tot_frac=("Debit", lambda s: s[~exp.loc[s.index, "is_int"]].sum()),
            u60=("u60", "sum"),
            u500=("u500", "sum"),
            max_amt=("Debit", "max"),
            mean_amt=("Debit", "mean"),
            n_ge500=("Debit", lambda s: (s >= 500).sum()),
            sample_max=("Entry number", lambda s: s.loc[exp.loc[s.index, "Debit"].idxmax()]),
        )
        .reset_index()
    )
    ec_stat["title"] = ec_stat["Preparer ID"].map(lambda x: staff_by_pid.get(x, {}).get("Title", "?"))
    ec_stat["dept"] = ec_stat["Preparer ID"].map(lambda x: staff_by_pid.get(x, {}).get("Department", "?"))
    p("\nTop 20 claimants by TOTAL FRACTIONAL (receipted) expenses (ENTRY LEVEL):")
    p(ec_stat.sort_values("tot_frac", ascending=False).head(20).to_string(index=False))

    p("\nTop 15 claimants by count in [$50, $59.99] (just under $60 receipt threshold!):")
    p(ec_stat.sort_values("u60", ascending=False).head(15)[["Preparer", "Preparer ID", "title", "dept", "n", "u60", "u500", "tot", "sample_max"]].to_string(index=False))

    p("\nTop 15 claimants by count in [$450, $499.99] (just under $500 second approval!):")
    p(ec_stat.sort_values("u500", ascending=False).head(15)[["Preparer", "Preparer ID", "title", "dept", "n", "n_int", "n_frac", "u500", "n_ge500", "tot", "sample_max"]].to_string(index=False))

    p("\nTop 20 SINGLE LARGEST expense claims (ENTRY LEVEL):")
    for _, r in exp.sort_values("Debit", ascending=False).head(20).iterrows():
        t = staff_by_pid.get(r["Preparer ID"], {}).get("Title", "?")
        p(f"  BIG-EXP: {r['Entry number']} {r['dt'].date()} ${r['Debit']:9,.2f} (lines={r['n_lines']}) | {r['Preparer']} ({r['Preparer ID']}, {t}) | Appr={r['Approver']} | {r['Memo']}")

    # Duplicate EXACT FRACTIONAL expense amounts by same employee (LINE LEVEL & ENTRY LEVEL!)
    frac_lines = exp_lines[(exp_lines["Debit"] % 1.0 != 0.0)].copy()
    dup_frac_l = frac_lines.groupby(["Preparer", "Preparer ID", "Debit"]).filter(lambda g: g["Entry number"].nunique() >= 2).sort_values(["Preparer", "Debit", "dt"])
    p(f"\nDuplicate EXACT FRACTIONAL LINE amounts across DIFFERENT claims by same employee: {len(dup_frac_l)} lines")
    p("Summary by employee:")
    if len(dup_frac_l):
        p(dup_frac_l.groupby(["Preparer", "Preparer ID"]).agg(lines=("Entry number", "count"), uniq_amts=("Debit", "nunique"), sample=("Entry number", "first")).sort_values("lines", ascending=False).head(15).to_string())
        for _, r in dup_frac_l.head(40).iterrows():
            p(f"  DUP-FRAC-LINE: {r['Entry number']} {r['dt'].date()} ${r['Debit']:8,.2f} | {r['Preparer']} ({r['Preparer ID']}) | {r['Account']} | {r['Memo']}")

    frac_exp = exp[~exp["is_int"]].copy()
    dup_frac = frac_exp.groupby(["Preparer", "Preparer ID", "Debit"]).filter(lambda g: len(g) >= 2).sort_values(["Preparer", "Debit", "dt"])
    p(f"\nDuplicate EXACT FRACTIONAL CLAIM TOTALS by same employee (all year): {len(dup_frac)} claims")
    for _, r in dup_frac.head(40).iterrows():
        p(f"  DUP-FRAC-EXP: {r['Entry number']} {r['dt'].date()} ${r['Debit']:8,.2f} | {r['Preparer']} ({r['Preparer ID']}) | Appr={r['Approver']} | {r['Memo']}")

    same_day = exp.groupby(["Preparer", "Preparer ID", "dt"]).agg(cnt=("Entry number", "count"), tot=("Debit", "sum"), txs=("Entry number", list), amts=("Debit", list)).reset_index()
    same_day = same_day[same_day["cnt"] >= 2].sort_values("tot", ascending=False)
    p(f"\nSame-day multiple expense claims by same person: {len(same_day)} person-days")
    for _, r in same_day.head(20).iterrows():
        p(f"  SAMEDAY-EXP: {r['dt'].date()} {r['Preparer']} ({r['Preparer ID']}) cnt={r['cnt']} tot=${r['tot']:,.2f} amts={r['amts']} txs={r['txs']}")

    # =========================================================================
    # 6. AP SUPPLIERS: ALL ANOMALIES (TERMS VS LAG, NEW IN 2025, HIGH AMOUNT, FIXED ASSETS, SPLIT)
    # =========================================================================
    p("\n================ 6. SUPPLIERS & AP ANOMALIES ================")
    p("Suppliers list columns:", )
    p(str(list(suppliers.columns)))
    ap_inv = df[(df["Source"] == "Purchases") & (df["Account"].str.startswith("AP ")) & (df["Credit"] > 0)].copy()
    ap_inv["sup"] = ap_inv["Memo"].str.extract(r"^(.+?)\s+inv\s+")
    ap_inv["inv_ref"] = ap_inv["Document number"].astype(str).str.strip()
    ap_pay = df[(df["Source"] == "Payments") & (df["Account"].str.startswith("AP ")) & (df["Debit"] > 0)].copy()
    ap_pay["sup"] = ap_pay["Memo"].str.extract(r"^AP pymt - (.+?)\s+inv\s+")
    ap_pay["inv_ref"] = ap_pay["Memo"].str.extract(r"inv\s+(\S+)$")

    # Join AP inv & pay to compute lag per supplier vs supplier-list terms
    m_ap = ap_inv[["Entry number", "dt", "sup", "inv_ref", "Credit", "Preparer", "Approver"]].merge(
        ap_pay[["Entry number", "dt", "sup", "inv_ref", "Debit"]],
        on=["sup", "inv_ref"],
        suffixes=("_inv", "_pay"),
        how="inner",
    )
    m_ap["lag"] = (m_ap["dt_pay"] - m_ap["dt_inv"]).dt.days
    sup_lag = m_ap.groupby("sup").agg(
        n=("lag", "count"),
        med_lag=("lag", "median"),
        min_lag=("lag", "min"),
        max_lag=("lag", "max"),
        fast_cnt=("lag", lambda s: (s <= 8).sum()),
        tot=("Credit", "sum"),
        first_dt=("dt_inv", "min"),
        last_dt=("dt_inv", "max"),
        sample_fast=("Entry number_inv", lambda s: s.loc[m_ap.loc[s.index, "lag"].idxmin()]),
    ).reset_index()

    sup_name_col = next((c for c in suppliers.columns if c.lower() == "name"), suppliers.columns[1])
    sup_id_col = next((c for c in suppliers.columns if "id" in c.lower()), suppliers.columns[0])
    sup_cat_col = next((c for c in suppliers.columns if "cat" in c.lower()), suppliers.columns[2])
    terms_col = next((c for c in suppliers.columns if "term" in c.lower() and "deliv" not in c.lower()), None)
    sup_m = suppliers.merge(sup_lag, left_on=sup_name_col, right_on="sup", how="left")
    if terms_col:
        sup_m["terms"] = pd.to_numeric(sup_m[terms_col], errors="coerce")
        sup_m["lag_vs_terms"] = sup_m["med_lag"] - sup_m["terms"]
        p("\nSUPPLIERS PAID MUCH FASTER THAN THEIR MASTER TERMS (med_lag < terms - 10):")
        fast_vs_terms = sup_m[sup_m["med_lag"] < sup_m["terms"] - 10].sort_values("lag_vs_terms")
        p(fast_vs_terms[[sup_id_col, sup_name_col, sup_cat_col, "terms", "n", "med_lag", "min_lag", "fast_cnt", "tot", "first_dt", "sample_fast"]].to_string(index=False))

    p("\nSUPPLIERS FIRST APPEARING AFTER 2025-02-01 (newly active in 2025!):")
    new_sup = sup_m[sup_m["first_dt"] >= "2025-02-01"].sort_values("first_dt")
    p(new_sup[[sup_id_col, sup_name_col, sup_cat_col, "n", "med_lag", "min_lag", "tot", "first_dt", "sample_fast"]].to_string(index=False))

    # Suppliers with single-entry fast payment vs normal terms (e.g. terms >= 15 and fast_cnt >= 3)
    if terms_col:
        p("\nSUPPLIERS WITH terms >= 15 AND fast_cnt (lag <= 8d) >= 3:")
        p(sup_m[(sup_m["terms"] >= 15) & (sup_m["fast_cnt"] >= 3)].sort_values("fast_cnt", ascending=False)[[sup_id_col, sup_name_col, sup_cat_col, "terms", "n", "med_lag", "min_lag", "fast_cnt", "tot", "sample_fast"]].to_string(index=False))

    # Check ALL AP invoices debiting FIXED ASSET 001 (check amounts, suppliers, frequency, memos!)
    fa = df[(df["Account"].str.startswith("FIXED ASSET")) & (df["Debit"] > 0)].copy()
    p(f"\nFIXED ASSET debits: {len(fa)} lines, total=${fa['Debit'].sum():,.2f}")
    p("FIXED ASSET debits by Source & Memo prefix:")
    p(fa.groupby("Source").agg(cnt=("Entry number", "count"), tot=("Debit", "sum")).to_string())
    p("Smallest 20 FIXED ASSET debits (improperly capitalized small expenses?!):")
    for _, r in fa.sort_values("Debit").head(20).iterrows():
        p(f"  FA-SMALL: {r['Entry number']} {r['dt'].date()} ${r['Debit']:10,.2f} | {r['Source']} | {r['Memo']} | Prep={r['Preparer']} Appr={r['Approver']}")
    p("FIXED ASSET credits (disposals / write-offs):")
    fa_cr = df[(df["Account"].str.startswith("FIXED ASSET")) & (df["Credit"] > 0)]
    for _, r in fa_cr.iterrows():
        p(f"  FA-CR: {r['Entry number']} {r['dt'].date()} ${r['Credit']:10,.2f} | {r['Source']} | {r['Memo']} | Prep={r['Preparer']} Appr={r['Approver']}")

    # =========================================================================
    # 7. COVENANTS & TRIAL BALANCE CHECK (FINANCIAL STATEMENT MANIPULATION?)
    # =========================================================================
    p("\n================ 7. TRIAL BALANCE, LOANS, RENTS, TAX, SHARE REGISTER ================")
    for extra in ["loan_statement/RCF-01.csv", "loan_statement/TL-01.csv", "share_register/all.csv", "tax_filings/all.csv"]:
        if extra in zf.namelist():
            p(f"\n--- {extra} ---")
            p(zf.read(extra).decode("utf-8", errors="replace")[:2500])

    # Check ALL accounts in ledger for unusual monthly spikes in Dec 2025 or Jan 2026
    p("\nMONTHLY NET MOVEMENT BY ACCOUNT (2025-10, 2025-11, 2025-12, 2026-01):")
    df["net"] = df["Debit"] - df["Credit"]
    piv = df.pivot_table(index="Account", columns="ym", values="net", aggfunc="sum", fill_value=0.0)
    cols = [c for c in ["2025-09", "2025-10", "2025-11", "2025-12", "2026-01"] if c in piv.columns]
    p(piv[cols].to_string())

    # =========================================================================
    # 8. CHECK ALL 12 DUPLICATE-SUFFIX SUPPLIERS & WHO WAS IN <person>'S SCHEME
    # =========================================================================
    p("\n================ 8. ALL NORMALIZED DUPLICATE-SUFFIX INVOICES DETAIL ================")
    def norm_inv(s: str) -> str:
        s = str(s).strip()
        s = re.sub(r"^(?:CR-|R-|A-)", "", s)
        s = re.sub(r"(?:/2|-A|-1|R)$", "", s)
        return s

    ap_inv["norm_inv"] = ap_inv["inv_ref"].apply(norm_inv)
    # Exclude voided entries
    void_refs = set(df[df["Memo"].str.contains("Void duplicate", case=False, na=False)]["Document number"].astype(str))
    dup_groups = ap_inv.groupby(["sup", "norm_inv"]).filter(lambda g: len(g) >= 2).sort_values(["sup", "norm_inv", "dt"])
    p(f"Total duplicate-suffix AP invoice rows: {len(dup_groups)} across {dup_groups['sup'].nunique()} suppliers")
    for (sup, ninv), g in dup_groups.groupby(["sup", "norm_inv"]):
        is_void = any(r in void_refs for r in g["inv_ref"])
        rows_s = "; ".join(f"{r['Entry number']}({r['dt'].date()},{r['inv_ref']},${r['Credit']:,.2f},P={r['Preparer']},A={r['Approver']})" for _, r in g.iterrows())
        p(f"  {'[VOID]' if is_void else '[LIVE]'} {sup:35s} | {ninv:12s} | {rows_s}")

    OUT_PATH.write_text("\n".join(lines_out), encoding="utf-8")
    print(f"Wrote {len(lines_out)} lines to {OUT_PATH}")


if __name__ == "__main__":
    main()
