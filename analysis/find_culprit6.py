"""
Comprehensive zero-unit hunt for the FINAL culprit (#6 of 6) across ALL unexamined corners:
1. PAYROLL: ALL 2025 mid-year hires (first payslip >= 2025-02), ALL post-final payslips, ALL mid-year raises/jumps, ALL identical salaries!
2. EXPENSE CLAIMS: Duplicate exact fractional line amounts by same employee, wrong approver (not manager!), claims by Robin/Esme/Kenji/Mateo, weekend claims, burst claims!
3. GENERAL WIRES: Deep statistical profile of ALL 13 Kofi->Jordan wire entities + ALL Clara/Cyrus->Kofi entities + ANY unusual General entries!
4. AP & PROCUREMENT:
   - Unchecked duplicate-AP suppliers (Quorview, Estmont, Iskvard, Northfield) compared to Callum (Vexford/Yarview) & clean decoys (Holwood/Torwick/Paxbridge)
   - Tight threshold-cliff binomial test ([0.9*L, L) vs [L, 1.1*L)) across ALL 264 suppliers for $5k, $10k, $25k, $50k, $250k!
   - Goods AP invoices < $25,000 that HAVE an Approver (why?!) and Services AP invoices with NO approver!
   - Any AP invoice where Preparer != Aisha/Mei!
5. SALES / POL-REV:
   - Early-billed (manual) invoices clustered in LAST 15 DAYS of each quarter by Customer & Sales Rep!
   - Sales Credit Notes in FIRST 30 DAYS of each quarter / after year-end!
   - Any Sales entry where Approver != Signe/Aisha/Robert or Preparer != SYSTEM/Laura/Dev!
   - Check ALL customers whose sales suddenly exploded in Q4 or Dec 2025!
6. INVENTORY / PROPERTY / TREASURY / BANK:
   - Any anomalous single entry across the entire 45,165-entry ledger!
"""

from __future__ import annotations

import io
import re
import zipfile
from pathlib import Path
import numpy as np
import pandas as pd

from _paths import REPO_ROOT as ROOT, get_data_dir, get_cache_dir
df = pd.read_csv(get_data_dir() / "ledger.csv.gz", low_memory=False)
df["acc"] = df["Account"].astype(str).str.replace(r"^Source account\s+", "", regex=True)
df["dt"] = pd.to_datetime(df["Posting date"], format="%m/%d/%Y")
df["d"] = df["dt"].dt.strftime("%Y-%m-%d")
df["ym"] = df["dt"].dt.strftime("%Y-%m")
df["Debit"] = pd.to_numeric(df["Debit"], errors="coerce").fillna(0.0)
df["Credit"] = pd.to_numeric(df["Credit"], errors="coerce").fillna(0.0)

with zipfile.ZipFile(get_data_dir() / "records.zip") as zf:
    def rcsv(name: str) -> pd.DataFrame:
        raw = zf.read(name).decode("utf-8", errors="replace").replace("\r\n", "\n")
        lines = raw.split("\n")
        b = next((i for i, l in enumerate(lines) if l.strip() == ""), -1)
        return pd.read_csv(io.StringIO("\n".join(lines[b + 1 :]) if b >= 0 else raw))
    staff = rcsv("company/staff-directory.csv")
    suppliers = rcsv("company/supplier-list.csv")
    discl = rcsv("disclosures/all.csv")

staff["emp_s"] = staff["Employee no"].astype(str)
s_by_emp = staff.set_index("emp_s").to_dict("index")
s_by_pid = staff.set_index("Person ID").to_dict("index")

# ==============================================================================
# 1. PAYROLL DEEP SWEEP (ALL MID-YEAR HIRES, ALL RAISES, ALL LEAVERS)
# ==============================================================================
print("=" * 80)
print("1. PAYROLL DEEP SWEEP — ALL 2025 MID-YEAR HIRES & PAY JUMPS")
print("=" * 80)
wages = df[(df["Source"] == "Payroll") & (df["acc"] == "WAGES 001 Wages and salaries") & (df["Debit"] > 0)].copy()
wages["emp"] = wages["Memo"].str.extract(r"(\d{6})")
wages["is_final"] = wages["Memo"].str.contains("final", case=False, na=False)

