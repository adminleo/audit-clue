"""
Ultra-targeted zero-unit forensic diagnostics for Culprits #5 and #6:
1. Full text of all 5 policy/POL-*.html files.
2. Exact Covenant Certificate math vs trial_balance/2025-01..12.csv (WHY did Q4 Leverage jump to 2.57 when debt fell?!).
3. Exact Cash Disbursements vs Accounts Payable reconciliation (strip 'AP pymt - ' properly!).
4. Goods suppliers vs item_master/list.csv (any supplier missing from item_master? check cached PBC unit prices vs Standard cost!).
5. Detailed inspection of top Procurement suspects:
   - Rinmill Seals Corp (split <$50k!), Varbrook Test Rigs LLC, Zimdale Actuators Inc,
   - Belham Cleaning LLC (10x $519.90), Lumhaven Cleaning Co (9x $2,864.01),
   - Kilview Radiation Electronics Co, Ostmill Seals Co, Havfield Castings Corp, Norington Consulting LLC, Zimshire Staffing Inc,
   - Late-disclosed suppliers (Jundale, Ternport, Dellport) & all 15+ recurring non-supplier General wire payees (who approves, exact dates vs delegation!).
6. Detailed inspection of Sales / AR / Bonus suspects:
   - Unpaid AR invoice-level aging (invoices <= 2025-11-30 with NO cash receipt!),
   - Moncrest Belt Resources, Braxgate Orbital, Dorwell Metals, Terncrest Survey, Braxbridge Survey, Ternwood Deep Space Mining,
   - ALL 8 Sales Reps' WAGES 001 month-by-month + Q4/Dec spikes + Jan-2026 credit notes + early-billing customers,
   - Petra A. Radmore, Amara Y. Pemson, Taylor R. Cromstead payroll jumps + ALL staff missing/duplicate payslips!
7. Exact General Journal checks:
   - EVERY Accrual (606) vs Reversal of GJ- (563): any unreversed 2025 accrual or mismatched amount?
   - EVERY entry approved by Clara, Cyrus, Kofi outside valid delegation window (fixing string match)!
   - EVERY Inventory stock count adjustment (exact DR vs CR net impact on Inventory — why did previous script print 0.0?)!
"""

from __future__ import annotations

import io
import json
import re
import zipfile
from pathlib import Path
import numpy as np
import pandas as pd
from bs4 import BeautifulSoup

from _paths import REPO_ROOT as ROOT, get_data_dir, get_cache_dir
zpath = get_data_dir() / "records.zip"
df = pd.read_csv(get_data_dir() / "ledger.csv.gz", low_memory=False)
df["Account_clean"] = df["Account"].astype(str).str.replace(r"^Source account\s+", "", regex=True)
df["Description"] = df["Memo"].astype(str)
df["Date_dt"] = pd.to_datetime(df["Posting date"], format="%m/%d/%Y")
df["Date"] = df["Date_dt"].dt.strftime("%Y-%m-%d")
df["ym"] = df["Date_dt"].dt.strftime("%Y-%m")
df["qtr"] = df["Date_dt"].dt.to_period("Q").astype(str)
df["Debit"] = pd.to_numeric(df["Debit"], errors="coerce").fillna(0.0)
df["Credit"] = pd.to_numeric(df["Credit"], errors="coerce").fillna(0.0)

