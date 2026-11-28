"""
Zero-unit deep check on:
1. Leslie K. Dunman (p-00115) — beat Q4 target ($3,928,700) by ONLY $5,604.23 ($3,934,304.23)!
   Inspect ALL her Q4 invoices (manual, REV 002, Dec 15-31, Nov $2.34M spike, new customers, unpaid invoices!).
2. Diego C. Blackley (p-00179) — Q4 invoices (manual, REV 002, Dec 15-31, top invoices) to pick best 1-unit PBC check!
3. ALL 8 Sales Reps: check Nov/Dec mega-invoices, REV 002 bursts, and ANY invoice where ship_dt > 2025-12-31 or ship_dt > invoice_dt!
4. ALL 16 Early-Billed Customers: check EXACT dates of ALL Q4 early-billed invoices & who is the SR & who released!
5. ALL 350 Staff: list ALL senior/privileged roles (Buyers, Dept Mgrs, Stores Supervisors, Finance, Sales, HR, Payroll, Execs)
   and check which roles have ZERO culprits yet!
6. Check ALL General/Property/Treasury/Inventory/AP entries for ANY other single-preparer or unusual pattern
   (e.g., Jordan G. Thornbrook, Mateo Y. Thornley, Robert E. Langman, Wei H. Fenton [Procurement Director!], Buyers!).
"""

from __future__ import annotations

import io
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

emp_map = staff.set_index(staff["Employee no"].astype(str))["Name"].to_dict()

rev = df[(df["Source"] == "Sales") & (df["acc"].str.startswith("SERVICE REVENUE")) & (df["Credit"] > 0)].copy()
rev["sr"] = rev["Memo"].str.extract(r"SR\s+(\d+)")
rev["cust"] = rev["Memo"].str.extract(r"^(.+?)\s+inv\s+")
cogs = df[(df["Source"] == "Inventory") & (df["acc"].str.startswith("COGS")) & (df["Debit"] > 0)].copy()
cogs["inv"] = cogs["Memo"].str.extract(r"for\s+(INV-\d+)")
smap = cogs.groupby("inv")["dt"].min().to_dict()
rev["ship"] = pd.to_datetime(rev["Document number"].map(smap))
rev["gap"] = (rev["ship"] - rev["dt"]).dt.days

# 1. LESLIE K. DUNMAN Q4 FULL DISSECTION
les = rev[(rev["sr"] == "428802") & (rev["d"] >= "2025-10-01") & (rev["d"] <= "2025-12-31")].sort_values("d")
print("=" * 80)
print(f"1. LESLIE K. DUNMAN (428802) Q4 DISSECTION: n={len(les)} sum=${les['Credit'].sum():,.2f} (Target=$3,928,700 -> +$5,604.23!)")
print("=" * 80)
print("\n--- Leslie Q4 MANUAL (Early-Billed, Preparer != SYSTEM) ---")
for _, r in les[les["Preparer"] != "SYSTEM"].iterrows():
    print(f"  MAN: {r['Entry number']} {r['d']} ship={str(r['ship'])[:10]} gap={r['gap']:>4.0f}d ${r['Credit']:>10,.2f} | {r['acc'][:19]} | {r['cust']:<34} | Prep={r['Preparer']}")

print("\n--- Leslie Q4 SERVICE REVENUE 002 (ALL!) ---")
for _, r in les[les["acc"].str.contains("002")].iterrows():
    print(f"  SV2: {r['Entry number']} {r['d']} ${r['Credit']:>10,.2f} | {r['cust']:<36} | Prep={r['Preparer']} | {r['Document number']}")

print("\n--- Leslie Q4 DEC 15-31 (ALL!) ---")
for _, r in les[les["d"] >= "2025-12-15"].iterrows():
    sh = str(r["ship"])[:10] if pd.notna(r["ship"]) else "NO-COGS"
    print(f"  DEC: {r['Entry number']} {r['d']} ship={sh} ${r['Credit']:>10,.2f} | {r['acc'][:19]} | {r['cust']:<34} | Prep={r['Preparer']}")

