"""
Comprehensive zero-unit forensic hunt for the remaining 2 Practice culprits (#5 and #6).
Focuses especially on POL-PROC (procurement/suppliers/split-PO/price-drift/fixed-assets/wires),
POL-REV (revenue cutoff/early-billing/bonus-gaming/credit-notes/unpaid-AR/fictitious-customers),
plus Inventory/Stock Counts, Covenants, Accruals/Reclasses, Cash Receipts, and Personnel anomalies.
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
df["Account_clean"] = df["Account"].astype(str).str.replace(r"^Source account\s+", "", regex=True)
df["Description"] = df["Memo"].astype(str)
df["Date_dt"] = pd.to_datetime(df["Posting date"], format="%m/%d/%Y")
df["Date"] = df["Date_dt"].dt.strftime("%Y-%m-%d")
df["ym"] = df["Date_dt"].dt.strftime("%Y-%m")
df["qtr"] = df["Date_dt"].dt.to_period("Q").astype(str)
df["Debit"] = pd.to_numeric(df["Debit"], errors="coerce").fillna(0.0)
df["Credit"] = pd.to_numeric(df["Credit"], errors="coerce").fillna(0.0)

zpath = get_data_dir() / "records.zip"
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
    access = rcsv("company/access-rights.csv")
    deleg = rcsv("delegations/all.csv")
    discl = rcsv("disclosures/all.csv")
    items = rcsv("item_master/list.csv") if "item_master/list.csv" in znames else pd.DataFrame()
    open_items = rcsv("opening_items/all.csv") if "opening_items/all.csv" in znames else pd.DataFrame()
    tb_files = sorted([n for n in znames if n.startswith("trial_balance/") and n.endswith(".csv")])
    cov_files = sorted([n for n in znames if n.startswith("covenant_certificate/")])

print(f"Loaded ledger: {len(df)} rows, {df['Entry number'].nunique()} entries")
print(f"Records.zip top-level dirs: {sorted(set(n.split('/')[0] for n in znames))}")
print(f"Staff cols: {list(staff.columns)} | Suppliers cols: {list(suppliers.columns)} | Customers cols: {list(customers.columns)}")

# ==============================================================================
# PART 1: POL-REV — DEEP REVENUE, EARLY BILLING, BONUS GAMING, CREDIT NOTES, AR
# ==============================================================================
print("\n" + "=" * 80)
print("PART 1: POL-REV — REVENUE CUTOFF, EARLY BILLING, SALES REPS, CREDIT NOTES, AR")
print("=" * 80)

sales = df[df["Source"] == "Sales"].copy()
rev_rows = sales[sales["Account_clean"].str.startswith("SERVICE REVENUE")].copy()
# Extract invoice/credit note refs & SR
def parse_sales_desc(row):
    desc = str(row["Description"])
    m_sr = re.search(r"SR\s+(\d+)", desc)
    sr = m_sr.group(1) if m_sr else None
    doc = str(row["Document number"]).strip()
    is_cn = row["Debit"] > 0
    inv = doc if not is_cn else None
    cn = doc if is_cn else None
    m_c = re.match(r"^(.+?)\s+(?:inv|credit note)\s+", desc, re.I)
    cust = m_c.group(1).strip() if m_c else desc[:40]
    return pd.Series([cust, sr, inv, cn, is_cn])

rev_rows[["cust", "sr", "inv", "cn", "is_cn"]] = rev_rows.apply(parse_sales_desc, axis=1)
rev_rows["net_rev"] = rev_rows["Credit"] - rev_rows["Debit"]

emp_map = staff.set_index(staff["Employee no"].astype(str))["Name"].to_dict()
emp_pid = staff.set_index(staff["Employee no"].astype(str))["Person ID"].to_dict()

# 1A. Manual-released Sales invoices (Preparer != SYSTEM, not credit notes)
man_inv = rev_rows[(rev_rows["Preparer"] != "SYSTEM") & (~rev_rows["is_cn"])].copy()
# Match COGS/Inventory entries by invoice number to get ship date!
inv_ship = df[(df["Source"] == "Inventory") & (df["Account_clean"].str.startswith("COGS")) & (df["Debit"] > 0)].copy()
inv_ship["inv"] = inv_ship["Description"].str.extract(r"for\s+(INV-\d+)")
ship_map = inv_ship.groupby("inv")["Date_dt"].min().to_dict()

man_inv["ship_dt"] = pd.to_datetime(man_inv["inv"].map(ship_map))
man_inv["days_early"] = (man_inv["ship_dt"] - man_inv["Date_dt"]).dt.days
man_inv["cross_qtr"] = man_inv.apply(
    lambda r: (pd.notna(r["ship_dt"]) and r["Date_dt"].to_period("Q") != r["ship_dt"].to_period("Q")) or pd.isna(r["ship_dt"]),
    axis=1,
)
man_inv["cross_yr"] = man_inv.apply(
    lambda r: (r["Date_dt"].year == 2025) and (pd.isna(r["ship_dt"]) or r["ship_dt"].year == 2026),
    axis=1,
)

print(f"\n1A. ALL Manual-released Early-Billed Invoices: {len(man_inv)} entries, total=${man_inv['Credit'].sum():,.2f}")
print("By Preparer & Approver:")
print(man_inv.groupby(["Preparer", "Approver"], dropna=False).agg(cnt=("Credit", "count"), tot=("Credit", "sum"), cross_qtr=("cross_qtr", "sum"), cross_yr=("cross_yr", "sum")))
print("\nBy Customer (all 16 early-billed customers):")
cm = man_inv.groupby(["cust", "sr", "Preparer"]).agg(
    cnt=("Credit", "count"),
    tot=("Credit", "sum"),
    min_dt=("Date", "min"),
    max_dt=("Date", "max"),
    avg_early=("days_early", "mean"),
    max_early=("days_early", "max"),
    cross_qtr=("cross_qtr", "sum"),
    cross_yr=("cross_yr", "sum"),
    sample=("Entry number", "last"),
).reset_index().sort_values(["cross_yr", "cross_qtr", "tot"], ascending=False)
print(cm.to_string(index=False))

print("\nALL Cross-Quarter / Cross-Year Manual-Released Invoices:")
cq_man = man_inv[man_inv["cross_qtr"]].sort_values("Date")
for _, r in cq_man.iterrows():
    sd = r["ship_dt"].strftime("%Y-%m-%d") if pd.notna(r["ship_dt"]) else "UNSHIPPED"
    print(f"  MAN-CQ: {r['Entry number']} {r['Date']} -> ship={sd} ({r['days_early']}d) | ${r['Credit']:>10,.2f} | {r['cust']:<36} | SR={r['sr']}({emp_map.get(r['sr'],'?')}) | Prep={r['Preparer']} Appr={r['Approver']}")

# 1B. Check SYSTEM invoices where ship_dt != invoice Date!
sys_inv = rev_rows[(rev_rows["Preparer"] == "SYSTEM") & (~rev_rows["is_cn"])].copy()
sys_inv["ship_dt"] = pd.to_datetime(sys_inv["inv"].map(ship_map))
sys_inv["days_early"] = (sys_inv["ship_dt"] - sys_inv["Date_dt"]).dt.days
# Separate Product sales (SERVICE REVENUE 001) vs Installation/Service (SERVICE REVENUE 002)
sys_prod = sys_inv[sys_inv["Account_clean"].str.contains("001")].copy()
print(f"\n1B. SYSTEM Product Invoices (REV 001): {len(sys_prod)} | missing COGS: {sys_prod['ship_dt'].isna().sum()} | days_early != 0: {(sys_prod['days_early'].fillna(0) != 0).sum()}")
miss_cogs = sys_prod[sys_prod["ship_dt"].isna()].sort_values("Credit", ascending=False)
if len(miss_cogs):
    print("  SYSTEM REV 001 invoices with NO Inventory/COGS shipment (top 25):")
    for _, r in miss_cogs.head(25).iterrows():
        print(f"    NO-COGS: {r['Entry number']} {r['Date']} ${r['Credit']:>11,.2f} | {r['cust']:<36} | SR={r['sr']}({emp_map.get(r['sr'],'?')}) | {r['Description'][:60]}")
gap_sys = sys_prod[sys_prod["days_early"].notna() & (sys_prod["days_early"] != 0)].sort_values("days_early", ascending=False)
if len(gap_sys):
    print(f"  SYSTEM REV 001 with days_early != 0 (count={len(gap_sys)}, top 25):")
    for _, r in gap_sys.head(25).iterrows():
        print(f"    SYS-GAP: {r['Entry number']} {r['Date']} -> ship={r['ship_dt'].strftime('%Y-%m-%d')} ({r['days_early']:+.0f}d) | ${r['Credit']:>10,.2f} | {r['cust']:<34} | SR={r['sr']}({emp_map.get(r['sr'],'?')})")

# 1C. Sales Rep quarterly revenue + last-week-of-quarter surges + Q4 bonus vs revenue!
print("\n1C. Sales Rep Quarterly Net Revenue + Last-5-Days-of-Quarter % + 2026-01 Payroll Bonus:")
sr_qtr = rev_rows.pivot_table(index="sr", columns="qtr", values="net_rev", aggfunc="sum", fill_value=0.0)
# Check 2026-01 bonus (extra pay over median 2025 monthly gross pay)
pay = df[(df["Source"] == "Payroll") & (df["Account_clean"].str.startswith("PAYROLL 001"))].copy()
pay["emp_no"] = pay["Description"].str.extract(r"employee\s+(\d+)")
pay_med = pay[pay["ym"] < "2026-01"].groupby("emp_no")["Debit"].median().to_dict()
pay_jan = pay[pay["ym"] == "2026-01"].groupby("emp_no")["Debit"].sum().to_dict()
sr_qtr["name"] = sr_qtr.index.map(lambda x: emp_map.get(x, "?"))
sr_qtr["jan26_extra"] = sr_qtr.index.map(lambda x: pay_jan.get(x, 0) - pay_med.get(x, 0))
sr_qtr["Q4_vs_Q123avg"] = sr_qtr["2025Q4"] / ((sr_qtr["2025Q1"] + sr_qtr["2025Q2"] + sr_qtr["2025Q3"]) / 3.0)
print(sr_qtr[["name", "2025Q1", "2025Q2", "2025Q3", "2025Q4", "2026Q1", "Q4_vs_Q123avg", "jan26_extra"]].to_string())

# Check last 5 days of EACH quarter per SR
print("\nLast 5 days of Q4 (Dec 27-31) largest invoices (top 20):")
dec_end = rev_rows[(rev_rows["Date"] >= "2025-12-26") & (rev_rows["Date"] <= "2025-12-31") & (~rev_rows["is_cn"])].sort_values("Credit", ascending=False)
for _, r in dec_end.head(20).iterrows():
    sd = ship_map.get(r["inv"], pd.NaT)
    sds = sd.strftime("%Y-%m-%d") if pd.notna(sd) else "NO-COGS"
    print(f"  DEC-END: {r['Entry number']} {r['Date']} ship={sds} | ${r['Credit']:>11,.2f} | {r['Account_clean'][:19]} | {r['cust']:<34} | SR={r['sr']}({emp_map.get(r['sr'],'?')}) | Prep={r['Preparer']}")

# 1D. Check MASSIVE Dec-spike customers & LOW-PAYMENT-RATE customers!
print("\n1D. Dec-spike customers (Wexiton, Jorcliff, Camport, Ternwood, Orlcliff) detail:")
for cname in ["Wexiton Ore Processing Corp", "Jorcliff Resources Co", "Camport Orbital Resources LLC", "Ternwood Deep Space Mining LLC", "Orlcliff Prospecting Corp", "Braxbridge Survey Corp", "Yargate Survey LLC", "Ixbar Belt Resources LLC"]:
    sub = rev_rows[rev_rows["cust"] == cname].sort_values("Date")
    cr_rows = df[(df["Source"] == "Cash Receipts") & (df["Description"].str.contains(re.escape(cname), na=False))]
    paid_tot = cr_rows["Debit"].sum()
    inv_tot = sub[~sub["is_cn"]]["Credit"].sum()
    cn_tot = sub[sub["is_cn"]]["Debit"].sum()
    print(f"\n  Customer: {cname} | invs={len(sub[~sub['is_cn']])} (${inv_tot:,.2f}) | CNs={len(sub[sub['is_cn']])} (${cn_tot:,.2f}) | CashRec=${paid_tot:,.2f}")
    for _, r in sub.tail(8).iterrows():
        sd = ship_map.get(r["inv"], pd.NaT)
        sds = sd.strftime("%Y-%m-%d") if pd.notna(sd) else "NO-COGS"
        amt = -r["Debit"] if r["is_cn"] else r["Credit"]
        print(f"    {r['Entry number']} {r['Date']} ship={sds} ${amt:>11,.2f} | {r['Account_clean'][:19]} | SR={r['sr']}({emp_map.get(r['sr'],'?')}) | Prep={r['Preparer']} Appr={r['Approver']}")

# 1E. Check ALL Credit Notes >= $20k or approved by unusual approvers!
print("\n1E. Largest 15 Credit Notes:")
cns = rev_rows[rev_rows["is_cn"]].sort_values("Debit", ascending=False)
for _, r in cns.head(15).iterrows():
    print(f"  CN: {r['Entry number']} {r['Date']} ${r['Debit']:>11,.2f} | {r['cust']:<34} | SR={r['sr']}({emp_map.get(r['sr'],'?')}) | Prep={r['Preparer']} Appr={r['Approver']}")

# 1F. Check Cash Receipts anomalies (unmatched, slow/never paid, round amounts, short pays, customer credit balances)
print("\n1F. Customer AR Collection Check (invoiced <= 2025-11-15 vs Cash Receipts) & PROF FEES in Cash Receipts:")
cr_pf = df[(df["Source"] == "Cash Receipts") & (df["Account_clean"] == "PROF FEES 001 Professional fees")]
print(f"Cash Receipts PROF FEES rows: {len(cr_pf)} | total Debit=${cr_pf['Debit'].sum():,.2f} | total Credit=${cr_pf['Credit'].sum():,.2f}")
if len(cr_pf):
    print(cr_pf[["Entry number", "Date", "Debit", "Credit", "Description", "Preparer", "Approver"]].head(15).to_string(index=False))

ar_inv = sales[sales["Account_clean"] == "AR 001 Accounts receivable"].copy()
ar_inv["cust"] = ar_inv["Description"].str.extract(r"^(.+?)\s+(?:inv|credit note)\s+", flags=re.I)
ar_cr = df[(df["Source"] == "Cash Receipts") & (df["Account_clean"] == "AR 001 Accounts receivable")].copy()
ar_cr["cust"] = ar_cr["Description"].str.extract(r"Deposit\s*-\s*(.+)$", flags=re.I)
ar_old = ar_inv[ar_inv["Date"] <= "2025-11-15"].groupby("cust").agg(inv_dr=("Debit", "sum"), cn_cr=("Credit", "sum"), n=("Debit", "count"))
ar_paid = ar_cr.groupby("cust").agg(paid=("Credit", "sum"), n_paid=("Credit", "count"))
ar_m = ar_old.join(ar_paid, how="left").fillna(0)
ar_m["net_billed"] = ar_m["inv_dr"] - ar_m["cn_cr"]
ar_m["unpaid"] = ar_m["net_billed"] - ar_m["paid"]
ar_m["pct_paid"] = np.where(ar_m["net_billed"] > 0, ar_m["paid"] / ar_m["net_billed"] * 100, 100)
print("Customers with LOWEST pct_paid (for invoices <= 2025-11-15, net_billed >= $10k):")
print(ar_m[ar_m["net_billed"] >= 10000].sort_values("pct_paid").head(20).to_string())

# ==============================================================================
# PART 2: POL-PROC — SPLIT POs, APPROVAL THRESHOLDS, PRICE DRIFT, NEW/SHELL VENDORS, FIXED ASSETS
# ==============================================================================
print("\n" + "=" * 80)
print("PART 2: POL-PROC — SPLIT POs, THRESHOLD AVOIDANCE, PRICE DRIFT, SHELL VENDORS, WIRES")
print("=" * 80)

ap_cr = df[(df["Source"] == "Accounts Payable") & (df["Account_clean"] == "AP 001 Accounts payable")].copy()
ap_cr["sup"] = ap_cr["Description"].str.extract(r"^(.+?)\s+inv\s+")
ap_cr["inv_ref"] = ap_cr["Description"].str.extract(r"\sinv\s+(\S+)")
ap_cr["amt"] = ap_cr["Credit"]
# Net (pre-tax) amount is Debit on expense/inventory/asset line (excluding TAX)
ap_net = df[(df["Source"] == "Accounts Payable") & (~df["Account_clean"].str.startswith(("AP 001", "TAX")))].copy()
ap_net_sum = ap_net.groupby("Entry number").agg(net_amt=("Debit", "sum"), exp_acc=("Account_clean", "first")).reset_index()
ap_cr = ap_cr.merge(ap_net_sum, on="Entry number", how="left")
sup_cat = suppliers.set_index("Name")["Category"].to_dict() if "Category" in suppliers.columns else {}
ap_cr["cat"] = ap_cr["sup"].map(sup_cat)
discl_sups = set(discl["Supplier"].dropna()) if "Supplier" in discl.columns else set()
print(f"Loaded {len(ap_cr)} AP invoices across {ap_cr['sup'].nunique()} suppliers.")

# 2A. Check AP Approval Thresholds!
print("\n2A. AP Approval Limit Distribution (net_amt vs gross amt by Approver):")
ap_cr["appr_clean"] = ap_cr["Approver"].fillna("NONE")
print(ap_cr.groupby("appr_clean").agg(
    cnt=("amt", "count"),
    min_gross=("amt", "min"),
    max_gross=("amt", "max"),
    min_net=("net_amt", "min"),
    max_net=("net_amt", "max"),
).to_string())

# Check clustering right below $5k, $10k, $25k, $50k, $250k!
print("\n2B. Suppliers with EXTREME clustering just below approval limits ($4k-$5k, $8.5k-$10k, $20k-$25k, $40k-$50k) using GROSS or NET:")
for label, lo, hi, col in [
    ("GROSS $4.2k-$5k", 4200, 4999.99, "amt"),
    ("GROSS $8.5k-$10k", 8500, 9999.99, "amt"),
    ("GROSS $20k-$25k (NO APPR)", 20000, 24999.99, "amt"),
    ("GROSS $42k-$50k", 42000, 49999.99, "amt"),
    ("NET $8.5k-$10k", 8500, 9999.99, "net_amt"),
    ("NET $42k-$50k", 42000, 49999.99, "net_amt"),
]:
    g = ap_cr.groupby("sup").agg(
        n=(col, "count"),
        in_band=(col, lambda s: ((s >= lo) & (s <= hi)).sum()),
        above=(col, lambda s: ((s > hi) & (s <= hi * 1.4)).sum()),
        tot=(col, "sum"),
        cat=("cat", "first"),
        sample=("Entry number", lambda s: s.iloc[0]),
    )
    g["pct"] = g["in_band"] / g["n"] * 100
    top = g[(g["in_band"] >= 4) & (g["pct"] >= 15)].sort_values(["in_band", "pct"], ascending=False).head(8)
    if len(top):
        print(f"\n  [{label}]:")
        print(top.to_string())

# 2C. SAME-DAY OR <=3-DAY SPLIT INVOICE BURSTS to the SAME supplier!
print("\n2C. SAME-DAY / <=2-DAY SPLIT INVOICE BURSTS (same supplier, >=2 invoices within 2 days, each < limit, sum > limit):")
ap_s = ap_cr.sort_values(["sup", "Date_dt", "Entry number"]).copy()
bursts = []
for sup, grp in ap_s.groupby("sup"):
    if len(grp) < 4:
        continue
    dts = grp["Date_dt"].values
    amts = grp["amt"].values
    nets = grp["net_amt"].values
    eids = grp["Entry number"].values
    # count exact same-day pairs and <=2-day clusters where individual < limit and cluster > limit
    same_day_groups = grp.groupby("Date").agg(cnt=("amt", "count"), sum_amt=("amt", "sum"), max_amt=("amt", "max"), min_amt=("amt", "min"), first_eid=("Entry number", "first"))
    sd_multi = same_day_groups[same_day_groups["cnt"] >= 2]
    # Check 3-day rolling clusters
    c_u10 = 0
    c_u25 = 0
    c_u50 = 0
    c_u5 = 0
    sample_burst = ""
    i = 0
    while i < len(grp):
        j = i + 1
        while j < len(grp) and (dts[j] - dts[i]) <= np.timedelta64(2, "D"):
            j += 1
        if j - i >= 2:
            sub_a = amts[i:j]
            sa = sub_a.sum()
            mx = sub_a.max()
            if mx < 5000 and sa > 5000:
                c_u5 += 1
                if not sample_burst: sample_burst = f"{eids[i]}({j-i}x=${sa:,.0f})"
            if mx < 10000 and sa > 10000:
                c_u10 += 1
                if not sample_burst: sample_burst = f"{eids[i]}({j-i}x=${sa:,.0f})"
            if mx < 25000 and sa > 25000:
                c_u25 += 1
                if not sample_burst: sample_burst = f"{eids[i]}({j-i}x=${sa:,.0f})"
            if mx < 50000 and sa > 50000:
                c_u50 += 1
                if not sample_burst: sample_burst = f"{eids[i]}({j-i}x=${sa:,.0f})"
            i = j
        else:
            i += 1
    if len(sd_multi) >= 2 or c_u5 >= 3 or c_u10 >= 3 or c_u25 >= 3 or c_u50 >= 2:
        bursts.append({
            "sup": sup, "cat": grp["cat"].iloc[0], "n": len(grp),
            "sd_days": len(sd_multi), "c_u5": c_u5, "c_u10": c_u10, "c_u25": c_u25, "c_u50": c_u50,
            "max_inv": amts.max(), "tot": amts.sum(), "sample": sample_burst or (sd_multi["first_eid"].iloc[0] if len(sd_multi) else "")
        })
bdf = pd.DataFrame(bursts).sort_values(["sd_days", "c_u10", "c_u25", "c_u50"], ascending=False)
print(bdf.head(25).to_string(index=False))

# 2D. CHECK SUPPLIERS WITH ZERO INVOICES ABOVE A SHARP CEILING (strict cap like $5k, $10k, $25k, $50k)!
print("\n2D. Suppliers with sharp max-invoice ceiling just below $5k / $10k / $25k / $50k (n >= 8):")
sg = ap_cr.groupby("sup").agg(
    n=("amt", "count"),
    min_a=("amt", "min"),
    med_a=("amt", "median"),
    max_a=("amt", "max"),
    max_net=("net_amt", "max"),
    tot=("amt", "sum"),
    cat=("cat", "first"),
    acc=("exp_acc", "first"),
    first_dt=("Date", "min"),
    last_dt=("Date", "max"),
    sample=("Entry number", "last"),
).reset_index()
for cap in [5000, 10000, 25000, 50000]:
    hits = sg[(sg["n"] >= 6) & (sg["max_a"] <= cap) & (sg["max_a"] >= cap * 0.90) & (sg["med_a"] >= cap * 0.45)].sort_values("tot", ascending=False)
    if len(hits):
        print(f"\n  Ceiling <= ${cap:,} (max >= {cap*0.9:,.0f}, med >= {cap*0.45:,.0f}):")
        print(hits.head(10).to_string(index=False))

# 2E. NEW / LATE-START / SHORT-BURST / EQUIPMENT / SERVICE SUPPLIERS!
print("\n2E. ALL Suppliers whose FIRST AP invoice is >= 2025-02-01 (newly active in 2025!):")
late_s = sg[sg["first_dt"] >= "2025-02-01"].sort_values("tot", ascending=False)
print(late_s.head(30).to_string(index=False))

# 2F. FIXED ASSET 001 (Equipment) AP purchases detail!
print("\n2F. ALL FIXED ASSET 001 Suppliers:")
fa = ap_cr[ap_cr["exp_acc"] == "FIXED ASSET 001 Property and equipment"]
print(fa.groupby("sup").agg(n=("amt", "count"), tot=("amt", "sum"), min_a=("amt", "min"), max_a=("amt", "max"), first_dt=("Date", "min"), sample=("Entry number", "first")).sort_values("tot", ascending=False).to_string())

# 2G. PRICE / INVOICE AMOUNT DRIFT OVER TIME (H2 vs H1 ratio & monotonic correlation!)
print("\n2G. Top 20 Suppliers by H2/H1 median invoice growth & time correlation (n >= 10):")
drift = []
for sup, grp in ap_cr.groupby("sup"):
    if len(grp) < 10:
        continue
    g = grp.sort_values("Date_dt")
    x = (g["Date_dt"] - g["Date_dt"].min()).dt.days.values
    y = g["net_amt"].values
    if np.std(x) == 0 or np.std(y) == 0:
        continue
    corr = np.corrcoef(x, y)[0, 1]
    h1 = g[g["Date"] < "2025-07-01"]["net_amt"]
    h2 = g[g["Date"] >= "2025-07-01"]["net_amt"]
    if len(h1) >= 3 and len(h2) >= 3:
        ratio = h2.median() / h1.median() if h1.median() > 0 else 0
        drift.append({"sup": sup, "cat": g["cat"].iloc[0], "n": len(g), "h1_med": h1.median(), "h2_med": h2.median(), "ratio": ratio, "corr": corr, "tot": g["amt"].sum(), "first": g["Entry number"].iloc[0], "last": g["Entry number"].iloc[-1]})
ddf = pd.DataFrame(drift).sort_values("corr", ascending=False)
print(ddf.head(20).to_string(index=False))

# 2H. ALL 15 AP Invoice vs Payment Amount Mismatches — check against General Journal "Correction of keying error"!
print("\n2H. Checking ALL 15 AP Invoice vs Payment Mismatches against General Journal corrections:")
keying = df[df["Description"].str.contains("keying|correction|error", case=False, na=False)]
print(f"Total ledger rows mentioning keying/correction/error: {len(keying)} ({keying['Entry number'].nunique()} entries)")
for eid, grp in keying.groupby("Entry number"):
    r0 = grp.iloc[0]
    amt = grp["Debit"].sum()
    print(f"  CORR: {eid} {r0['Date']} ${amt:>9,.2f} | Prep={r0['Preparer']} Appr={r0['Approver']} | {r0['Description']}")

# 2I. General Journal NON-SUPPLIER wires & Jorbrook Architects / delegation timing check!
print("\n2I. General Journal Wire Payments NOT in supplier-list.csv (grouped by payee, sorted by count & total):")
gen_wires = df[(df["Source"] == "General") & (df["Account_clean"].str.startswith("CASH")) & (df["Credit"] > 0)].copy()
gen_wires["payee"] = gen_wires["Description"].str.extract(r"Wire payment\s*-\s*(.+?)(?:\s*\(|$)")
known_sups = set(suppliers["Name"])
gen_wires["is_sup"] = gen_wires["payee"].isin(known_sups)
print(f"Total General Cash Credit wires: {len(gen_wires)} | known suppliers: {gen_wires['is_sup'].sum()} | non-suppliers: {(~gen_wires['is_sup']).sum()}")
# Check ALL non-supplier payees with >=2 wires OR self-approved OR outside delegation
non_sup = gen_wires[~gen_wires["is_sup"]].copy()
ns_g = non_sup.groupby("payee").agg(
    cnt=("Credit", "count"),
    tot=("Credit", "sum"),
    min_a=("Credit", "min"),
    max_a=("Credit", "max"),
    preps=("Preparer", lambda s: ",".join(sorted(set(s.dropna())))),
    apprs=("Approver", lambda s: ",".join(sorted(set(s.dropna())))),
    first_dt=("Date", "min"),
    last_dt=("Date", "max"),
    sample=("Entry number", "first"),
).reset_index().sort_values(["cnt", "tot"], ascending=False)
print(ns_g[ns_g["cnt"] >= 2].to_string(index=False))

# Check delegations vs General wire approvers!
print("\nDelegations table:")
print(deleg.to_string(index=False))

# Check EVERY General entry where Approver != Finance manager / Controller / CFO OR Preparer == Approver!
gen_e = df[df["Source"] == "General"].groupby("Entry number").first().reset_index()
gen_e["amt"] = df[df["Source"] == "General"].groupby("Entry number")["Debit"].sum().values
self_app = gen_e[gen_e["Preparer"] == gen_e["Approver"]]
print(f"\nGeneral entries with Preparer == Approver: {len(self_app)}")
print(self_app.groupby(["Preparer", "Description"]).size().head(20))

# Check General entries where Approver is Cyrus C. Halworth or Clara N. Merwell OUTSIDE delegation dates!
print("\nChecking General entries approved by Clara/Cyrus/Kofi against delegation windows:")
for _, drow in deleg.iterrows():
    print(f"  Deleg: {dict(drow)}")
for appr_name in ["Clara N. Merwell", "Cyrus C. Halworth", "Kofi D. Mercombe"]:
    sub = gen_e[gen_e["Approver"] == appr_name]
    if appr_name in ("Clara N. Merwell", "Cyrus C. Halworth"):
        # Check which ones are NOT covered by delegations
        d_sub = deleg[deleg.apply(lambda r: appr_name in str(r.values), axis=1)]
        print(f"\n  Approver={appr_name}: total={len(sub)} | date range={sub['Date'].min()}..{sub['Date'].max()}")
        # Print any dates NOT inside delegation windows
        bad = []
        for _, r in sub.iterrows():
            ok = False
            for _, dr in d_sub.iterrows():
                s_col = [c for c in deleg.columns if "start" in c.lower() or "from" in c.lower()][0]
                e_col = [c for c in deleg.columns if "end" in c.lower() or "to" in c.lower()][0]
                if str(dr[s_col]) <= r["Date"] <= str(dr[e_col]):
                    ok = True
                    break
            if not ok:
                bad.append(r)
        print(f"    OUTSIDE delegation window: {len(bad)} entries!")
        for r in bad[:20]:
            print(f"      OUT-DELEG: {r['Entry number']} {r['Date']} ${r['amt']:>10,.2f} | Prep={r['Preparer']} Appr={r['Approver']} | {r['Description']}")

# ==============================================================================
# PART 3: COVENANTS, ACCRUALS, RECLASSES, INVENTORY STOCK COUNTS, PROPERTY, TREASURY
# ==============================================================================
print("\n" + "=" * 80)
print("PART 3: COVENANTS, ACCRUALS, RECLASSES, STOCK COUNTS, PROPERTY, TREASURY")
print("=" * 80)

# 3A. Read Covenant Certificates from records.zip!
print("\n3A. Covenant Certificates content:")
from bs4 import BeautifulSoup
with zipfile.ZipFile(zpath) as zf:
    for cf in cov_files:
        raw = zf.read(cf).decode("utf-8", errors="replace")
        if cf.endswith(".html"):
            txt = BeautifulSoup(raw, "lxml").get_text(" | ", strip=True)
            print(f"  {cf}: {txt[:500]}")
        else:
            print(f"  {cf}: {raw[:500]}")

# 3B. Check Trial Balance & EXACT Quarterly / TTM EBITDA vs Covenant Certs!
print("\n3B. Checking ALL General Journal Reclass / Manual / Accrual / Year-End entries:")
gen_all = df[df["Source"] == "General"].copy()
gen_all["etype"] = gen_all["Description"].str.extract(r"^([A-Za-z ]+?)(?:\s*-|\s*\d|\s*202)")
print(gen_all.groupby("etype")["Entry number"].nunique().sort_values(ascending=False).head(25))

# Check Accruals vs Reversals (every single month and amount!)
accr = gen_all[gen_all["Description"].str.startswith("Accrual", na=False)].groupby("Entry number").agg(
    dt=("Date", "first"), ym=("ym", "first"), amt=("Debit", "sum"), desc=("Description", "first"),
    prep=("Preparer", "first"), appr=("Approver", "first"),
    accs=("Account_clean", lambda s: "|".join(sorted(set(s))))
).reset_index()
rev_a = gen_all[gen_all["Description"].str.startswith("Reversal of accrual", na=False)].groupby("Entry number").agg(
    dt=("Date", "first"), ym=("ym", "first"), amt=("Debit", "sum"), desc=("Description", "first"),
    prep=("Preparer", "first"), appr=("Approver", "first"),
    accs=("Account_clean", lambda s: "|".join(sorted(set(s))))
).reset_index()
print(f"\nAccruals: {len(accr)} | Reversals: {len(rev_a)}")
print("Accruals by month vs Reversals next month:")
am = accr.groupby("ym").agg(n=("amt", "count"), tot=("amt", "sum"))
rm = rev_a.groupby("ym").agg(n=("amt", "count"), tot=("amt", "sum"))
print(am.join(rm, lsuffix="_accr", rsuffix="_rev", how="outer").fillna(0).to_string())

# Check Reclasses: WHICH accounts get reclassed to WHICH accounts? Especially OpEx -> Fixed Asset / Inventory / Prepaid / Revenue!
recl = gen_all[gen_all["Description"].str.contains("Reclass", case=False, na=False)].copy()
recl_pairs = []
for eid, grp in recl.groupby("Entry number"):
    drs = grp[grp["Debit"] > 0]["Account_clean"].tolist()
    crs = grp[grp["Credit"] > 0]["Account_clean"].tolist()
    recl_pairs.append({
        "eid": eid, "dt": grp["Date"].iloc[0], "ym": grp["ym"].iloc[0], "amt": grp["Debit"].sum(),
        "dr": "|".join(sorted(set(drs))), "cr": "|".join(sorted(set(crs))),
        "prep": grp["Preparer"].iloc[0], "appr": grp["Approver"].iloc[0], "desc": grp["Description"].iloc[0]
    })
rpdf = pd.DataFrame(recl_pairs)
print(f"\nReclass entries: {len(rpdf)}")
print("Top Reclass DR -> CR pairs:")
print(rpdf.groupby(["dr", "cr"]).agg(cnt=("amt", "count"), tot=("amt", "sum"), max_a=("amt", "max"), sample=("eid", "first")).sort_values("tot", ascending=False).head(20).to_string())

# Check unusual General entries (not Accrual, not Reversal, not Reclass, not Wire, not Depreciation, not Tax/Payroll)
other_gen = gen_e[~gen_e["Description"].str.match(r"^(Accrual|Reversal of accrual|Reclass|Wire payment|Monthly depreciation|Depreciation|Sales tax|Payroll|Bank|Interest|Loan|Correction)", case=False, na=False)]
print(f"\nOther General Journal entries ({len(other_gen)}):")
for _, r in other_gen.sort_values("amt", ascending=False).head(35).iterrows():
    print(f"  GEN-OTH: {r['Entry number']} {r['Date']} ${r['amt']:>11,.2f} | Prep={r['Preparer']} Appr={r['Approver']} | {r['Description']}")

# 3C. ALL 24 Inventory Manual Stock Count Adjustments!
print("\n3C. ALL 24 Manual Inventory Stock Count Adjustments:")
stk = df[(df["Source"] == "Inventory") & (df["Preparer"] != "SYSTEM")].groupby("Entry number").agg(
    dt=("Date", "first"), prep=("Preparer", "first"), appr=("Approver", "first"),
    inv_dr=("Debit", lambda s: s[df.loc[s.index, "Account_clean"].str.startswith("INVENTORY")].sum()),
    inv_cr=("Credit", lambda s: s[df.loc[s.index, "Account_clean"].str.startswith("INVENTORY")].sum()),
    desc=("Description", "first"),
).reset_index()
stk["net_inv"] = stk["inv_dr"] - stk["inv_cr"]
print(stk.sort_values("net_inv").to_string(index=False))

# 3D. ALL Property entries (Depreciation / Disposals / Additions / Impairments) & Treasury entries!
print("\n3D. Property Source entries summary:")
prop = df[df["Source"] == "Property"].groupby("Entry number").agg(
    dt=("Date", "first"), amt=("Debit", "sum"), prep=("Preparer", "first"), appr=("Approver", "first"),
    accs=("Account_clean", lambda s: "|".join(sorted(set(s)))), desc=("Description", "first")
).reset_index()
print(prop.sort_values("amt", ascending=False).head(20).to_string(index=False))

print("\n3E. Treasury Source entries summary:")
treas = df[df["Source"] == "Treasury"].groupby("Entry number").agg(
    dt=("Date", "first"), amt=("Debit", "sum"), prep=("Preparer", "first"), appr=("Approver", "first"),
    accs=("Account_clean", lambda s: "|".join(sorted(set(s)))), desc=("Description", "first")
).reset_index()
print(treas.sort_values("amt", ascending=False).head(20).to_string(index=False))

# 3F. Check ALL remaining Expense Claim suspects (Robin P. Fenfield, Esme D. Northwell, etc.)
print("\n3F. Check Robin P. Fenfield & Esme D. Northwell vs Emil K. Merwood (Field Service!):")
exp = df[(df["Source"] == "Expense Claims") & (df["Credit"] > 0)].copy()
exp_e = exp.groupby("Entry number").agg(dt=("Date", "first"), amt=("Credit", "sum"), prep=("Preparer", "first"), appr=("Approver", "first")).reset_index()
print("Claims >= $450 and < $500 by Approver (who approves them?):")
u5 = exp_e[(exp_e["amt"] >= 450) & (exp_e["amt"] < 500)]
print(u5.groupby(["prep", "appr"]).agg(cnt=("amt", "count"), tot=("amt", "sum"), sample=("Entry number", "first")).sort_values("cnt", ascending=False).head(15).to_string())

# 3G. Inspect ALL special records.zip folders (meeting_minutes, board_resolution, property_purchase_file, lease_agreement, rent_schedule, loan_agreement, loan_statement, capital_event, share_register, insurance_policy)
print("\n" + "=" * 80)
print("PART 4: RECORDS.ZIP SPECIAL DOCUMENTS SUMMARY")
print("=" * 80)
with zipfile.ZipFile(zpath) as zf:
    for folder in ["meeting_minutes", "board_resolution", "capital_event", "share_register", "property_purchase_file", "property_title", "lease_agreement", "rent_schedule", "loan_agreement", "loan_statement", "insurance_policy", "tax_filings"]:
        fls = sorted([n for n in znames if n.startswith(folder + "/") and not n.endswith("/")])
        print(f"\n--- {folder} ({len(fls)} files): {fls} ---")
        for f in fls[:6]:
            raw = zf.read(f)
            if f.endswith(".html"):
                txt = BeautifulSoup(raw.decode("utf-8", errors="replace"), "lxml").get_text(" | ", strip=True)
                print(f"  [{f}]: {txt[:500]}")
            elif f.endswith(".csv"):
                txt = raw.decode("utf-8", errors="replace")
                print(f"  [{f}]: {txt[:500]}")
            else:
                print(f"  [{f}]: ({len(raw)} bytes binary)")

