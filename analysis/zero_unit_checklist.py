"""
Quick ZERO-UNIT targeted checks before spending surgical PBC units:
1. ALL employees with 'final pay' -> check if ANY paid after leaving!
2. ALL 8 Sales Reps monthly payroll (bonuses across all 13 months) & Q4 revenue
3. Supplier mid-year shifts (lag shift, volume spike, unusual invoice patterns)
4. Non-supplier Kofi/Cyrus wire dates vs delegations
5. Covenant certificate math vs Trial Balance 2025
6. Expense claim deep profile of top suspects (Diego Blackley, Aisha Langwell, Omar Carrman, Emil Merwood, Leslie Bradwell, Mateo, Robert)
7. Check ALL duplicate-suffix AP invoices by supplier & preparer (Paxbridge Aisha vs Mei)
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
df["Account"] = df["Account"].astype(str).str.replace(r"^Source account\s+", "", regex=True)
df["dt"] = pd.to_datetime(df["Posting date"], format="%m/%d/%Y")
df["ym"] = df["dt"].dt.strftime("%Y-%m")
df["Debit"] = pd.to_numeric(df["Debit"], errors="coerce").fillna(0.0)
df["Credit"] = pd.to_numeric(df["Credit"], errors="coerce").fillna(0.0)

zf = zipfile.ZipFile(get_data_dir() / "records.zip")
def rcsv(name: str) -> pd.DataFrame:
    raw = zf.read(name).decode("utf-8", errors="replace").replace("\r\n", "\n")
    lines = raw.split("\n")
    b = next((i for i, l in enumerate(lines) if l.strip() == ""), -1)
    return pd.read_csv(io.StringIO("\n".join(lines[b + 1 :]) if b >= 0 else raw))

staff = rcsv("company/staff-directory.csv")
staff_by_emp = staff.set_index(staff["Employee no"].astype(str)).to_dict("index")
staff_by_pid = staff.set_index("Person ID").to_dict("index")

print("=== 1. ALL EMPLOYEES WITH 'final pay' IN PAYROLL ===")
pay = df[(df["Source"] == "Payroll") & (df["Account"].str.startswith("WAGES")) & (df["Debit"] > 0)].copy()
pay["emp"] = pay["Memo"].str.extract(r"employee\s+(\d+)")
finals = pay[pay["Memo"].str.contains("final pay", case=False, na=False)]
for _, fr in finals.sort_values("dt").iterrows():
    emp = fr["emp"]
    sub = pay[pay["emp"] == emp].sort_values("dt")
    after = sub[sub["dt"] > fr["dt"]]
    info = staff_by_emp.get(str(emp), {})
    if len(after):
        items = [f"{r['Entry number']}({r['dt'].date()}, ${r['Debit']:,.2f})" for _, r in after.iterrows()]
        flag = f"*** PAID {len(after)}x AFTER FINAL PAY! {items} ***"
    else:
        flag = "clean"
    print(f"  emp={emp} {info.get('Name','?'):22s} ({info.get('Person ID','?')}, {info.get('Title','?')}) final={fr['dt'].date()} ({fr['Entry number']}) -> {flag}")

print("\n=== 2. ALL EMPLOYEES WHO DISAPPEARED BEFORE 2026-01 WITHOUT 'final pay' ===")
last_m = pay.groupby("emp").agg(last_ym=("ym", "max"), first_ym=("ym", "min"), cnt=("Entry number", "count"), has_final=("Memo", lambda s: s.str.contains("final pay", case=False).any())).reset_index()
for _, r in last_m[(last_m["last_ym"] < "2026-01") & (~last_m["has_final"])].iterrows():
    info = staff_by_emp.get(str(r["emp"]), {})
    print(f"  STOPPED-NO-FINAL: emp={r['emp']} {info.get('Name','?')} ({info.get('Person ID','?')}) {r['first_ym']}..{r['last_ym']} cnt={r['cnt']}")

print("\n=== 3. ALL 8 SALES REPS MONTHLY PAYROLL & QUARTERLY SALES ===")
sales_reps = staff[staff["Title"] == "Account executive"]
sales = df[(df["Source"] == "Sales") & (df["Account"].str.startswith("SERVICE REVENUE"))].copy()
sales["sr"] = sales["Memo"].str.extract(r"SR\s+(\d+)")
sales["net_rev"] = sales["Credit"] - sales["Debit"]
sales["qtr"] = sales["dt"].dt.to_period("Q").astype(str)
for _, sr in sales_reps.iterrows():
    emp = str(sr["Employee no"])
    p_sub = pay[pay["emp"] == emp].groupby("ym")["Debit"].sum().to_dict()
    s_sub = sales[sales["sr"] == emp].groupby("qtr")["net_rev"].sum().to_dict()
    spikes = {k: round(v, 2) for k, v in p_sub.items() if v > np.median(list(p_sub.values())) * 1.3}
    print(f"  SR {emp} {sr['Name']:22s} ({sr['Person ID']}) | pay_spikes={spikes} | Q_rev={ {k: round(v,0) for k,v in s_sub.items()} }")

print("\n=== 4. NON-SUPPLIER WIRE DATES FOR KOFI SELF-APPROVED (Ostside, Cambar, Lormont) & CYRUS (Jorbrook) ===")
gw = df[(df["Source"] == "General") & (df["Memo"].str.startswith("Wire payment - ")) & (df["Credit"] > 0) & (df["Account"].str.startswith("CASH"))].copy()
for target in ["Ostside Realty", "Cambar Agency", "Lormont Planning", "Jorbrook Architects", "Quinn D. Halworth", "Anton E. Stanmore", "Robin C. Greenmore"]:
    sub = gw[gw["Memo"].str.contains(target, case=False, na=False)].sort_values("dt")
    print(f"  {target}: n={len(sub)} tot=${sub['Credit'].sum():,.2f} dates={str(sub['dt'].min().date())}..{str(sub['dt'].max().date())} preps={sub['Preparer'].value_counts().to_dict()} apprs={sub['Approver'].value_counts().to_dict()} first={sub.iloc[0]['Entry number']} last={sub.iloc[-1]['Entry number']}")
    # check any date outside 2025-01-18..2025-12-24
    out_d = sub[(sub["dt"] < "2025-01-18") | (sub["dt"] > "2025-12-24")]
    if len(out_d):
        for _, r in out_d.iterrows():
            print(f"     OUTSIDE-DELEG: {r['Entry number']} {r['dt'].date()} ${r['Credit']:,.2f} Prep={r['Preparer']} Appr={r['Approver']}")

print("\n=== 5. SUPPLIERS WITH SUDDEN LAG DROP OR VOLUME SPIKE MID-YEAR ===")
ap_inv = df[(df["Source"] == "Accounts Payable") & (df["Account"].str.startswith("AP ")) & (df["Credit"] > 0)].copy()
ap_inv["sup"] = ap_inv["Memo"].str.extract(r"^(.+?)\s+inv\s+")
ap_inv["inv_ref"] = ap_inv["Document number"].astype(str).str.strip()
ap_pay = df[(df["Source"] == "Cash Disbursements") & (df["Account"].str.startswith("AP ")) & (df["Debit"] > 0)].copy()
ap_pay["sup"] = ap_pay["Memo"].str.extract(r"AP pymt - (.+?)\s+inv\s+")
ap_pay["inv_ref"] = ap_pay["Memo"].str.extract(r"inv\s+(\S+)$")
m_ap = ap_inv[["Entry number", "dt", "sup", "inv_ref", "Credit"]].merge(ap_pay[["dt", "sup", "inv_ref"]], on=["sup", "inv_ref"], suffixes=("_inv", "_pay"))
m_ap["lag"] = (m_ap["dt_pay"] - m_ap["dt_inv"]).dt.days
for sup, g in m_ap.sort_values("dt_inv").groupby("sup"):
    if len(g) < 6:
        continue
    half = len(g) // 2
    l1, l2 = g["lag"].iloc[:half].median(), g["lag"].iloc[half:].median()
    if abs(l1 - l2) >= 10:
        print(f"  LAG-SHIFT: {sup:38s} | n={len(g):3d} | H1_med={l1:.1f}d -> H2_med={l2:.1f}d | sample={g.iloc[-1]['Entry number']}")

# Also check suppliers with ONLY invoices in part of the year (gap or late start >= 2025-02-01)
for sup, g in ap_inv.groupby("sup"):
    if g["dt"].min() >= pd.Timestamp("2025-02-01"):
        print(f"  LATE-START-SUP: {sup:38s} | n={len(g):3d} | {g['dt'].min().date()}..{g['dt'].max().date()} | tot=${g['Credit'].sum():,.2f} | first={g.sort_values('dt').iloc[0]['Entry number']}")

print("\n=== 6. CHECK EXPENSE CLAIMS PROFILE OF TOP SUSPECTS (MONTHS, ACCOUNTS, MEAN/LINE) ===")
exp_l = df[(df["Source"] == "Expense Claims") & (df["Debit"] > 0)].copy()
for pid in ["p-00179", "p-00117", "p-00053", "p-00339", "p-00226", "p-00262", "p-00066", "p-00152", "p-00309", "p-00255"]:
    sub = exp_l[exp_l["Preparer ID"] == pid]
    ent = sub.groupby("Entry number").agg(dt=("dt", "first"), amt=("Debit", "sum"), n_l=("Line", "count"), appr=("Approver", "first"))
    info = staff_by_pid.get(pid, {})
    accs = sub.groupby("Account")["Debit"].sum().to_dict()
    print(f"  {info.get('Name','?'):22s} ({pid}, {info.get('Title','?')}, {info.get('Department','?')}) | claims={len(ent):3d} lines={len(sub):3d} tot=${ent['amt'].sum():10,.2f} med=${ent['amt'].median():6.2f} max=${ent['amt'].max():7.2f} | accs={ {k.split()[0]: round(v,0) for k,v in accs.items()} }")

print("\n=== 7. CHECK TRIAL BALANCE 2025 VS COVENANT CERTIFICATE Q4 (LEVERAGE 2.57, INT COVER 7.51) ===")
tb = rcsv("trial_balance/2025.csv")
print(tb.to_string(index=False))