with zipfile.ZipFile(zpath) as zf:
    znames = zf.namelist()
    def rcsv(name: str) -> pd.DataFrame:
        raw = zf.read(name).decode("utf-8", errors="replace").replace("\r\n", "\n")
        lines = raw.split("\n")
        b = next((i for i, l in enumerate(lines) if l.strip() == ""), -1)
        return pd.read_csv(io.StringIO("\n".join(lines[b + 1 :]) if b >= 0 else raw))
    staff = rcsv("company/staff-directory.csv")
    suppliers = rcsv("company/supplier-list.csv")
    customers = rcsv("company/customer-list.csv")
    deleg = rcsv("delegations/all.csv")
    discl = rcsv("disclosures/all.csv")
    items = rcsv("item_master/list.csv")
    open_items = rcsv("opening_items/all.csv")

    print("=" * 80)
    print("1. ALL 5 COMPANY POLICIES (FULL TEXT)")
    print("=" * 80)
    for pf in sorted([n for n in znames if n.startswith("policy/") and n.endswith(".html")]):
        txt = BeautifulSoup(zf.read(pf).decode("utf-8", errors="replace"), "lxml").get_text(" | ", strip=True)
        txt = re.sub(r"Synthetic challenge record|Anron Manufacturing, Inc\.|7751 Birch Road|Wexcombe|REG-13394393", "", txt)
        txt = re.sub(r"[\s|]{3,}", " | ", txt).strip()
        print(f"\n[{pf}]:\n  {txt}")

    print("\n" + "=" * 80)
    print("2. EXACT TRIAL BALANCE & COVENANT COMPLIANCE MATH (Q1..Q4 2025)")
    print("=" * 80)
    tb_files = sorted([n for n in znames if n.startswith("trial_balance/") and n.endswith(".csv")])
    print(f"Trial balance files: {tb_files}")
    # Inspect quarterly P&L directly from ledger by account class!
    rev_m = df[df["Account_clean"].str.startswith("SERVICE REVENUE")].groupby("qtr").apply(lambda g: (g["Credit"] - g["Debit"]).sum(), include_groups=False)
    cogs_m = df[df["Account_clean"].str.startswith("COGS")].groupby("qtr").apply(lambda g: (g["Debit"] - g["Credit"]).sum(), include_groups=False)
    depr_m = df[df["Account_clean"].str.startswith("DEPRECIATION")].groupby("qtr").apply(lambda g: (g["Debit"] - g["Credit"]).sum(), include_groups=False)
    intr_m = df[df["Account_clean"].str.startswith("INTEREST EXPENSE")].groupby("qtr").apply(lambda g: (g["Debit"] - g["Credit"]).sum(), include_groups=False)
    # List ALL P&L accounts!
    all_accs = sorted(df["Account_clean"].unique())
    print("All unique ledger accounts:")
    for a in all_accs:
        tot_dr = df[df["Account_clean"] == a]["Debit"].sum()
        tot_cr = df[df["Account_clean"] == a]["Credit"].sum()
        print(f"  {a:<50} | DR=${tot_dr:>14,.2f} | CR=${tot_cr:>14,.2f} | NET(DR-CR)=${tot_dr-tot_cr:>14,.2f}")

    # Compute TRUE quarterly EBITDA & EBIT across ALL expense accounts!
    opex_prefixes = ("WAGES", "PAYROLL TAX", "RENT", "UTILITIES", "REPAIRS", "INSURANCE", "OFFICE", "FREIGHT", "PROF FEES", "MARKETING", "TRAVEL", "MEALS", "BANK FEES", "BAD DEBT", "SHRINKAGE")
    opex_accs = [a for a in all_accs if any(a.startswith(p) for p in opex_prefixes)]
    print(f"\nOpEx accounts used ({len(opex_accs)}): {opex_accs}")
    # Print quarterly summary!
    for q in ["2025Q1", "2025Q2", "2025Q3", "2025Q4"]:
        dq = df[df["qtr"] == q]
        r = (dq[dq["Account_clean"].str.startswith("SERVICE REVENUE")]["Credit"] - dq[dq["Account_clean"].str.startswith("SERVICE REVENUE")]["Debit"]).sum()
        c = (dq[dq["Account_clean"].str.startswith("COGS")]["Debit"] - dq[dq["Account_clean"].str.startswith("COGS")]["Credit"]).sum()
        o = (dq[dq["Account_clean"].isin(opex_accs)]["Debit"] - dq[dq["Account_clean"].isin(opex_accs)]["Credit"]).sum()
        d = (dq[dq["Account_clean"].str.startswith("DEPRECIATION")]["Debit"] - dq[dq["Account_clean"].str.startswith("DEPRECIATION")]["Credit"]).sum()
        i = (dq[dq["Account_clean"].str.startswith("INTEREST EXPENSE")]["Debit"] - dq[dq["Account_clean"].str.startswith("INTEREST EXPENSE")]["Credit"]).sum()
        # Ending debt at end of quarter (cumulative LOAN 001 + LOAN 002)
        q_end = {"2025Q1": "2025-03-31", "2025Q2": "2025-06-30", "2025Q3": "2025-09-30", "2025Q4": "2025-12-31"}[q]
        d_cum = df[(df["Date"] <= q_end) & (df["Account_clean"].str.startswith("LOAN"))]
        debt = (d_cum["Credit"] - d_cum["Debit"]).sum()
        ebitda = r - c - o
        ebit = ebitda - d
        print(f"  {q}: Rev=${r:>12,.2f} COGS=${c:>12,.2f} OpEx=${o:>12,.2f} | EBITDA=${ebitda:>11,.2f} Depr=${d:>10,.2f} EBIT=${ebit:>11,.2f} Int=${i:>9,.2f} Debt=${debt:>11,.2f} | Debt/(4*EBITDA)={debt/(4*ebitda):.2f} Debt/(4*EBIT)={debt/(4*ebit):.2f} EBITDA/Int={ebitda/i:.2f} EBIT/Int={ebit/i:.2f}")

    # Also read Q1..Q4 trial balances to see what TB says!
    for qtb in ["trial_balance/2025-03.csv", "trial_balance/2025-06.csv", "trial_balance/2025-09.csv", "trial_balance/2025-12.csv"]:
        if qtb in znames:
            tbd = rcsv(qtb)
            print(f"\n  Sample {qtb} cols={list(tbd.columns)} rows={len(tbd)}")
            print(tbd.to_string(index=False))

