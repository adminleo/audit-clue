"""
Quick zero-unit check of the final 5 explosive clues for Culprit #6:
1. The 3 self-approved Expense Claims!
2. ALL 93 GOODS AP invoices < $25k with an Approver — specifically NON-DUPLICATE ones (missing 3-way match / no stores log!!).
3. Side-by-side matrix of ALL 9 duplicate-AP suppliers (including Quorview, Estmont, Iskvard, Northfield!).
4. Part 5 of find_culprit6: ALL Q4 early-billed Sales invoices & Sales anomalies.
5. Check EVERY General Journal wire entity prepared by Kofi->Jordan for any hidden anomaly (date vs delegation, memo vs account, amount cliff).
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

s_by_emp = staff.set_index(staff["Employee no"].astype(str)).to_dict("index")
sup_cat = suppliers.set_index("Name")["Category"].to_dict()
discl_sups = set(discl["Supplier"].dropna())

print("=" * 80)
print("1. THE 3 SELF-APPROVED EXPENSE CLAIMS")
print("=" * 80)
exp_e = df[(df["Source"] == "Expense Claims") & (df["Credit"] > 0)].copy()
print(exp_e[exp_e["Preparer ID"] == exp_e["Approver ID"]][["Entry number", "d", "Credit", "Preparer", "Preparer ID", "Approver", "Memo"]].to_string(index=False))

print("\n" + "=" * 80)
print("2. NON-DUPLICATE GOODS AP INVOICES < $25k THAT HAVE AN APPROVER (FAILED 3-WAY MATCH?!)")
print("=" * 80)
ap = df[(df["Source"] == "Accounts Payable") & (df["acc"] == "AP 001 Accounts payable") & (df["Credit"] > 0)].copy()
ap["sup"] = ap["Memo"].str.extract(r"^(.+?)\s+inv\s+")
ap["inv_ref"] = ap["Memo"].str.extract(r"\sinv\s+(\S+)")
ap["amt"] = ap["Credit"]
ap["cat"] = ap["sup"].map(sup_cat)
cd = df[(df["Source"] == "Cash Disbursements") & (df["acc"] == "AP 001 Accounts payable")].copy()
cd["sup"] = cd["Memo"].str.extract(r"^AP pymt\s*-\s*(.+?)\s+inv\s+")
cd["inv_ref"] = cd["Memo"].str.extract(r"\sinv\s+(\S+)")
cd_m = cd.groupby(["sup", "inv_ref"])["dt"].min().to_dict()
ap["pay_dt"] = ap.apply(lambda r: cd_m.get((r["sup"], r["inv_ref"]), pd.NaT), axis=1)
ap["lag"] = (ap["pay_dt"] - ap["dt"]).dt.days
ap["is_dup_amt"] = ap.duplicated(subset=["sup", "amt"], keep=False)

g_nondup_appr = ap[(ap["cat"] == "goods") & (ap["amt"] < 25000) & (ap["Approver"].notna()) & (~ap["is_dup_amt"])].copy()
print(f"Total NON-DUPLICATE goods AP invoices < $25k with an Approver: {len(g_nondup_appr)}")
print(g_nondup_appr.groupby("sup").agg(
    cnt=("amt", "count"),
    tot=("amt", "sum"),
    med_lag=("lag", "median"),
    min_lag=("lag", "min"),
    discl=("sup", lambda s: s.iloc[0] in discl_sups),
    apprs=("Approver", lambda s: ",".join(sorted(set(s)))),
    sample=("Entry number", "first"),
).sort_values("cnt", ascending=False).to_string())

print("\n" + "=" * 80)
print("3. ALL DUPLICATE-AMOUNT AP SUPPLIERS SIDE-BY-SIDE (COMPARE TO CALLUM!)")
print("=" * 80)
dup_all = ap[ap["is_dup_amt"] & (~ap["sup"].isin(["Belham Cleaning LLC", "Lumhaven Cleaning Co"]))].copy()
for sup, g in dup_all.groupby("sup"):
    # Pair up by amt
    g = g.sort_values(["amt", "dt"])
    lags = []
    p1_lags, p2_lags = [], []
    second_eids = []
    for amt, pg in g.groupby("amt"):
        if len(pg) == 2:
            r1, r2 = pg.iloc[0], pg.iloc[1]
            lags.append((r2["dt"] - r1["dt"]).days)
            p1_lags.append(r1["lag"])
            p2_lags.append(r2["lag"])
            second_eids.append(r2["Entry number"])
    print(f"  {sup:<36} ({g['cat'].iloc[0]:<8}) | pairs={len(lags):2d} tot2=${g['amt'].sum()/2:>9,.2f} | Prep={sorted(set(g['Preparer']))} | gap={np.median(lags):4.1f}d | lag1={np.nanmedian(p1_lags):4.1f}d lag2={np.nanmedian(p2_lags):4.1f}d | 2nd_sample={second_eids[0] if second_eids else '-'}")

print("\n" + "=" * 80)
print("4. ALL Q4 EARLY-BILLED SALES INVOICES & SALES CHECKS")
print("=" * 80)
rev = df[(df["Source"] == "Sales") & (df["acc"].str.startswith("SERVICE REVENUE"))].copy()
rev["cust"] = rev["Memo"].str.extract(r"^(.+?)\s+(?:inv|credit note)\s+", flags=re.I)
rev["sr"] = rev["Memo"].str.extract(r"SR\s+(\d+)")
cogs = df[(df["Source"] == "Inventory") & (df["acc"].str.startswith("COGS")) & (df["Debit"] > 0)].copy()
cogs["inv"] = cogs["Memo"].str.extract(r"for\s+(INV-\d+)")
smap = cogs.groupby("inv")["d"].min().to_dict()
man_q4 = rev[(rev["Preparer"] != "SYSTEM") & (rev["Credit"] > 0) & (rev["d"] >= "2025-10-01") & (rev["d"] <= "2025-12-31")].sort_values("d")
for _, r in man_q4.iterrows():
    sh = smap.get(r["Document number"], "UNSHIPPED")
    sr_nm = s_by_emp.get(str(r["sr"]), {}).get("Name", "?")
    print(f"  EB-Q4: {r['Entry number']} {r['d']} -> ship={sh} | ${r['Credit']:>10,.2f} | {r['cust']:<34} | SR={r['sr']}({sr_nm}) | Prep={r['Preparer']}")

print("\nSales INVOICES (non-CN) with an Approver:", len(rev[(rev["Credit"] > 0) & (rev["Approver"].notna())]))
print("Sales entries with unusual Preparer:", len(rev[~rev["Preparer"].isin(["SYSTEM", "Laura E. Winwood", "Dev K. Mercombe"])]))

print("\n" + "=" * 80)
print("5. CHECK ALL 350 EMPLOYEES: ANY OTHER SALARY / TIMESHEET / TERMINATION ANOMALY?")
print("=" * 80)
# Check all 2025 leavers (last payslip < 2026-01) — how many had final pay vs regular pay after final pay?
wages = df[(df["Source"] == "Payroll") & (df["acc"] == "WAGES 001 Wages and salaries") & (df["Debit"] > 0)].copy()
wages["emp"] = wages["Memo"].str.extract(r"(\d{6})")
wages["is_final"] = wages["Memo"].str.contains("final", case=False, na=False)
for emp, g in wages.groupby("emp"):
    g = g.sort_values("ym")
    if g["is_final"].any():
        f_idx = g[g["is_final"]].index[0]
        after = g.loc[f_idx:].iloc[1:]
        if len(after):
            info = s_by_emp.get(emp, {})
            seq = [(r["ym"], round(r["Debit"], 2), "FIN" if r["is_final"] else "reg", r["Entry number"]) for _, r in g.loc[f_idx:].iterrows()]
            print(f"  AFTER-FIN: {emp} {info.get('Person ID')} {info.get('Name'):<20} ({info.get('Title'):<20}, mgr={info.get('Manager')}) -> {seq}")