print("\n--- Leslie Q4 TOP 15 LARGEST INVOICES (WHY DID NOV HIT $2.34M?!) ---")
for _, r in les.sort_values("Credit", ascending=False).head(15).iterrows():
    sh = str(r["ship"])[:10] if pd.notna(r["ship"]) else "NO-COGS"
    print(f"  BIG: {r['Entry number']} {r['d']} ship={sh} ${r['Credit']:>11,.2f} | {r['acc'][:19]} | {r['cust']:<34} | Prep={r['Preparer']}")

# Check Leslie's Nov mega-invoices: did customers PAY them?!
cr = df[(df["Source"] == "Cash Receipts") & (df["acc"] == "AR 001 Accounts receivable")].copy()
cr["cust"] = cr["Memo"].str.extract(r"Deposit\s*-\s*(.+)$")
print("\n--- Checking payment status of Leslie's TOP 10 Q4 customers ---")
les_c = les.groupby("cust").agg(q4_n=("Credit", "count"), q4_rev=("Credit", "sum"), max_d=("d", "max"), sample=("Entry number", "last")).sort_values("q4_rev", ascending=False)
for cname, r in les_c.head(12).iterrows():
    c_cr = cr[(cr["cust"] == cname) & (cr["d"] >= "2025-11-01")]["Credit"].sum()
    c_all_rev = rev[rev["cust"] == cname]
    q123 = c_all_rev[(c_all_rev["d"] >= "2025-01-01") & (c_all_rev["d"] <= "2025-09-30")]["Credit"].sum()
    print(f"  {cname:<36} | Q1-Q3=${q123:>10,.2f} | Q4=${r['q4_rev']:>10,.2f} (n={r['q4_n']:2d}, last={r['max_d']}) | Paid>=Nov=${c_cr:>10,.2f} | {r['sample']}")

# 2. CHECK ALL 8 SALES REPS' Q4 MANUAL / REV002 / LAST-WEEK / CREDIT NOTES
print("\n" + "=" * 80)
print("2. ALL 8 SALES REPS: Q4 REV002, Q4 MANUAL EARLY-BILL, AND DIEGO C. BLACKLEY TOP Q4")
print("=" * 80)
q4 = rev[(rev["d"] >= "2025-10-01") & (rev["d"] <= "2025-12-31")].copy()
print("Q4 SERVICE REVENUE 002 by Sales Rep:")
for sr, g in q4[q4["acc"].str.contains("002")].groupby("sr"):
    d15 = g[g["d"] >= "2025-12-15"]
    print(f"  SR {sr} ({emp_map.get(sr,'?'):<20}): n={len(g):2d} tot=${g['Credit'].sum():>10,.2f} | Dec15-31: n={len(d15):2d} tot=${d15['Credit'].sum():>9,.2f}")

print("\nQ4 MANUAL EARLY-BILLED by Sales Rep:")
for sr, g in q4[q4["Preparer"] != "SYSTEM"].groupby("sr"):
    print(f"  SR {sr} ({emp_map.get(sr,'?'):<20}): n={len(g):2d} tot=${g['Credit'].sum():>10,.2f} | max_d={g['d'].max()} | max_ship={str(g['ship'].max())[:10]} | sample={g['Entry number'].iloc[-1]}")

print("\nDiego C. Blackley (541303) Q4 DEC 15-31 largest 10 invoices:")
dcb = q4[(q4["sr"] == "541303") & (q4["d"] >= "2025-12-15")].sort_values("Credit", ascending=False)
for _, r in dcb.head(10).iterrows():
    sh = str(r["ship"])[:10] if pd.notna(r["ship"]) else "NO-COGS"
    print(f"  DCB: {r['Entry number']} {r['d']} ship={sh} ${r['Credit']:>10,.2f} | {r['acc'][:19]} | {r['cust']:<34} | Prep={r['Preparer']}")

