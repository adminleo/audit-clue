"""
Zero-unit forensic precision pinpointer for the last 3 Practice culprits.
Uses known disclosed suppliers & known culprits to calibrate exact statistical signatures!
"""
from __future__ import annotations

import io
import re
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd

from _paths import REPO_ROOT as ROOT, get_data_dir, get_cache_dir
OUT = ROOT / "analysis" / "pinpoint_last3_output.txt"

zf = zipfile.ZipFile(get_data_dir() / "records.zip")
def rcsv(name: str) -> pd.DataFrame:
    raw = zf.read(name).decode("utf-8", errors="replace").replace("\r\n", "\n")
    lines = raw.split("\n")
    b = next((i for i, l in enumerate(lines) if l.strip() == ""), -1)
    return pd.read_csv(io.StringIO("\n".join(lines[b + 1 :]) if b >= 0 else raw))

df = pd.read_csv(get_data_dir() / "ledger.csv.gz", low_memory=False)
df["Account"] = df["Account"].astype(str).str.replace(r"^Source account\s+", "", regex=True)
df["dt"] = pd.to_datetime(df["Posting date"], format="%m/%d/%Y")
df["ym"] = df["dt"].dt.strftime("%Y-%m")
df["Debit"] = pd.to_numeric(df["Debit"], errors="coerce").fillna(0.0)
df["Credit"] = pd.to_numeric(df["Credit"], errors="coerce").fillna(0.0)

staff = rcsv("company/staff-directory.csv")
suppliers = rcsv("company/supplier-list.csv")
disclosures = rcsv("disclosures/all.csv")
disclosed_sups = set(disclosures["Supplier"].dropna().astype(str)) - {"-"}
staff_by_pid = staff.set_index("Person ID").to_dict("index")
staff_by_emp = staff.set_index(staff["Employee no"].astype(str)).to_dict("index")

out: list[str] = []
def p(s: str = "") -> None:
    out.append(str(s))

# =============================================================================
# 1. CALIBRATE ON KNOWN DISCLOSED SUPPLIERS -> FIND UNDISCLOSED EMPLOYEE-OWNED SUPPLIER!
# =============================================================================
p("================ 1. SUPPLIER FAST-PAY / TERMS-VIOLATION SIGNATURE (CALIBRATED ON DISCLOSED) ================")
ap_inv = df[(df["Source"] == "Accounts Payable") & (df["Account"].str.startswith("AP ")) & (df["Credit"] > 0)].copy()
ap_inv["sup"] = ap_inv["Memo"].str.extract(r"^(.+?)\s+inv\s+")
ap_inv["inv_ref"] = ap_inv["Document number"].astype(str).str.strip()
ap_pay = df[(df["Source"] == "Cash Disbursements") & (df["Account"].str.startswith("AP ")) & (df["Debit"] > 0)].copy()
ap_pay["sup"] = ap_pay["Memo"].str.extract(r"AP pymt - (.+?)\s+inv\s+")
ap_pay["inv_ref"] = ap_pay["Memo"].str.extract(r"inv\s+(\S+)$")

m = ap_inv[["Entry number", "dt", "sup", "inv_ref", "Credit", "Preparer", "Approver"]].merge(
    ap_pay[["Entry number", "dt", "sup", "inv_ref"]], on=["sup", "inv_ref"], suffixes=("_inv", "_pay")
)
m["lag"] = (m["dt_pay"] - m["dt_inv"]).dt.days

rows = []
for sup, g in m.groupby("sup"):
    lags = g["lag"].values
    p75 = float(np.percentile(lags, 75))
    med = float(np.median(lags))
    mn = int(lags.min())
    mx = int(lags.max())
    # Inferred standard terms bucket from p75/max: ~5d, ~15d, ~30d, ~45d
    fast_vs_p75 = int((lags <= p75 - 10).sum()) if p75 >= 14 else 0
    pct_fast = 100.0 * fast_vs_p75 / len(lags)
    very_fast = int((lags <= 7).sum())
    pct_vf = 100.0 * very_fast / len(lags)
    sample_vf = g.loc[g["lag"].idxmin(), "Entry number_inv"]
    rows.append({
        "sup": sup, "n": len(g), "med": med, "p75": p75, "min": mn, "max": mx,
        "fast_vs_p75": fast_vs_p75, "pct_fast": pct_fast, "vf": very_fast, "pct_vf": pct_vf,
        "tot": g["Credit"].sum(), "disc": sup in disclosed_sups, "sample": sample_vf,
        "cat": suppliers.set_index("Name")["Category"].get(sup, "?"),
    })