# ==============================================================================
# 3. EXACT AP vs CASH DISBURSEMENTS RECONCILIATION
# ==============================================================================
print("\n" + "=" * 80)
print("3. EXACT AP vs CASH DISBURSEMENTS RECONCILIATION")
print("=" * 80)
ap = df[(df["Source"] == "Accounts Payable") & (df["Account_clean"] == "AP 001 Accounts payable")].copy()
# Exclude void/correction lines which have Debit > 0 on AP 001
ap_inv = ap[ap["Credit"] > 0].copy()
ap_inv["sup"] = ap_inv["Description"].str.extract(r"^(.+?)\s+inv\s+")
ap_inv["inv_ref"] = ap_inv["Description"].str.extract(r"\sinv\s+(\S+)")
ap_inv["amt"] = ap_inv["Credit"]

cd = df[(df["Source"] == "Cash Disbursements") & (df["Account_clean"] == "AP 001 Accounts payable")].copy()
cd["sup"] = cd["Description"].str.extract(r"^AP pymt\s*-\s*(.+?)\s+inv\s+")
cd["inv_ref"] = cd["Description"].str.extract(r"\sinv\s+(\S+)")
cd["amt"] = cd["Debit"]

ap_k = ap_inv.groupby(["sup", "inv_ref"]).agg(ap_cnt=("amt", "count"), ap_sum=("amt", "sum"), ap_dt=("Date", "first"), ap_eid=("Entry number", "first")).reset_index()
cd_k = cd.groupby(["sup", "inv_ref"]).agg(cd_cnt=("amt", "count"), cd_sum=("amt", "sum"), cd_dt=("Date", "first"), cd_eid=("Entry number", "first")).reset_index()
m_ac = ap_k.merge(cd_k, on=["sup", "inv_ref"], how="outer").fillna({"ap_cnt": 0, "cd_cnt": 0, "ap_sum": 0, "cd_sum": 0})
print(f"Total AP keys={len(ap_k)} | CD keys={len(cd_k)} | Matched={((m_ac['ap_cnt']>0)&(m_ac['cd_cnt']>0)).sum()}")
print(f"  CD WITHOUT AP invoice (opening_items or phantom payment!): {(m_ac['ap_cnt'] == 0).sum()}")
if (m_ac["ap_cnt"] == 0).any():
    print(m_ac[m_ac["ap_cnt"] == 0].sort_values("cd_dt").head(25).to_string(index=False))
print(f"  CD paid >1x for same (sup, inv_ref): {(m_ac['cd_cnt'] > 1).sum()}")
if (m_ac["cd_cnt"] > 1).any():
    print(m_ac[m_ac["cd_cnt"] > 1].to_string(index=False))
