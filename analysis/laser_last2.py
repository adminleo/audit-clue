"""
Laser-focused zero-unit anomaly detector to pinpoint the EXACT top candidates for Culprits #5 and #6:
1. Sales Reps monthly revenue (2025-01..2026-01), SERVICE REVENUE 002 by rep & month, Q4/Dec surges vs Jan slump!
2. ALL 7 over-limit Sales Credit Notes (Signe H. Marlcombe > $25k [6], Aisha R. Garcombe > $250k [1])!
3. ALL 16 Early-Billed Customers: what % of their invoices are early-billed vs SYSTEM? Which quarter-ends do they spike?
4. ALL 111 Credit Notes by Sales Rep & Customer (including ratio of CN$ / Revenue$)!
5. ALL Suppliers newly active in 2025 (0 opening_items AND first_dt >= 2025-01-15) NOT in disclosures/all.csv!
6. ALL 7 Jorbrook Architects wires + ALL non-supplier General wires with single preparer or unusual pattern!
7. ALL 429 Reclasses: check if ANY reclass touches a Balance Sheet account (Inventory, Fixed Asset, Prepaid, AR, AP, Cash, Accrued)!
8. ALL 844 Bank entries: check all unique memo patterns!
9. ALL Expense Claims >= $450 & < $500: separate INTEGER (daily allowance) vs FRACTIONAL for Kenji, Mateo, Robin, Esme!
10. ALL 264 Suppliers: check sudden 2025 spend surges (Q4 vs Q1-Q3, H2 vs H1) AND check invoice-count bursts!
"""

from __future__ import annotations

import io
import re
import zipfile
from pathlib import Path
import numpy as np
import pandas as pd

from _paths import REPO_ROOT as ROOT, get_data_dir, get_cache_dir
zpath = get_data_dir() / "records.zip"
df = pd.read_csv(get_data_dir() / "ledger.csv.gz", low_memory=False)
df["Account_clean"] = df["Account"].astype(str).str.replace(r"^Source account\s+", "", regex=True)
df["Description"] = df["Memo"].astype(str)
df["Date_dt"] = pd.to_datetime(df["Posting date"], format="%m/%d/%Y")
df["Date"] = df["Date_dt"].dt.strftime("%Y-%m-%d")
df["ym"] = df["Date_dt"].dt.strftime("%Y-%m")
df["Debit"] = pd.to_numeric(df["Debit"], errors="coerce").fillna(0.0)
df["Credit"] = pd.to_numeric(df["Credit"], errors="coerce").fillna(0.0)

with zipfile.ZipFile(zpath) as zf:
    def rcsv(name: str) -> pd.DataFrame:
        raw = zf.read(name).decode("utf-8", errors="replace").replace("\r\n", "\n")
        lines = raw.split("\n")
        b = next((i for i, l in enumerate(lines) if l.strip() == ""), -1)
        return pd.read_csv(io.StringIO("\n".join(lines[b + 1 :]) if b >= 0 else raw))
    staff = rcsv("company/staff-directory.csv")
    suppliers = rcsv("company/supplier-list.csv")
    customers = rcsv("company/customer-list.csv")
    discl = rcsv("disclosures/all.csv")
    open_items = rcsv("opening_items/all.csv")

emp_map = staff.set_index(staff["Employee no"].astype(str))["Name"].to_dict()
emp_pid = staff.set_index(staff["Employee no"].astype(str))["Person ID"].to_dict()

# ==============================================================================
# 1. SALES REPS MONTHLY REVENUE & SERVICE REVENUE 002 & OVER-LIMIT CREDIT NOTES
# ==============================================================================
print("=" * 80)
print("1. SALES REPS MONTHLY REVENUE (REV 001 + REV 002), DEC SPIKE, JAN DROP, CN RATES")
print("=" * 80)
rev = df[(df["Source"] == "Sales") & (df["Account_clean"].str.startswith("SERVICE REVENUE"))].copy()
rev["cust"] = rev["Description"].str.extract(r"^(.+?)\s+(?:inv|credit note)\s+", flags=re.I)
rev["sr"] = rev["Description"].str.extract(r"SR\s+(\d+)")
rev["is_cn"] = rev["Debit"] > 0
rev["net"] = rev["Credit"] - rev["Debit"]