sdf = pd.DataFrame(rows)

p("--- Known DISCLOSED suppliers (ground-truth look-alikes!) ---")
p(sdf[sdf["disc"]].sort_values("pct_fast", ascending=False)[["sup", "cat", "n", "med", "p75", "min", "max", "fast_vs_p75", "pct_fast", "vf", "tot"]].to_string(index=False))

p("\n--- TOP 25 UNDISCLOSED suppliers by pct_fast (paid >=10d faster than own p75 lag!) ---")
p(sdf[(~sdf["disc"]) & (sdf["fast_vs_p75"] >= 2)].sort_values(["pct_fast", "fast_vs_p75"], ascending=False).head(25)[["sup", "cat", "n", "med", "p75", "min", "max", "fast_vs_p75", "pct_fast", "vf", "tot", "sample"]].to_string(index=False))

p("\n--- ALL UNDISCLOSED suppliers with ALL invoices paid fast (p75 <= 10d) ---")
p(sdf[(~sdf["disc"]) & (sdf["p75"] <= 10)].sort_values("n")[["sup", "cat", "n", "med", "p75", "min", "max", "vf", "tot", "sample"]].to_string(index=False))

# Check suppliers where lag distribution is BIMODAL (e.g., 100% fast AFTER a certain date, or 100% fast vs slow!)
p("\n--- Suppliers with LARGEST lag standard deviation (bimodal fast+normal) ---")
sdf["std"] = sdf["sup"].map(m.groupby("sup")["lag"].std())
p(sdf[(~sdf["disc"]) & (sdf["n"] >= 5)].sort_values("std", ascending=False).head(20)[["sup", "cat", "n", "med", "p75", "min", "max", "std", "vf", "tot", "sample"]].to_string(index=False))

# =============================================================================
# 2. SALES REPS: QUARTERLY REVENUE, CREDIT NOTES IN NEXT QUARTER, EARLY BILLINGS
# =============================================================================
p("\n================ 2. SALES REPS QUARTER-END CUTOFF & CREDIT-NOTE REVERSAL MATRIX ================")
sales = df[(df["Source"] == "Sales") & (df["Account"].str.startswith("SERVICE REVENUE"))].copy()
sales["inv"] = sales["Document number"].astype(str).str.strip()
sales["cust"] = sales["Memo"].str.extract(r"^(.+?)\s+(?:inv|credit note)\s+")
sales["sr"] = sales["Memo"].str.extract(r"SR\s+(\d+)")
sales["is_cn"] = sales["Debit"] > 0
sales["amt"] = sales["Credit"] - sales["Debit"]

invs = sales[~sales["is_cn"]].groupby("Entry number").agg(
    dt=("dt", "first"), ym=("ym", "first"), inv=("inv", "first"), cust=("cust", "first"),
    sr=("sr", "first"), amt=("Credit", "sum"), prep=("Preparer", "first")
).reset_index()
invs["qtr"] = invs["dt"].dt.to_period("Q").astype(str)

cns = sales[sales["is_cn"]].groupby("Entry number").agg(
    dt=("dt", "first"), ym=("ym", "first"), doc=("inv", "first"), cust=("cust", "first"),
    amt=("Debit", "sum"), prep=("Preparer", "first"), appr=("Approver", "first")
).reset_index()
cns["qtr"] = cns["dt"].dt.to_period("Q").astype(str)

# Match EVERY credit note to its exact prior invoice!
cn_matches = []
for _, r in cns.iterrows():
    cand = invs[(invs["cust"] == r["cust"]) & (invs["dt"] <= r["dt"]) & ((invs["amt"] - r["amt"]).abs() < 0.05)].sort_values("dt", ascending=False)
    if len(cand):
        inv_r = cand.iloc[0]
        cn_matches.append({
            "cn_tx": r["Entry number"], "cn_dt": r["dt"], "cn_qtr": r["qtr"], "cn_amt": r["amt"],
            "inv_tx": inv_r["Entry number"], "inv_dt": inv_r["dt"], "inv_qtr": inv_r["qtr"],
            "cust": r["cust"], "sr": inv_r["sr"], "days_to_cn": (r["dt"] - inv_r["dt"]).days,
            "cross_q": r["qtr"] != inv_r["qtr"], "inv_prep": inv_r["prep"], "cn_prep": r["prep"], "cn_appr": r["appr"],
        })