print(f"  CD paid MORE dollars than AP: {((m_ac['ap_cnt'] > 0) & (m_ac['cd_sum'] > m_ac['ap_sum'] + 0.05)).sum()}")
if ((m_ac["ap_cnt"] > 0) & (m_ac["cd_sum"] > m_ac["ap_sum"] + 0.05)).any():
    print(m_ac[(m_ac["ap_cnt"] > 0) & (m_ac["cd_sum"] > m_ac["ap_sum"] + 0.05)].to_string(index=False))

# ==============================================================================
# 4. ITEM MASTER vs GOODS SUPPLIERS & CACHED PBC UNIT PRICE CHECK!
# ==============================================================================
print("\n" + "=" * 80)
print("4. ITEM MASTER vs GOODS SUPPLIERS & PROCUREMENT SUSPECTS DETAIL")
print("=" * 80)
item_sups = set(items["Item"].str.extract(r"^S(\d+)-")[0].dropna().apply(lambda x: f"supplier-{int(x):05d}"))
goods_sups = set(suppliers[suppliers["Category"] == "goods"]["Supplier ID"])
print(f"Goods suppliers in supplier-list.csv: {len(goods_sups)} | In item_master: {len(item_sups)}")
print(f"Goods suppliers NOT in item_master: {sorted(goods_sups - item_sups)}")
print(f"item_master suppliers NOT in goods: {sorted(item_sups - goods_sups)}")

# Check cached PBC supplier invoices vs item_master Standard cost!
print("\nChecking ALL cached PBC supplier invoices against item_master Standard cost:")
item_cost = items.set_index("Item")["Standard cost"].to_dict()
for p in sorted((get_cache_dir() / "extracted").glob("*.txt")):
    txt = p.read_text(encoding="utf-8", errors="replace")
    if "S00" in txt and ("Invoice" in txt or "Purchase order" in txt):
        matches = re.findall(r"(S\d{5}-\d{2}).*?(\d+)\s+(?:each|kg|box)\s+([\d,]+\.\d{2})", txt.replace("\n", " "))
        if matches:
            print(f"  {p.name}:")
            for sku, qty, up in matches[:8]:
                up_f = float(up.replace(",", ""))
                sc = item_cost.get(sku, np.nan)
                diff_pct = (up_f - sc) / sc * 100 if pd.notna(sc) and sc else np.nan
                print(f"    {sku}: qty={qty} invoiced=${up_f:.2f} vs std_cost=${sc:.2f} ({diff_pct:+.1f}%)")

# Inspect Rinmill Seals Corp, Varbrook Test Rigs LLC, Zimdale Actuators Inc, Belham Cleaning LLC, Lumhaven Cleaning Co!
for sname in ["Rinmill Seals Corp", "Varbrook Test Rigs LLC", "Zimdale Actuators Inc", "Belham Cleaning LLC", "Lumhaven Cleaning Co", "Ostmill Seals Co", "Kilview Radiation Electronics Co", "Havfield Castings Corp", "Zimshire Staffing Inc", "Norington Consulting LLC"]:
    sub = ap_inv[ap_inv["sup"] == sname].sort_values("Date")
    sub_cd = cd[cd["sup"] == sname].set_index("inv_ref")["Date_dt"].to_dict()
    print(f"\n--- {sname} (n={len(sub)}, tot=${sub['amt'].sum():,.2f}) ---")
    for _, r in sub.iterrows():
        pdt = sub_cd.get(r["inv_ref"], pd.NaT)
        lag = (pdt - r["Date_dt"]).days if pd.notna(pdt) else np.nan
        print(f"  {r['Entry number']} {r['Date']} inv={r['inv_ref']:<14} ${r['amt']:>10,.2f} | lag={lag:4.0f}d | Prep={r['Preparer']} Appr={r['Approver']}")