invs = rev[~rev["is_cn"]].copy()
piv = invs.pivot_table(index="sr", columns="ym", values="Credit", aggfunc="sum", fill_value=0.0)
piv["name"] = piv.index.map(lambda x: emp_map.get(x, "?"))
piv["avg_11"] = piv[[c for c in piv.columns if c.startswith("2025-") and c != "2025-12"]].mean(axis=1)
piv["dec_ratio"] = piv["2025-12"] / piv["avg_11"]
piv["jan_vs_dec"] = piv["2026-01"] / piv["2025-12"]
print("Gross Sales by Sales Rep x Month ($k):")
for sr, r in piv.iterrows():
    ms = " ".join(f"{c[5:]}:{r[c]/1000:5.0f}" for c in sorted([x for x in piv.columns if x.startswith("202")]))
    print(f"  {sr} {r['name']:<20} | {ms} | Dec/Avg={r['dec_ratio']:.2f}x Jan/Dec={r['jan_vs_dec']:.2f}x")

print("\nSERVICE REVENUE 002 (Installation & Service — NO COGS!) by Sales Rep x Month:")
rev2 = invs[invs["Account_clean"].str.contains("002")]
p2 = rev2.pivot_table(index="sr", columns="ym", values="Credit", aggfunc="sum", fill_value=0.0)
for sr, r in p2.iterrows():
    ms = " ".join(f"{c[5:]}:{r[c]/1000:4.0f}" for c in sorted(p2.columns))
    print(f"  {sr} {emp_map.get(sr,'?'):<20} | {ms}")

print("\nALL Sales Credit Notes with Gross AR amount > $25,000 (over Signe's limit) or unusual approver:")
sales_ar = df[(df["Source"] == "Sales") & (df["Account_clean"] == "AR 001 Accounts receivable") & (df["Credit"] > 0)].copy()
for _, r in sales_ar[sales_ar["Credit"] > 25000].sort_values("Credit", ascending=False).iterrows():
    print(f"  BIG-CN: {r['Entry number']} {r['Date']} ${r['Credit']:>11,.2f} | Prep={r['Preparer']} Appr={r['Approver']} | {r['Description']}")

print("\nEarly-billed (manual) invoices by MONTH (checking quarter-end spikes!):")
man_inv = invs[invs["Preparer"] != "SYSTEM"].copy()
print(man_inv.groupby(["ym", "Preparer"]).agg(cnt=("Credit", "count"), tot=("Credit", "sum")).unstack(fill_value=0).to_string())

print("\nFor the 16 Early-Billed Customers: Early-Billed vs SYSTEM invoice counts!")
eb_custs = sorted(man_inv["cust"].unique())
for c in eb_custs:
    sub = invs[invs["cust"] == c]
    m_sub = sub[sub["Preparer"] != "SYSTEM"]
    s_sub = sub[sub["Preparer"] == "SYSTEM"]
    srs = sorted(set(sub["sr"].dropna()))
    print(f"  EB-CUST: {c:<35} | SR={srs} ({emp_map.get(srs[0],'?') if srs else '?'}) | manual={len(m_sub):2d} (${m_sub['Credit'].sum():>10,.2f}) | SYSTEM={len(s_sub):2d} (${s_sub['Credit'].sum():>10,.2f}) | Prep={sorted(set(m_sub['Preparer']))}")

# Check ALL Credit Notes matched to original invoice: count by Sales Rep & % of revenue!
cns = rev[rev["is_cn"]].copy()
cn_by_sr = []
for _, r in cns.iterrows():
    cand = invs[(invs["cust"] == r["cust"]) & (invs["Date"] <= r["Date"]) & ((invs["Credit"] - r["Debit"]).abs() < 0.05)].sort_values("Date", ascending=False)
    if len(cand):
        i0 = cand.iloc[0]
        cn_by_sr.append({"sr": i0["sr"], "cust": r["cust"], "inv_dt": i0["Date"], "cn_dt": r["Date"], "amt": r["Debit"], "inv_prep": i0["Preparer"], "cn_prep": r["Preparer"], "cn_appr": r["Approver"], "inv_eid": i0["Entry number"], "cn_eid": r["Entry number"]})