cnm = pd.DataFrame(cn_matches)
p(f"Matched {len(cnm)} of {len(cns)} credit notes to original invoices.")
p("\nALL CROSS-QUARTER credit notes (invoiced in Qn, credited in Qn+1!):")
cq_cn = cnm[cnm["cross_q"]].sort_values(["inv_qtr", "sr", "cn_dt"])
for _, r in cq_cn.iterrows():
    sr_nm = staff_by_emp.get(str(r["sr"]), {}).get("Name", "?")
    p(f"  CQ-CN: {r['inv_qtr']}->{r['cn_qtr']} | SR={r['sr']}({sr_nm:20s}) | inv={r['inv_tx']}({r['inv_dt'].date()}) -> cn={r['cn_tx']}({r['cn_dt'].date()}, +{r['days_to_cn']:2d}d) | ${r['cn_amt']:10,.2f} | {r['cust']:35s} | invP={r['inv_prep']} cnP={r['cn_prep']}")

p("\nCross-quarter credit notes summary by Sales Rep & Quarter:")
p(cq_cn.groupby(["inv_qtr", "sr"]).agg(cnt=("cn_tx", "count"), tot=("cn_amt", "sum")).to_string())

# Also check LAST 7 DAYS of EACH QUARTER (Mar 25-31, Jun 24-30, Sep 24-30, Dec 25-31) by Sales Rep!
p("\nSales Rep bookings in LAST 7 DAYS of Q4 (Dec 25-31) vs total Q4:")
q4 = invs[invs["qtr"] == "2025Q4"]
q4_last7 = q4[q4["dt"] >= "2025-12-25"]
for sr, g in q4.groupby("sr"):
    nm = staff_by_emp.get(str(sr), {}).get("Name", "?")
    l7 = q4_last7[q4_last7["sr"] == sr]
    cn_j = cq_cn[(cq_cn["sr"] == sr) & (cq_cn["inv_qtr"] == "2025Q4")]
    p(f"  SR {sr} ({nm:20s}): Q4_tot=${g['amt'].sum():11,.2f} ({len(g):3d}) | Dec25-31=${l7['amt'].sum():10,.2f} ({len(l7):2d}, {100*l7['amt'].sum()/g['amt'].sum():4.1f}%) | Jan26_CN=${cn_j['cn_amt'].sum():9,.2f} ({len(cn_j)})")

# Also check ALL 85 early-billed invoices' Prep & Approval & Customer contract behavior!
cogs = df[(df["Source"] == "Inventory") & (df["Account"].str.startswith("COGS")) & (df["Debit"] > 0)].copy()
cogs["inv"] = cogs["Memo"].str.extract(r"for\s+(INV-\d+)")
cogs_agg = cogs.groupby("inv").agg(cogs_dt=("dt", "first")).reset_index()
invs_c = invs.merge(cogs_agg, on="inv", how="left")
invs_c["gap"] = (invs_c["cogs_dt"] - invs_c["dt"]).dt.days
p("\nManual-prepared Sales invoices (prep != 'SYSTEM') breakdown:")
man_s = invs_c[invs_c["prep"] != "SYSTEM"]
p(f"Total manual-prepared Sales invoices: {len(man_s)} | gap > 0: {(man_s['gap']>0).sum()} | gap == 0: {(man_s['gap']==0).sum()} | cogs missing (Jan26 unshipped): {man_s['cogs_dt'].isna().sum()}")
p("By Preparer:")
p(man_s.groupby("prep").agg(cnt=("Entry number", "count"), tot=("amt", "sum"), custs=("cust", "nunique")).to_string())

# =============================================================================
# 3. EXPENSE CLAIMS: DEEP INSPECTION OF THE 5 FRACTIONAL-UNDER-$500 SUSPECTS + <person> G. DRAYFORD
# =============================================================================
p("\n================ 3. EXPENSE CLAIMS: FRACTIONAL $450-$499.99 SUSPECTS DETAIL ================")
exp_l = df[(df["Source"] == "Expense Claims") & (df["Debit"] > 0)].copy()
exp_e = exp_l.groupby("Entry number").agg(
    dt=("dt", "first"), amt=("Debit", "sum"), n_l=("Line", "count"),
    prep=("Preparer", "first"), pid=("Preparer ID", "first"), appr=("Approver", "first"),
    line_amts=("Debit", list), accs=("Account", lambda s: [x.split()[0] for x in s]),
    doc=("Document number", "first"),
).reset_index()