# Expense claim counts per employee
exp_cnt = df[df["Source"] == "Expense Claims"].groupby("Preparer ID")["Entry number"].nunique().to_dict()

# Mid-year hires (first payslip >= 2025-02)
p_agg = wages.groupby("emp").agg(
    n=("Debit", "count"), first_ym=("ym", "min"), last_ym=("ym", "max"),
    min_w=("Debit", "min"), med_w=("Debit", "median"), max_w=("Debit", "max"),
    std_w=("Debit", "std"), first_eid=("Entry number", "first"), last_eid=("Entry number", "last"),
    preps=("Preparer", lambda s: ",".join(sorted(set(s.dropna())))),
    apprs=("Approver", lambda s: ",".join(sorted(set(s.dropna())))),
).reset_index()

mid_hires = p_agg[p_agg["first_ym"] >= "2025-02"].sort_values(["first_ym", "med_w"], ascending=[True, False])
print(f"ALL employees with FIRST payslip >= 2025-02 ({len(mid_hires)}):")
for _, r in mid_hires.iterrows():
    info = s_by_emp.get(r["emp"], {})
    pid = info.get("Person ID", "?")
    ec = exp_cnt.get(pid, 0)
    print(f"  HIRE: emp={r['emp']} {pid} {info.get('Name','?'):<22} | {info.get('Title','?'):<24} | mgr={info.get('Manager','?'):<7} | {r['first_ym']}..{r['last_ym']} (n={r['n']:2d}) | med=${r['med_w']:>8,.2f} std=${r['std_w'] if pd.notna(r['std_w']) else 0:>6,.1f} | exp={ec:2d} | {r['first_eid']}")

# Check ALL payroll preparers & approvers across ALL 4242 entries!
print("\nPayroll Preparers & Approvers breakdown:")
print(wages.groupby(["Preparer", "Approver"], dropna=False).size().to_string())