cndf = pd.DataFrame(cn_by_sr)
print("\nCredit Notes by Sales Rep (ALL 111):")
print(cndf.groupby("sr").agg(
    name=("sr", lambda s: emp_map.get(s.iloc[0], "?")),
    cn_cnt=("amt", "count"),
    cn_tot=("amt", "sum"),
    man_inv_cn=("inv_prep", lambda s: (s != "SYSTEM").sum()),
).to_string())
print("\nCredit Notes whose ORIGINAL invoice was MANUAL (early-billed!):")
print(cndf[cndf["inv_prep"] != "SYSTEM"].to_string(index=False))

# ==============================================================================
# 2. SUPPLIERS NEWLY ACTIVE IN 2025 (0 OPENING ITEMS & NOT DISCLOSED!)
# ==============================================================================
print("\n" + "=" * 80)
print("2. SUPPLIERS WITH 0 OPENING ITEMS IN 2024 & NOT IN DISCLOSURES")
print("=" * 80)
ap_inv = df[(df["Source"] == "Accounts Payable") & (df["Account_clean"] == "AP 001 Accounts payable") & (df["Credit"] > 0)].copy()
ap_inv["sup"] = ap_inv["Description"].str.extract(r"^(.+?)\s+inv\s+")
ap_inv["inv_ref"] = ap_inv["Description"].str.extract(r"\sinv\s+(\S+)")
ap_inv["amt"] = ap_inv["Credit"]
cd = df[(df["Source"] == "Cash Disbursements") & (df["Account_clean"] == "AP 001 Accounts payable")].copy()
cd["sup"] = cd["Description"].str.extract(r"^AP pymt\s*-\s*(.+?)\s+inv\s+")
cd["inv_ref"] = cd["Description"].str.extract(r"\sinv\s+(\S+)")
cd_m = cd.groupby(["sup", "inv_ref"])["Date_dt"].min().to_dict()
ap_inv["pay_dt"] = ap_inv.apply(lambda r: cd_m.get((r["sup"], r["inv_ref"]), pd.NaT), axis=1)
ap_inv["lag"] = (ap_inv["pay_dt"] - ap_inv["Date_dt"]).dt.days

oi_pay = open_items[open_items["Type"] == "payable"].copy()
oi_sups = set(oi_pay["Party"].str.extract(r"^(.+?)\s+\(supplier-")[0].dropna())
discl_sups = set(discl["Supplier"].dropna())
sup_cat = suppliers.set_index("Name")["Category"].to_dict()

sg = ap_inv.groupby("sup").agg(
    n=("amt", "count"), tot=("amt", "sum"), med=("amt", "median"), max_a=("amt", "max"),
    first=("Date", "min"), last=("Date", "max"), med_lag=("lag", "median"), min_lag=("lag", "min"),
    fast5=("lag", lambda s: (s <= 5).sum()),
    sample=("Entry number", "first"),
).reset_index()
sg["cat"] = sg["sup"].map(sup_cat)
sg["in_oi"] = sg["sup"].isin(oi_sups)
sg["discl"] = sg["sup"].isin(discl_sups)

new_undiscl = sg[(~sg["in_oi"]) & (~sg["discl"]) & (sg["first"] >= "2025-01-15")].sort_values("tot", ascending=False)
print(f"Suppliers with 0 opening_items, NOT disclosed, first_dt >= 2025-01-15: {len(new_undiscl)}")
print(new_undiscl.head(35).to_string(index=False))

# Check ALL suppliers with 0 opening_items AND n >= 10 (even if started Jan 2-14!)
no_oi_big = sg[(~sg["in_oi"]) & (~sg["discl"]) & (sg["n"] >= 10)].sort_values("tot", ascending=False)
print(f"\nALL undisclosed suppliers with 0 opening_items & n >= 10 ({len(no_oi_big)}):")
print(no_oi_big.head(25).to_string(index=False))