for pid in ["p-XXXXX", "p-XXXXX", "p-XXXXX", "p-XXXXX", "p-XXXXX", "p-XXXXX", "p-XXXXX"]:
    sub = exp_e[exp_e["pid"] == pid].sort_values("dt")
    info = staff_by_pid.get(pid, {})
    u500 = sub[(sub["amt"] >= 450) & (sub["amt"] < 500) & (sub["amt"] % 1.0 != 0.0)]
    ge500 = sub[sub["amt"] >= 500]
    u60_l = exp_l[(exp_l["Preparer ID"] == pid) & (exp_l["Debit"] >= 50) & (exp_l["Debit"] < 60)]
    p(f"\n--- {info.get('Name')} ({pid}, {info.get('Title')}, {info.get('Department')}) | claims={len(sub)} tot=${sub['amt'].sum():,.2f} | frac_$450-499={len(u500)} ge500={len(ge500)} lines_$50-59={len(u60_l)} ---")
    # Show histogram of claim totals in $50 buckets from $300 to $700!
    bins = [0, 100, 200, 300, 400, 450, 480, 500, 600, 1000, 5000]
    cats = pd.cut(sub["amt"], bins=bins, right=False)
    p("  Claim total buckets: " + str(cats.value_counts().sort_index().to_dict()))
    p("  Sample $450-$499.99 fractional claims:")
    for _, r in u500.head(8).iterrows():
        p(f"    {r['Entry number']} {r['dt'].date()} {r['doc']} ${r['amt']:7.2f} lines={r['line_amts']} accs={r['accs']} appr={r['appr']}")
    if pid == "p-XXXXX":
        p("  Sample $50-$59.99 lines for <person>:")
        for _, r in u60_l.iterrows():
            p(f"    {r['Entry number']} {r['dt'].date()} {r['Document number']} ${r['Debit']:6.2f} {r['Account']} appr={r['Approver']}")

# =============================================================================
# 4. CHECK FOR ANY UNEXPLAINED LEDGER PATTERNS: BENFORD / DUPLICATE AMOUNTS / WEIRD MEMOS / EXACT MATCHES
# =============================================================================
p("\n================ 4. GENERAL JOURNAL & TREASURY & BANK EXTRA CHECKS ================")
# Check ALL General journal wires prepared by <person>/<person>/<person> to non-suppliers: any payee with unusual amount/frequency/timing!
# Also check Bank source for any unusual fees or credits
bank = df[df["Source"] == "Bank"].copy()
p(f"Bank entries: {bank['Entry number'].nunique()} | max Debit: ${bank['Debit'].max():,.2f} | max Credit: ${bank['Credit'].max():,.2f}")
p("Top 5 largest Bank entries:")
for _, r in bank[bank["Debit"] > 0].sort_values("Debit", ascending=False).head(5).iterrows():
    p(f"  BANK: {r['Entry number']} {r['dt'].date()} ${r['Debit']:,.2f} | {r['Account']} | {r['Memo']}")

# Check ALL AP payments where payment amount != invoice amount!
ap_m_diff = ap_inv.groupby(["sup", "inv_ref"])["Credit"].sum().to_frame("inv_amt").join(
    ap_pay.groupby(["sup", "inv_ref"])["Debit"].sum().to_frame("pay_amt"), how="inner"
)
diff_ap = ap_m_diff[(ap_m_diff["inv_amt"] - ap_m_diff["pay_amt"]).abs() > 0.05]
p(f"\nAP invoice vs payment amount mismatches: {len(diff_ap)}")
if len(diff_ap):
    p(diff_ap.head(20).to_string())

# Check ALL AP invoices that were NEVER paid (even from Jan-Nov 2025!)
unpaid_ap = ap_inv[(ap_inv["dt"] <= "2025-11-15") & (~ap_inv.set_index(["sup", "inv_ref"]).index.isin(ap_pay.set_index(["sup", "inv_ref"]).index))]
void_refs = set(df[df["Memo"].str.contains("Void|Correction", case=False, na=False)]["Document number"].astype(str))
unpaid_ap_nv = unpaid_ap[~unpaid_ap["inv_ref"].isin(void_refs)]
p(f"AP invoices <= 2025-11-15 NEVER paid (non-void): {len(unpaid_ap_nv)}")
for _, r in unpaid_ap_nv.head(15).iterrows():
    p(f"  UNPAID-AP: {r['Entry number']} {r['dt'].date()} {r['inv_ref']} ${r['Credit']:,.2f} | {r['sup']} | {r['Preparer']}")

OUT.write_text("\n".join(out), encoding="utf-8")
print(f"Wrote {len(out)} lines to {OUT}")
