"""
Zero-unit blindspot eliminator across ALL remaining fraud archetypes (#5, #6, #7, #8, #9, #10, #11, #12, Worked Example):
1. Check authority_matrix/all.csv and access_rights/* full contents.
2. Check ALL 514 Cash Disbursements without a 2025 AP invoice against opening_items/all.csv (ANY phantom CD?!).
3. Check EVERY debit to FIXED ASSET 001 / BUILDINGS 001 / LAND 001 across ALL Sources (improper capitalization #10!).
4. Check SAME-WEEK (7-day) Split-PO clusters across ALL 264 suppliers at $5k, $10k, $25k, $50k, $250k (#5!).
   Also check "just below threshold" clustering per supplier in tight bands ([4500,5000), [9000,10000), [22500,25000), [45000,50000), [225000,250000))!
5. Check Inventory & COGS integrity:
   - Any Inventory credit NOT from Sales COGS or Stock Count?
   - Any Inventory debit NOT from AP Goods or Stock Count or Sales Return?
   - Any COGS credit (sales return) without a matching Sales Credit Note, or vice versa?
6. Check Round-tripping (#11):
   - Any Cash Receipt matching exact amount of an AP payment / General wire within +-14 days?
   - Any Customer with identical City/name pattern or weird payment behavior (all paid in <5d, or huge unpaid invoice >60d old)?
   - Check ALL Sales invoices <= 2025-11-15 with NO matching Cash Receipt of same amount!
7. Check ALL 264 suppliers for:
   - Monthly spend spikes / sudden start / sudden stop / exact-same-amount repeats (like Belham $519.90 & Lumhaven $2864.01!)
   - Check ALL services suppliers with repeating identical amounts or weird terms!
8. Check Bank Fees, Interest Income, Sales Tax, Property Tax, Payroll Tax, Travel/Meals credits (notice TRAVEL 001 had CR=$144.99!).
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
    znames = zf.namelist()
    def rcsv(name: str) -> pd.DataFrame:
        raw = zf.read(name).decode("utf-8", errors="replace").replace("\r\n", "\n")
        lines = raw.split("\n")
        b = next((i for i, l in enumerate(lines) if l.strip() == ""), -1)
        return pd.read_csv(io.StringIO("\n".join(lines[b + 1 :]) if b >= 0 else raw))
    staff = rcsv("company/staff-directory.csv")
    suppliers = rcsv("company/supplier-list.csv")
    customers = rcsv("company/customer-list.csv")
    auth = rcsv("authority_matrix/all.csv")
    open_items = rcsv("opening_items/all.csv")
    print("=" * 80)
    print("1. AUTHORITY MATRIX & ACCESS RIGHTS")
    print("=" * 80)
    print(auth.to_string(index=False))
    for af in sorted([n for n in znames if n.startswith("access_rights/") and not n.endswith("/")]):
        print(f"\n--- {af} ---")
        print(rcsv(af).to_string(index=False))

# ==============================================================================
# 2. CASH DISBURSEMENTS vs AP + OPENING_ITEMS RECONCILIATION
# ==============================================================================
print("\n" + "=" * 80)
print("2. CASH DISBURSEMENTS WITHOUT 2025 AP INVOICE vs OPENING_ITEMS")
print("=" * 80)
print(f"opening_items cols={list(open_items.columns)} rows={len(open_items)}")
print(open_items.head(8).to_string(index=False))

ap_inv = df[(df["Source"] == "Accounts Payable") & (df["Account_clean"] == "AP 001 Accounts payable") & (df["Credit"] > 0)].copy()
ap_inv["sup"] = ap_inv["Description"].str.extract(r"^(.+?)\s+inv\s+")
ap_inv["inv_ref"] = ap_inv["Description"].str.extract(r"\sinv\s+(\S+)")
ap_inv["amt"] = ap_inv["Credit"]

cd = df[(df["Source"] == "Cash Disbursements") & (df["Account_clean"] == "AP 001 Accounts payable")].copy()
cd["sup"] = cd["Description"].str.extract(r"^AP pymt\s*-\s*(.+?)\s+inv\s+")
cd["inv_ref"] = cd["Description"].str.extract(r"\sinv\s+(\S+)")
cd["amt"] = cd["Debit"]

ap_keyset = set(zip(ap_inv["sup"], ap_inv["inv_ref"]))
# Check opening_items ref column!
ref_col = [c for c in open_items.columns if "ref" in c.lower() or "inv" in c.lower() or "doc" in c.lower() or "num" in c.lower()]
print(f"opening_items ref-like cols: {ref_col}")
oi_refs = set(open_items[ref_col[0]].astype(str).str.strip()) if ref_col else set()
cd_no_ap = cd[~cd.apply(lambda r: (r["sup"], r["inv_ref"]) in ap_keyset, axis=1)].copy()
cd_no_ap["in_oi"] = cd_no_ap["inv_ref"].astype(str).isin(oi_refs)
print(f"CD without 2025 AP invoice: {len(cd_no_ap)} | in opening_items: {cd_no_ap['in_oi'].sum()} | NOT in opening_items: {(~cd_no_ap['in_oi']).sum()}")
if (~cd_no_ap["in_oi"]).any():
    print(cd_no_ap[~cd_no_ap["in_oi"]][["Entry number", "Date", "sup", "inv_ref", "amt", "Preparer", "Approver"]].head(30).to_string(index=False))

# ==============================================================================
# 3. IMPROPER CAPITALIZATION CHECK (#10): EVERY ENTRY TOUCHING FIXED ASSET / BUILDINGS / LAND
# ==============================================================================
print("\n" + "=" * 80)
print("3. ALL ENTRIES TOUCHING FIXED ASSET 001 / BUILDINGS 001 / LAND 001")
print("=" * 80)
cap = df[df["Account_clean"].isin(["FIXED ASSET 001 Property and equipment", "BUILDINGS 001 Buildings", "LAND 001 Land"])].copy()
print("By Source & Account:")
print(cap.groupby(["Source", "Account_clean"]).agg(cnt=("Debit", "count"), dr=("Debit", "sum"), cr=("Credit", "sum")))
non_ap_cap = cap[cap["Source"] != "Accounts Payable"]
if len(non_ap_cap):
    print("\nNon-AP Fixed Asset / Buildings / Land entries:")
    print(non_ap_cap[["Entry number", "Date", "Source", "Account_clean", "Debit", "Credit", "Preparer", "Approver", "Description"]].to_string(index=False))

# ==============================================================================
# 4. SAME-WEEK (7-DAY) SPLIT-PO & STRICT THRESHOLD CLUSTERING (#5)
# ==============================================================================
print("\n" + "=" * 80)
print("4. SAME-WEEK (7-DAY) SPLIT-PO & TIGHT THRESHOLD CLUSTERING ACROSS ALL 264 SUPPLIERS")
print("=" * 80)
sup_cat = suppliers.set_index("Name")["Category"].to_dict()
ap_inv["cat"] = ap_inv["sup"].map(sup_cat)

# Check tight below-threshold clustering for ALL thresholds: $5k, $10k, $25k, $50k, $250k!
for lim, lo in [(5000, 4200), (10000, 8500), (25000, 21000), (50000, 42000), (250000, 210000)]:
    rows = []
    for sup, g in ap_inv.groupby("sup"):
        n = len(g)
        if n < 5:
            continue
        in_b = ((g["amt"] >= lo) & (g["amt"] < lim)).sum()
        abv = ((g["amt"] >= lim) & (g["amt"] < lim * 1.5)).sum()
        ge_lim = (g["amt"] >= lim).sum()
        # Count 7-day rolling windows where >=2 invoices are each < lim and sum >= lim (and at least one is >= lim*0.45)
        gs = g.sort_values("Date_dt")
        dts = gs["Date_dt"].values
        amts = gs["amt"].values
        eids = gs["Entry number"].values
        wk_splits = 0
        sample_wk = ""
        i = 0
        while i < len(gs):
            j = i + 1
            while j < len(gs) and (dts[j] - dts[i]) <= np.timedelta64(6, "D"):
                j += 1
            sub_a = amts[i:j]
            sub_u = sub_a[sub_a < lim]
            if len(sub_u) >= 2 and sub_u.sum() >= lim and sub_u.max() >= lim * 0.45 and (sub_a < lim).all():
                wk_splits += 1
                if not sample_wk:
                    sample_wk = f"{eids[i]}({len(sub_u)}x max=${sub_u.max():,.0f} sum=${sub_u.sum():,.0f})"
                i = j
            else:
                i += 1
        if wk_splits >= 3 or (in_b >= 4 and in_b >= 2 * abv):
            rows.append({
                "sup": sup, "cat": g["cat"].iloc[0], "n": n, "in_b": in_b, "abv": abv, "ge_lim": ge_lim,
                "pct_b": 100 * in_b / n, "wk_splits": wk_splits, "pct_wk": 100 * wk_splits / n,
                "max_a": g["amt"].max(), "tot": g["amt"].sum(), "sample": sample_wk or g["Entry number"].iloc[0]
            })
    if rows:
        rdf = pd.DataFrame(rows).sort_values(["wk_splits", "pct_b"], ascending=False)
        print(f"\n  --- Threshold ${lim:,} (band ${lo:,}-${lim:,}) ---")
        print(rdf.head(12).to_string(index=False))

# ==============================================================================
# 5. INVENTORY & COGS INTEGRITY (#8 & #9)
# ==============================================================================
print("\n" + "=" * 80)
print("5. INVENTORY & COGS INTEGRITY")
print("=" * 80)
inv_acc = df[df["Account_clean"] == "INVENTORY 001 Inventory"]
print("INVENTORY 001 by Source:")
print(inv_acc.groupby("Source").agg(cnt=("Debit", "count"), dr=("Debit", "sum"), cr=("Credit", "sum")))
cogs_acc = df[df["Account_clean"] == "COGS 001 Cost of goods sold"]
print("\nCOGS 001 by Source:")
print(cogs_acc.groupby("Source").agg(cnt=("Debit", "count"), dr=("Debit", "sum"), cr=("Credit", "sum")))
# Check Inventory entries with weird memo!
inv_non_std = inv_acc[(inv_acc["Source"] == "Inventory") & (~inv_acc["Description"].str.match(r"^(COGS for INV-|Return to stock|Stock count adjustment)", case=False, na=False))]
print(f"\nInventory Source entries with unusual memo: {len(inv_non_std)}")
if len(inv_non_std):
    print(inv_non_std[["Entry number", "Date", "Debit", "Credit", "Preparer", "Approver", "Description"]].head(20).to_string(index=False))

# Check EVERY Sales Credit Note (111) vs COGS Credit (return to stock)!
sales_cn = df[(df["Source"] == "Sales") & (df["Account_clean"].str.startswith("SERVICE REVENUE")) & (df["Debit"] > 0)].copy()
sales_cn["cn"] = sales_cn["Document number"].astype(str).str.strip()
cogs_ret = df[(df["Source"] == "Inventory") & (df["Account_clean"] == "COGS 001 Cost of goods sold") & (df["Credit"] > 0)].copy()
print(f"\nSales Credit Notes: {len(sales_cn)} (Product REV 001: {(sales_cn['Account_clean'].str.contains('001')).sum()}, Service REV 002: {(sales_cn['Account_clean'].str.contains('002')).sum()}) | COGS Return-to-Stock Credits: {len(cogs_ret)}")
if len(cogs_ret):
    print("Sample COGS Credit memos:", cogs_ret["Description"].head(5).tolist())

# ==============================================================================
# 6. INVOICE-LEVEL UNPAID AR (INVOICED <= 2025-11-15 WITH NO EXACT MATCHING DEPOSIT!)
# ==============================================================================
print("\n" + "=" * 80)
print("6. INVOICE-LEVEL UNPAID AR (BILLED <= 2025-11-15, NEVER PAID BY 2026-01-31!)")
print("=" * 80)
ar_invs = df[(df["Source"] == "Sales") & (df["Account_clean"] == "AR 001 Accounts receivable") & (df["Debit"] > 0)].copy()
ar_invs["cust"] = ar_invs["Description"].str.extract(r"^(.+?)\s+inv\s+")
ar_invs["sr"] = ar_invs["Description"].str.extract(r"SR\s+(\d+)")
ar_cns = df[(df["Source"] == "Sales") & (df["Account_clean"] == "AR 001 Accounts receivable") & (df["Credit"] > 0)].copy()
ar_cns["cust"] = ar_cns["Description"].str.extract(r"^(.+?)\s+credit note\s+")
ar_deps = df[(df["Source"] == "Cash Receipts") & (df["Account_clean"] == "AR 001 Accounts receivable") & (df["Credit"] > 0)].copy()
ar_deps["cust"] = ar_deps["Description"].str.extract(r"Deposit\s*-\s*(.+)$")

# Build per-customer multiset of credits (deposits + credit notes) rounded to cents
from collections import Counter
cust_credits: dict[str, Counter] = {}
for _, r in ar_deps.iterrows():
    cust_credits.setdefault(r["cust"], Counter())[round(r["Credit"], 2)] += 1
for _, r in ar_cns.iterrows():
    cust_credits.setdefault(r["cust"], Counter())[round(r["Credit"], 2)] += 1

unpaid_old = []
emp_map = staff.set_index(staff["Employee no"].astype(str))["Name"].to_dict()
for _, r in ar_invs.sort_values("Date").iterrows():
    amt_r = round(r["Debit"], 2)
    c = cust_credits.get(r["cust"], Counter())
    if c[amt_r] > 0:
        c[amt_r] -= 1
    else:
        if r["Date"] <= "2025-11-30":
            unpaid_old.append(r)

print(f"Total Sales invoices <= 2025-11-30 with NO exact matching Deposit or Credit Note: {len(unpaid_old)}")
uodf = pd.DataFrame(unpaid_old)
if len(uodf):
    print("By Sales Rep:")
    print(uodf.groupby("sr").agg(cnt=("Debit", "count"), tot=("Debit", "sum"), name=("sr", lambda s: emp_map.get(s.iloc[0], "?"))))
    print("\nTop 25 LARGEST unpaid Sales invoices <= 2025-11-30:")
    for _, r in uodf.sort_values("Debit", ascending=False).head(25).iterrows():
        print(f"  UNPAID-AR: {r['Entry number']} {r['Date']} ${r['Debit']:>11,.2f} | {r['cust']:<36} | SR={r['sr']}({emp_map.get(r['sr'],'?')}) | Prep={r['Preparer']}")

# ==============================================================================
# 7. ROUND-TRIPPING & WEIRD LEDGER CREDITS / TRAVEL CREDIT / ALL ODD MEMOS
# ==============================================================================
print("\n" + "=" * 80)
print("7. WEIRD CREDITS (TRAVEL 001 CR, PROF FEES CR, BANK FEES, ETC.) & ROUND-TRIP CHECK")
print("=" * 80)
tr_cr = df[(df["Account_clean"] == "TRAVEL 001 Travel") & (df["Credit"] > 0)]
print("TRAVEL 001 Credits:")
print(tr_cr[["Entry number", "Date", "Source", "Credit", "Preparer", "Approver", "Description"]].to_string(index=False))

# Check ALL AP suppliers with >= 3 invoices of EXACT SAME PENNY AMOUNT (not just top 20!)
same_amt = ap_inv.groupby(["sup", "amt"]).agg(cnt=("Entry number", "count"), min_d=("Date", "min"), max_d=("Date", "max"), sample=("Entry number", "first")).reset_index()
print("\nALL AP (supplier, amount) pairs occurring >= 3 times:")
print(same_amt[same_amt["cnt"] >= 3].sort_values("cnt", ascending=False).to_string(index=False))

# Check EVERY Cash Receipt Deposit amount that ALSO appears as a General Wire or Cash Disbursement amount (> $5,000)!
dep_amts = set(ar_deps[ar_deps["Credit"] >= 5000]["Credit"].round(2))
wire_amts = set(df[(df["Source"] == "General") & (df["Account_clean"].str.startswith("CASH")) & (df["Credit"] >= 5000)]["Credit"].round(2))
cd_amts = set(cd[cd["Debit"] >= 5000]["Debit"].round(2))
print(f"\nExact dollar matches (>= $5,000): Deposits & Wires = {len(dep_amts & wire_amts)} | Deposits & CDs = {len(dep_amts & cd_amts)}")
if dep_amts & wire_amts:
    print("  Dep & Wire matches:", sorted(dep_amts & wire_amts)[:10])

# Check ALL AP payments where lag <= 5 days AND supplier's median lag >= 15 days (count per supplier!)
cd_m = cd.groupby(["sup", "inv_ref"])["Date_dt"].min().to_dict()
ap_inv["pay_dt"] = ap_inv.apply(lambda r: cd_m.get((r["sup"], r["inv_ref"]), pd.NaT), axis=1)
ap_inv["lag"] = (ap_inv["pay_dt"] - ap_inv["Date_dt"]).dt.days
sup_med_lag = ap_inv.groupby("sup")["lag"].median().to_dict()
ap_inv["med_lag"] = ap_inv["sup"].map(sup_med_lag)
fast_anoms = ap_inv[(ap_inv["lag"] <= 5) & (ap_inv["med_lag"] >= 14)]
print(f"\nALL AP invoices paid <= 5 days when supplier median lag >= 14 days: {len(fast_anoms)}")
print(fast_anoms.groupby("sup").agg(
    fast_cnt=("lag", "count"),
    tot_cnt=("sup", lambda s: len(ap_inv[ap_inv["sup"] == s.iloc[0]])),
    med_lag=("med_lag", "first"),
    min_lag=("lag", "min"),
    tot_fast=("amt", "sum"),
    sample=("Entry number", "first"),
).sort_values(["fast_cnt", "tot_fast"], ascending=False).head(25).to_string())