# 3. PRIVILEGED STAFF DIRECTORY OVERVIEW (WHO HAS NOT BEEN CAUGHT YET?)
print("\n" + "=" * 80)
print("3. ALL NON-OPERATOR/NON-TECH PRIVILEGED ROLES IN STAFF DIRECTORY")
print("=" * 80)
priv = staff[~staff["Title"].isin(["Machine operator", "Production technician", "Maintenance engineer", "Quality inspector", "Process engineer", "Mission-integration specialist", "Planner", "Stores operative", "Field service technician"])]
print(priv.sort_values(["Department", "Title", "Name"]).to_string(index=False))

# 4. CHECK SUPPLIER MONTHLY SPEND SPIKES / SUDDEN STOPS / PRICE-DRIFT CANDIDATES
print("\n" + "=" * 80)
print("4. TOP SUPPLIERS BY DEC/Q4 SURGE OR MONOTONIC GROWTH OR UNUSUAL FEATURES")
print("=" * 80)
ap = df[(df["Source"] == "Accounts Payable") & (df["acc"] == "AP 001 Accounts payable") & (df["Credit"] > 0)].copy()
ap["sup"] = ap["Memo"].str.extract(r"^(.+?)\s+inv\s+")
ap["inv_ref"] = ap["Memo"].str.extract(r"\sinv\s+(\S+)")
cd = df[(df["Source"] == "Cash Disbursements") & (df["acc"] == "AP 001 Accounts payable")].copy()
cd["sup"] = cd["Memo"].str.extract(r"^AP pymt\s*-\s*(.+?)\s+inv\s+")
cd["inv_ref"] = cd["Memo"].str.extract(r"\sinv\s+(\S+)")
cd_m = cd.groupby(["sup", "inv_ref"])["dt"].min().to_dict()
ap["pay_dt"] = ap.apply(lambda r: cd_m.get((r["sup"], r["inv_ref"]), pd.NaT), axis=1)
ap["lag"] = (ap["pay_dt"] - ap["dt"]).dt.days
discl_sups = set(discl["Supplier"].dropna())
sup_cat = suppliers.set_index("Name")["Category"].to_dict()

# Check ALL suppliers where >= 2 invoices are paid <= 5d AND NOT disclosed AND NOT already checked!
checked_sups = {
    "Pellwell Fasteners Ltd", "Belley Seals Co", "Quorport Consulting Inc", "Kilview Radiation Electronics Co",
    "Holwood Fasteners Inc", "Torwick Power Systems Inc", "Paxbridge Legal Services Co",
    "Vexford Security LLC", "Yarview Consulting Ltd", "Belham Cleaning LLC", "Lumhaven Cleaning Co",
    "Rinmill Seals Corp", "Zimdale Actuators Inc",
}
print("Remaining UNCHECKED, UNDISCLOSED suppliers with >= 2 fast pays (lag <= 5d when med >= 14d):")
for sup, g in ap.groupby("sup"):
    if sup in discl_sups or sup in checked_sups:
        continue
    med = g["lag"].median()
    f5 = g[g["lag"] <= 5]
    if med >= 14 and len(f5) >= 2:
        print(f"  FAST: {sup:<36} ({sup_cat.get(sup,'?'):<9}) | fast={len(f5)}/{len(g)} ({100*len(f5)/len(g):4.1f}%) | med={med:4.1f}d min={g['lag'].min():.0f}d | tot=${g['Credit'].sum():>10,.2f} | sample={f5['Entry number'].iloc[0]}")

print("\nRemaining UNCHECKED, UNDISCLOSED ALL-FAST suppliers (med <= 8d):")
for sup, g in ap.groupby("sup"):
    if sup in discl_sups or sup in checked_sups:
        continue
    med = g["lag"].median()
    if med <= 8:
        print(f"  ALLFAST: {sup:<36} ({sup_cat.get(sup,'?'):<9}) | n={len(g):3d} med={med:4.1f}d min={g['lag'].min():.0f}d max={g['lag'].max():.0f}d | tot=${g['Credit'].sum():>12,.2f} | sample={g['Entry number'].iloc[0]}")