# ==============================================================================
# 5. SALES / AR / UNPAID INVOICES / BONUS / PAYROLL DEEP CHECK
# ==============================================================================
print("\n" + "=" * 80)
print("5. UNPAID AR INVOICES, SALES REPS WAGES 001 MONTH-BY-MONTH, & ALL STAFF PAYROLL")
print("=" * 80)
# Unpaid AR check: for each customer with low pct_paid or huge AR bal, list their invoices & deposits!
sales_ar = df[(df["Source"] == "Sales") & (df["Account_clean"] == "AR 001 Accounts receivable")].copy()
sales_ar["cust"] = sales_ar["Description"].str.extract(r"^(.+?)\s+(?:inv|credit note)\s+", flags=re.I)
sales_ar["sr"] = sales_ar["Description"].str.extract(r"SR\s+(\d+)")
cr_ar = df[(df["Source"] == "Cash Receipts") & (df["Account_clean"] == "AR 001 Accounts receivable")].copy()
cr_ar["cust"] = cr_ar["Description"].str.extract(r"Deposit\s*-\s*(.+)$", flags=re.I)
emp_map = staff.set_index(staff["Employee no"].astype(str))["Name"].to_dict()

for cname in ["Moncrest Belt Resources Corp", "Braxgate Orbital Resources Ltd", "Dorwell Metals Ltd", "Terncrest Survey LLC", "Braxbridge Survey Corp", "Ternwood Deep Space Mining LLC"]:
    si = sales_ar[sales_ar["cust"] == cname].sort_values("Date")
    sc = cr_ar[cr_ar["cust"] == cname].sort_values("Date")
    sr_set = sorted(set(si["sr"].dropna()))
    print(f"\n  AR Detail: {cname} (SR={[(s, emp_map.get(s,'?')) for s in sr_set]})")
    for _, r in si.iterrows():
        amt = r["Debit"] - r["Credit"]
        print(f"    INV/CN: {r['Entry number']} {r['Date']} ${amt:>11,.2f} | {r['Document number']} | Prep={r['Preparer']} Appr={r['Approver']}")
    for _, r in sc.iterrows():
        print(f"    DEPOS : {r['Entry number']} {r['Date']} ${r['Credit']:>11,.2f} | {r['Document number']} | {r['Description']}")

# WAGES 001 month-by-month for ALL 8 Sales Reps + Petra A. Radmore, Amara Y. Pemson, Taylor R. Cromstead!
wages = df[(df["Source"] == "Payroll") & (df["Account_clean"] == "WAGES 001 Wages and salaries") & (df["Debit"] > 0)].copy()
wages["emp_no"] = wages["Description"].str.extract(r"(\d{6})")
wm = wages.groupby(["emp_no", "ym"])["Debit"].sum().unstack(fill_value=0.0)
print("\nALL 8 Sales Reps + Top 3 Payroll Jumpers WAGES 001 by month:")
target_emps = ["234433", "288552", "351462", "426596", "428802", "541303", "628023", "699445", "682269", "876754", "420840"]
for e in target_emps:
    if e in wm.index:
        row = wm.loc[e]
        vals = " ".join(f"{c[2:]}:{row[c]:>8.0f}" for c in sorted(wm.columns))
        print(f"  {e} {emp_map.get(e,'?'):<22}: {vals}")

# Check ALL staff in staff-directory vs Payroll counts (any duplicate payslip in same month, or never paid, or >13 payslips?)
pcnt = wages.groupby(["emp_no", "ym"]).size()
dups_p = pcnt[pcnt > 1]
print(f"\nEmployees paid >1x in SAME month: {len(dups_p)}")
if len(dups_p):
    print(dups_p)
staff_emps = set(staff["Employee no"].astype(str))
paid_emps = set(wages["emp_no"].dropna())
print(f"Staff in directory: {len(staff_emps)} | Paid in ledger: {len(paid_emps)} | In payroll NOT in staff-directory: {paid_emps - staff_emps} | In staff-directory NEVER paid: {staff_emps - paid_emps}")