# ==============================================================================
# 3. JORBROOK ARCHITECTS & NON-SUPPLIER GENERAL WIRES DETAIL
# ==============================================================================
print("\n" + "=" * 80)
print("3. JORBROOK ARCHITECTS & RECURRING NON-SUPPLIER WIRES PATTERN CHECK")
print("=" * 80)
gen_w = df[(df["Source"] == "General") & (df["Account_clean"].str.startswith("CASH")) & (df["Credit"] > 0)].copy()
jb = gen_w[gen_w["Description"].str.contains("Jorbrook", na=False)].sort_values("Date")
print("ALL Jorbrook Architects wires:")
print(jb[["Entry number", "Date", "Credit", "Preparer", "Approver", "Description"]].to_string(index=False))

# Check which non-supplier wire entities have ONLY ONE preparer (with cnt >= 4)!
gen_w["desc_rest"] = gen_w["Description"].str.replace(r"^Wire payment\s*-\s*", "", regex=True)
known_sups = set(suppliers["Name"])
def strip_suf(s: str):
    for suf in [" settlement of account", " settlement instalment", " membership dues", " monthly retainer", " per agreement", " service fee", " rent"]:
        if s.lower().endswith(suf):
            return s[:-len(suf)].strip()
    return s
gen_w["entity"] = gen_w["desc_rest"].apply(strip_suf)
# Also grab debit account for each wire!
gen_dr = df[(df["Source"] == "General") & (df["Debit"] > 0)].groupby("Entry number")["Account_clean"].first().to_dict()
gen_w["dr_acc"] = gen_w["Entry number"].map(gen_dr)
ns_rec = gen_w[(~gen_w["entity"].isin(known_sups)) & (~gen_w["entity"].str.contains("Tax|Revenue|Zimvard|relocation", case=False))]
print("\nALL non-supplier wire entities (cnt >= 2) with debit account, preparers, approvers:")
print(ns_rec.groupby("entity").filter(lambda g: len(g) >= 2).groupby("entity").agg(
    cnt=("Credit", "count"), tot=("Credit", "sum"),
    dr_accs=("dr_acc", lambda s: ",".join(sorted(set(s.dropna())))),
    preps=("Preparer", lambda s: ",".join(sorted(set(s.dropna())))),
    apprs=("Approver", lambda s: ",".join(sorted(set(s.dropna())))),
    sample=("Entry number", "first"),
).sort_values("cnt", ascending=False).to_string())

# ==============================================================================
# 4. RECLASSES TOUCHING BALANCE SHEET, BANK ENTRIES, EXPENSE CLAIMS FIELD SERVICE
# ==============================================================================
print("\n" + "=" * 80)
print("4. RECLASSES, BANK ENTRIES, AND EXPENSE CLAIMS CHECK")
print("=" * 80)
recl = df[(df["Source"] == "General") & (df["Description"].str.contains("Reclass", case=False, na=False))]
print("ALL unique accounts touched by Reclass entries:")
print(recl.groupby("Account_clean").agg(cnt=("Debit", "count"), dr=("Debit", "sum"), cr=("Credit", "sum")).to_string())

bank = df[df["Source"] == "Bank"].copy()
bank["pat"] = bank["Description"].str.replace(r"\d{4}-\d{2}", "YYYY-MM", regex=True).str.replace(r"\d+", "N", regex=True)
print("\nALL Bank Source memo patterns:")
print(bank.groupby(["pat", "Account_clean"]).agg(cnt=("Debit", "count"), dr=("Debit", "sum"), cr=("Credit", "sum")).to_string())

# Check Kenji D. Oakley, Mateo D. Garwick, Robin P. Fenfield, Esme D. Northwell, Rafael N. Blackmore fractional vs integer claims in [$450, $500)!
exp = df[(df["Source"] == "Expense Claims") & (df["Credit"] > 0)].copy()
exp["is_int"] = (exp["Credit"] % 1.0 == 0.0)
u5 = exp[(exp["Credit"] >= 450) & (exp["Credit"] < 500)]
print("\nClaims in [$450, $500) split by INTEGER vs FRACTIONAL:")
print(u5.groupby(["Preparer", "Approver", "is_int"]).agg(cnt=("Credit", "count"), tot=("Credit", "sum"), sample=("Entry number", "first")).unstack(fill_value=0).to_string())