# Check employees whose monthly WAGES 001 jumped PERMANENTLY (e.g., last 3 mos median / first 3 mos median >= 1.15, excluding Sales reps!)
print("\nNon-Sales employees with H2/H1 WAGES jump >= 1.10:")
for emp, g in wages.groupby("emp"):
    info = s_by_emp.get(emp, {})
    if info.get("Title") == "Account executive":
        continue
    g = g[~g["is_final"]].sort_values("ym")
    if len(g) >= 6:
        h1 = g.iloc[:len(g)//2]["Debit"].median()
        h2 = g.iloc[len(g)//2:]["Debit"].median()
        if h1 > 0 and h2 / h1 >= 1.10:
            print(f"  RAISE: {emp} {info.get('Name','?'):<22} ({info.get('Title','?')}) H1=${h1:,.2f} -> H2=${h2:,.2f} ({h2/h1:.2f}x) | {g['Entry number'].iloc[-1]}")

# Check employees paid with ZERO std dev (exact identical salary every month) who are hourly/production/tech?
print("\nNon-salaried (Machine op / Prod tech / Maint / Quality / Stores) with std == 0 (no overtime variation ever!):")
for _, r in p_agg[p_agg["n"] >= 4].iterrows():
    info = s_by_emp.get(r["emp"], {})
    if r["std_w"] == 0 and info.get("Title") in ("Machine operator", "Production technician", "Maintenance engineer", "Quality inspector", "Stores operative"):
        print(f"  FLAT-PAY: {r['emp']} {info.get('Person ID')} {info.get('Name'):<22} ({info.get('Title')}) n={r['n']} pay=${r['med_w']:,.2f} {r['first_eid']}")

# ==============================================================================
# 2. EXPENSE CLAIMS DEEP SWEEP — DUPLICATE RECEIPTS, WRONG APPROVER, SAME-DAY BURSTS!
# ==============================================================================
print("\n" + "=" * 80)
print("2. EXPENSE CLAIMS — DUPLICATE EXACT LINE AMOUNTS, WRONG APPROVERS, CLUSTERS")
print("=" * 80)
exp_l = df[(df["Source"] == "Expense Claims") & (df["Debit"] > 0)].copy()
exp_l["is_int"] = (exp_l["Debit"] % 1.0 == 0.0)
# Exact same non-integer amount (>= $25) claimed >= 2 times by SAME employee!
frac_l = exp_l[(~exp_l["is_int"]) & (exp_l["Debit"] >= 25.0)]
dup_exp = frac_l.groupby(["Preparer", "Preparer ID", "Debit"]).agg(
    cnt=("Entry number", "count"),
    n_entries=("Entry number", "nunique"),
    dates=("d", lambda s: ",".join(sorted(s))),
    eids=("Entry number", lambda s: ",".join(sorted(set(s)))),
    accs=("acc", lambda s: ",".join(sorted(set(s)))),
).reset_index()
dup_exp_m = dup_exp[dup_exp["n_entries"] >= 2].sort_values(["cnt", "Debit"], ascending=False)
print(f"EXACT SAME fractional expense amount (>= $25) across >= 2 DIFFERENT claims by SAME employee: {len(dup_exp_m)}")
if len(dup_exp_m):
    print(dup_exp_m.head(35).to_string(index=False))
    print("\nCount of duplicate-amount claims BY EMPLOYEE:")
    print(dup_exp_m.groupby(["Preparer", "Preparer ID"]).agg(pairs=("cnt", "count"), tot_dup_lines=("cnt", "sum"), tot_amt=("Debit", "sum")).sort_values("pairs", ascending=False).head(15).to_string())

# Check Expense Claim Approvers vs Manager in staff-directory.csv!
exp_e = df[(df["Source"] == "Expense Claims") & (df["Credit"] > 0)].copy()
exp_e["mgr_pid"] = exp_e["Preparer ID"].map(lambda x: s_by_pid.get(x, {}).get("Manager", "?"))
exp_e["mgr_name"] = exp_e["mgr_pid"].map(lambda x: s_by_pid.get(x, {}).get("Name", "?"))
# Under $500 should be approved by Manager; >= $500 approved by second approver (e.g. skip-level)
wrong_appr_u500 = exp_e[(exp_e["Credit"] < 500) & (exp_e["Approver ID"] != exp_e["mgr_pid"])]
print(f"\nExpense claims < $500 NOT approved by employee's direct manager: {len(wrong_appr_u500)}")
if len(wrong_appr_u500):
    print(wrong_appr_u500.groupby(["Preparer", "Preparer ID", "mgr_name", "Approver", "Approver ID"]).agg(cnt=("Credit", "count"), tot=("Credit", "sum"), sample=("Entry number", "first")).to_string())

# Check Expense claims >= $500 approved ONLY by direct manager (bypassed 2nd approval!!)!
bypass_2nd = exp_e[(exp_e["Credit"] >= 500) & (exp_e["Approver ID"] == exp_e["mgr_pid"])]
print(f"\nExpense claims >= $500 approved ONLY by direct manager (bypassed 2nd approval?!): {len(bypass_2nd)}")
if len(bypass_2nd):
    print(bypass_2nd[["Entry number", "d", "Credit", "Preparer", "Approver", "Memo"]].head(20).to_string(index=False))

# Check Expense claims self-approved (Preparer == Approver)!
self_exp = exp_e[exp_e["Preparer ID"] == exp_e["Approver ID"]]
print(f"\nSelf-approved Expense claims: {len(self_exp)}")

# Check Robin P. Fenfield, Esme D. Northwell, Kenji D. Oakley, Mateo D. Garwick exact line amounts!
print("\nChecking fractional vs integer claim totals in [$450, $500) for Field Service:")
for nm in ["Emil K. Merwood", "Robin P. Fenfield", "Esme D. Northwell", "Kenji D. Oakley", "Mateo D. Garwick", "Leslie K. Dunman"]:
    sub = exp_e[(exp_e["Preparer"] == nm) & (exp_e["Credit"] >= 450) & (exp_e["Credit"] < 500)]
    n_int = (sub["Credit"] % 1.0 == 0).sum()
    n_frac = (sub["Credit"] % 1.0 != 0).sum()
    # Also check how many lines inside those claims are integer (daily allowance!) vs fractional
    sub_l = exp_l[exp_l["Entry number"].isin(sub["Entry number"])]
    l_int = (sub_l["Debit"] % 1.0 == 0).sum()
    l_frac = (sub_l["Debit"] % 1.0 != 0).sum()
    print(f"  {nm:<20}: claims=$450-499 total={len(sub):2d} (int_tot={n_int:2d}, frac_tot={n_frac:2d}) | lines: int={l_int:2d}, frac={l_frac:2d} | sample={sub['Entry number'].iloc[0] if len(sub) else '-'}")

# ==============================================================================
# 3. GENERAL WIRES: ALL 13 KOFI->JORDAN ENTITIES DEEP COMPARISON
# ==============================================================================
print("\n" + "=" * 80)
print("3. GENERAL WIRES: DEEP COMPARISON OF ALL 13 KOFI->JORDAN WIRE ENTITIES")
print("=" * 80)
gen_w = df[(df["Source"] == "General") & (df["acc"].str.startswith("CASH")) & (df["Credit"] > 0)].copy()
gen_dr = df[(df["Source"] == "General") & (df["Debit"] > 0)].groupby("Entry number")["acc"].first().to_dict()
gen_w["dr_acc"] = gen_w["Entry number"].map(gen_dr)
kj = gen_w[(gen_w["Preparer"] == "Kofi D. Mercombe") & (gen_w["Approver"] == "Jordan G. Thornbrook")].copy()
kj["desc_rest"] = kj["Memo"].str.replace(r"^Wire payment\s*-\s*", "", regex=True)
print(kj.groupby("desc_rest").agg(
    cnt=("Credit", "count"), tot=("Credit", "sum"), min_a=("Credit", "min"), med_a=("Credit", "median"), max_a=("Credit", "max"),
    gt50k=("Credit", lambda s: (s > 50000).sum()),
    first_d=("d", "min"), last_d=("d", "max"),
    dr_acc=("dr_acc", "first"), sample=("Entry number", "first"),
).sort_values("cnt", ascending=False).to_string())

# Also check ALL General entries where Preparer is NOT Clara/Cyrus/Kofi/SYSTEM!
gen_odd_p = df[(df["Source"] == "General") & (~df["Preparer"].isin(["Clara N. Merwell", "Cyrus C. Halworth", "Kofi D. Mercombe", "SYSTEM"]))]
print(f"\nGeneral entries with unusual Preparer: {len(gen_odd_p)}")

# ==============================================================================
# 4. AP DUPLICATES (UNCHECKED 4 SUPPLIERS) + GOODS APPROVER ANOMALY + TIGHT CLIFF TEST
# ==============================================================================
print("\n" + "=" * 80)
print("4. AP DUPLICATES (4 UNCHECKED SUPPLIERS), GOODS APPROVER ANOMALY, TIGHT CLIFF")
print("=" * 80)
ap = df[(df["Source"] == "Accounts Payable") & (df["acc"] == "AP 001 Accounts payable") & (df["Credit"] > 0)].copy()
ap["sup"] = ap["Memo"].str.extract(r"^(.+?)\s+inv\s+")
ap["inv_ref"] = ap["Memo"].str.extract(r"\sinv\s+(\S+)")
ap["amt"] = ap["Credit"]
sup_cat = suppliers.set_index("Name")["Category"].to_dict()
ap["cat"] = ap["sup"].map(sup_cat)
cd = df[(df["Source"] == "Cash Disbursements") & (df["acc"] == "AP 001 Accounts payable")].copy()
cd["sup"] = cd["Memo"].str.extract(r"^AP pymt\s*-\s*(.+?)\s+inv\s+")
cd["inv_ref"] = cd["Memo"].str.extract(r"\sinv\s+(\S+)")
cd_m = cd.groupby(["sup", "inv_ref"]).agg(pdt=("d", "first"), peid=("Entry number", "first")).to_dict("index")

for sname in ["Quorview Staffing Co", "Estmont Castings Co", "Iskvard Actuators Co", "Northfield Radiation Electronics Inc"]:
    sub = ap[ap["sup"] == sname]
    dups = sub[sub.duplicated("amt", keep=False)].sort_values(["amt", "d"])
    print(f"\n--- Duplicate-amount pairs for {sname} (rows={len(dups)}) ---")
    for _, r in dups.iterrows():
        pi = cd_m.get((r["sup"], r["inv_ref"]), {})
        print(f"  {r['Entry number']} {r['d']} inv={r['inv_ref']:<14} ${r['amt']:>10,.2f} | paid={pi.get('pdt','?')} ({pi.get('peid','?')}) | Prep={r['Preparer']} Appr={r['Approver']}")

# Check GOODS AP invoices < $25,000 that HAVE an Approver!
ap_g_appr = ap[(ap["cat"] == "goods") & (ap["amt"] < 25000) & (ap["Approver"].notna())]
print(f"\nGOODS AP invoices < $25,000 that HAVE an Approver: {len(ap_g_appr)} (out of {len(ap[(ap['cat']=='goods')&(ap['amt']<25000)])})")
if len(ap_g_appr):
    print(ap_g_appr.groupby(["sup", "Approver"]).agg(cnt=("amt", "count"), tot=("amt", "sum"), max_a=("amt", "max"), sample=("Entry number", "first")).sort_values("cnt", ascending=False).head(25).to_string())

# Check SERVICES AP invoices with NO Approver!
ap_s_noappr = ap[(ap["cat"] == "services") & (ap["Approver"].isna())]
print(f"\nSERVICES AP invoices with NO Approver: {len(ap_s_noappr)}")
if len(ap_s_noappr):
    print(ap_s_noappr.head(15)[["Entry number", "d", "sup", "amt", "Preparer"]].to_string(index=False))

# TIGHT CLIFF TEST: [0.90*L, L) vs [L, 1.10*L) across ALL 264 suppliers!
print("\nTIGHT THRESHOLD CLIFF TEST ([0.90*L, L) count >= 3 and [L, 1.15*L) == 0):")
for L in [5000, 10000, 25000, 50000, 250000]:
    for sup, g in ap.groupby("sup"):
        b = ((g["amt"] >= 0.90 * L) & (g["amt"] < L)).sum()
        a = ((g["amt"] >= L) & (g["amt"] < 1.15 * L)).sum()
        if b >= 3 and a == 0:
            print(f"  CLIFF ${L:>7,}: {sup:<36} ({g['cat'].iloc[0]:<9}) n={len(g):3d} | below={b} above={a} max=${g['amt'].max():>10,.2f} | sample={g[(g['amt']>=0.90*L)&(g['amt']<L)]['Entry number'].iloc[0]}")

# ==============================================================================
# 5. SALES: QUARTER-END EARLY BILLING, CREDIT NOTES, AND MASSIVE DECEMBER CUSTOMERS
# ==============================================================================
print("\n" + "=" * 80)
print("5. SALES: EARLY BILLING BY QUARTER-END & CREDIT NOTE CLUSTERS")
print("=" * 80)
rev = df[(df["Source"] == "Sales") & (df["acc"].str.startswith("SERVICE REVENUE"))].copy()
rev["cust"] = rev["Memo"].str.extract(r"^(.+?)\s+(?:inv|credit note)\s+", flags=re.I)
rev["sr"] = rev["Memo"].str.extract(r"SR\s+(\d+)")
# Check ALL manual (early-billed) invoices in Q4 by exact date & customer!
man_q4 = rev[(rev["Preparer"] != "SYSTEM") & (rev["Credit"] > 0) & (rev["d"] >= "2025-10-01") & (rev["d"] <= "2025-12-31")].sort_values("d")
cogs = df[(df["Source"] == "Inventory") & (df["acc"].str.startswith("COGS")) & (df["Debit"] > 0)].copy()
cogs["inv"] = cogs["Memo"].str.extract(r"for\s+(INV-\d+)")
smap = cogs.groupby("inv")["d"].min().to_dict()
print(f"ALL Q4 2025 Manual Early-Billed Invoices ({len(man_q4)}):")
for _, r in man_q4.iterrows():
    sh = smap.get(r["Document number"], "UNSHIPPED")
    sr_nm = s_by_emp.get(str(r["sr"]), {}).get("Name", "?")
    print(f"  EB-Q4: {r['Entry number']} {r['d']} -> ship={sh} | ${r['Credit']:>10,.2f} | {r['cust']:<34} | SR={r['sr']}({sr_nm}) | Prep={r['Preparer']}")

# Check ALL Sales invoices with unusual Preparer or Approver (non-CN)!
sales_inv_appr = rev[(rev["Credit"] > 0) & (rev["Approver"].notna())]
print(f"\nSales INVOICES (non-CN) with an Approver: {len(sales_inv_appr)}")
sales_odd_prep = rev[~rev["Preparer"].isin(["SYSTEM", "Laura E. Winwood", "Dev K. Mercombe"])]
print(f"Sales entries with unusual Preparer: {len(sales_odd_prep)}")