# ==============================================================================
# 6. EXACT GENERAL JOURNAL ACCRUALS, DELEGATIONS, & INVENTORY STOCK COUNTS
# ==============================================================================
print("\n" + "=" * 80)
print("6. EXACT ACCRUALS vs REVERSALS, DELEGATION VIOLATIONS, & TRUE STOCK COUNT IMPACTS")
print("=" * 80)
gen = df[df["Source"] == "General"].copy()
accr_e = gen[gen["Description"].str.startswith("Accrual -", na=False)].groupby("Entry number").agg(
    dt=("Date", "first"), ym=("ym", "first"), amt=("Debit", "sum"), desc=("Description", "first"), prep=("Preparer", "first"), appr=("Approver", "first")
).reset_index()
rev_e = gen[gen["Description"].str.startswith("Reversal of GJ-", na=False)].groupby("Entry number").agg(
    dt=("Date", "first"), ym=("ym", "first"), amt=("Debit", "sum"), desc=("Description", "first"), prep=("Preparer", "first"), appr=("Approver", "first")
).reset_index()
rev_e["orig_eid"] = rev_e["desc"].str.extract(r"Reversal of (GJ-\d{4}-\d+)")
m_ar = accr_e.merge(rev_e, left_on="Entry number", right_on="orig_eid", how="outer", suffixes=("_a", "_r"))
unrev_2025 = m_ar[(m_ar["ym_a"] < "2026-01") & (m_ar["Entry number_r"].isna())]
diff_amt = m_ar[m_ar["Entry number_r"].notna() & ((m_ar["amt_a"] - m_ar["amt_r"]).abs() > 0.01)]
print(f"Accruals={len(accr_e)} | Reversals={len(rev_e)} | 2025 accruals NEVER reversed={len(unrev_2025)} | Amount mismatch={len(diff_amt)}")
if len(unrev_2025):
    print(unrev_2025[["Entry number_a", "dt_a", "amt_a", "prep_a", "appr_a", "desc_a"]].to_string(index=False))
if len(diff_amt):
    print(diff_amt[["Entry number_a", "amt_a", "Entry number_r", "amt_r", "desc_a"]].to_string(index=False))

# Exact delegation window check for Clara, Cyrus, Kofi!
gen_e = gen.groupby("Entry number").agg(
    dt=("Date", "first"), amt=("Debit", "sum"), prep=("Preparer", "first"), appr=("Approver", "first"), desc=("Description", "first")
).reset_index()
for person in ["Clara N. Merwell", "Cyrus C. Halworth", "Kofi D. Mercombe"]:
    d_rows = deleg[deleg["To"].str.contains(person, na=False)]
    windows = [(str(r["Valid from"]).strip(), str(r["Valid to"]).strip(), str(r["Scope"])) for _, r in d_rows.iterrows()]
    sub = gen_e[gen_e["appr"] == person]
    bad = []
    for _, r in sub.iterrows():
        # For Kofi, he has base approval limit $50,000 when prep != Kofi! Only check self-approval OR >$50k!
        if person == "Kofi D. Mercombe":
            if r["prep"] != "Kofi D. Mercombe" and r["amt"] <= 50000:
                continue
        ok = any(vf <= r["dt"] <= vt for vf, vt, _ in windows)
        if not ok:
            bad.append(r)
    print(f"\nDelegation check for {person}: checked={len(sub)} | OUTSIDE valid delegation={len(bad)}")
    for r in bad[:25]:
        print(f"  OUT-DELEG: {r['Entry number']} {r['dt']} ${r['amt']:>10,.2f} | Prep={r['prep']} Appr={r['appr']} | {r['desc']}")

# Exact Inventory Stock Count adjustments (DR vs CR specifically on INVENTORY 001 Inventory!)
print("\nTRUE Inventory Stock Count Adjustments (DR vs CR on INVENTORY 001):")
stk_rows = df[(df["Source"] == "Inventory") & (df["Preparer"] != "SYSTEM") & (df["Account_clean"] == "INVENTORY 001 Inventory")].copy()
stk_rows["net"] = stk_rows["Debit"] - stk_rows["Credit"]
for _, r in stk_rows.sort_values("net").iterrows():
    print(f"  STK: {r['Entry number']} {r['Date']} net=${r['net']:>+11,.2f} | Prep={r['Preparer']} Appr={r['Approver']} | {r['Description']}")
print("\nStock count net total BY SITE across Q1..Q4:")
stk_rows["site"] = stk_rows["Description"].str.extract(r"(SITE-\d+)")
stk_rows["q"] = stk_rows["Description"].str.extract(r"(Q\d)")
print(stk_rows.pivot_table(index="site", columns="q", values="net", aggfunc="sum", fill_value=0.0).assign(TOTAL=lambda x: x.sum(axis=1)).to_string())
