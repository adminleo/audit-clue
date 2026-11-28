"""
Final zero-unit forensic checks before surgical PBC requests:
  1. Revenue date vs COGS shipment date (cutoff / premature recognition!)
  2. True customer collection rate (Deposit - <Customer> vs Sales AR)
  3. Stock count adjustment direction (Inventory Debit = surplus vs Credit = shortage) by Site & Quarter
  4. Fast-pay AP suppliers & Kilview price drift & AP duplicate-suffix non-voided list
  5. General wire payees by (Preparer, Approver, Self-Approved)
  6. Relocation allowances & Petra A. Radmore wage jump
"""

import io
import re
import zipfile
from pathlib import Path
import numpy as np
import pandas as pd

from _paths import REPO_ROOT as ROOT, get_data_dir, get_cache_dir
df = pd.read_csv(get_data_dir() / "ledger.csv.gz", dtype=str, low_memory=False)
df["Debit"] = pd.to_numeric(df["Debit"], errors="coerce").fillna(0.0)
df["Credit"] = pd.to_numeric(df["Credit"], errors="coerce").fillna(0.0)
df["Date"] = pd.to_datetime(df["Posting date"], format="%m/%d/%Y", errors="coerce")
df["YM"] = df["Date"].dt.strftime("%Y-%m")
df["Acc"] = df["Account"].str.replace(r"^Source account\s+", "", regex=True)
non_open = df[df["Entry number"] != "GJ-2025-0000001"].copy()

with zipfile.ZipFile(get_data_dir() / "records.zip") as z:
    def rcsv(m):
        lines = z.read(m).decode("utf-8", errors="replace").splitlines()
        start = next((i + 1 for i, l in enumerate(lines) if l.strip() == ""), 0)
        return pd.read_csv(io.StringIO("\n".join(lines[start:])))
    staff = rcsv("company/staff-directory.csv")
    suppliers = rcsv("company/supplier-list.csv")
    disclosures = rcsv("disclosures/all.csv")

emp_by_no = staff.set_index(staff["Employee no"].astype(str)).to_dict("index")

# 1. SALE DATE vs COGS SHIPMENT DATE
print("================ 1. SALE INVOICE DATE vs COGS SHIPMENT DATE ================")
sales = non_open[(non_open["Acc"] == "SERVICE REVENUE 001 Product sales") & (non_open["Credit"] > 0)].copy()
sales["InvNo"] = sales["Document number"]
sales["SR"] = sales["Memo"].str.extract(r"SR\s+(\d+)", expand=False)
sales["Cust"] = sales["Memo"].str.extract(r"^(.+?)\s+inv\s+", expand=False)

cogs = non_open[(non_open["Acc"] == "COGS 001 Cost of goods sold") & (non_open["Debit"] > 0)].copy()
cogs["InvNo"] = cogs["Memo"].str.extract(r"for\s+(INV-\d+)", expand=False)

sc_m = pd.merge(
    sales[["Entry number", "Date", "YM", "InvNo", "Credit", "SR", "Cust"]],
    cogs[["Entry number", "Date", "YM", "InvNo", "Debit"]],
    on="InvNo",
    suffixes=("_sale", "_cogs"),
)
sc_m["DiffDays"] = (sc_m["Date_cogs"] - sc_m["Date_sale"]).dt.days
print("DiffDays (COGS date - Sale date) value counts (top 15):")
print(sc_m["DiffDays"].value_counts().head(15))

cross_period = sc_m[sc_m["YM_sale"] != sc_m["YM_cogs"]].copy()
print(f"\nSales where COGS is in a DIFFERENT month than Sale: {len(cross_period)} (${cross_period['Credit'].sum():,.2f})")
print("Cross-period breakdown by (YM_sale -> YM_cogs):")
print(cross_period.groupby(["YM_sale", "YM_cogs"]).agg(cnt=("InvNo", "count"), rev=("Credit", "sum")))
print("\nCross-period (2025-12 -> 2026-01) by Sales Rep:")
dec_jan = cross_period[(cross_period["YM_sale"] == "2025-12") & (cross_period["YM_cogs"] == "2026-01")]
if len(dec_jan) > 0:
    print(dec_jan.groupby("SR").agg(cnt=("InvNo", "count"), rev=("Credit", "sum"), max_gap=("DiffDays", "max"), sample=("Entry number_sale", "first")))
    for _, r in dec_jan.sort_values("Credit", ascending=False).head(15).iterrows():
        info = emp_by_no.get(str(r["SR"]), {})
        print(f"  CUTOFF: {r['Entry number_sale']} sale={str(r['Date_sale'].date())} cogs={str(r['Date_cogs'].date())} (+{r['DiffDays']}d) ${r['Credit']:10,.2f} | SR {r['SR']} ({info.get('Name')}, {info.get('Person ID')}) | {r['Cust']}")

print("\nALL Sales with DiffDays > 5 (billed BEFORE shipment!):")
early_bill = sc_m[sc_m["DiffDays"] > 5].sort_values("DiffDays", ascending=False)
print(f"Count with DiffDays > 5: {len(early_bill)}")
for _, r in early_bill.head(20).iterrows():
    info = emp_by_no.get(str(r["SR"]), {})
    print(f"  EARLY-BILL: {r['Entry number_sale']} sale={str(r['Date_sale'].date())} cogs={str(r['Date_cogs'].date())} (+{r['DiffDays']}d) ${r['Credit']:10,.2f} | SR {r['SR']} ({info.get('Name')}, {info.get('Person ID')}) | {r['Cust']}")

# 2. TRUE CUSTOMER COLLECTION RATE
print("\n================ 2. CUSTOMER AR COLLECTION RATE (MATCHING DEPOSIT MEMOS) ================")
ar_dr = non_open[(non_open["Acc"] == "AR 001 Accounts receivable") & (non_open["Debit"] > 0)].copy()
ar_dr["Cust"] = ar_dr["Memo"].str.extract(r"^(.+?)\s+inv\s+", expand=False)
ar_cr = non_open[(non_open["Acc"] == "AR 001 Accounts receivable") & (non_open["Credit"] > 0)].copy()
ar_cr["Cust"] = ar_cr["Memo"].str.replace(r"^Deposit\s*-\s*", "", regex=True).str.replace(r"\s+credit note.*$", "", regex=True).str.strip()

c_dr = ar_dr.groupby("Cust")["Debit"].sum()
c_cr = ar_cr.groupby("Cust")["Credit"].sum()
c_df = pd.DataFrame({"billed": c_dr, "collected": c_cr}).fillna(0.0)
c_df["unpaid"] = c_df["billed"] - c_df["collected"]
c_df["pct_paid"] = c_df["collected"] / c_df["billed"].replace(0, np.nan)
print("Top 15 Customers with highest unpaid AR (or lowest % paid among >$100k billed):")
big_c = c_df[c_df["billed"] >= 100000].sort_values("pct_paid")
for cust, r in big_c.head(15).iterrows():
    print(f"  {cust:42s} | billed=${r['billed']:11,.2f} | paid=${r['collected']:11,.2f} | unpaid=${r['unpaid']:11,.2f} ({r['pct_paid']*100:5.1f}%)")

# 3. STOCK COUNT ADJUSTMENTS: DEBIT (SURPLUS) vs CREDIT (SHORTAGE) TO INVENTORY 001
print("\n================ 3. STOCK COUNT ADJUSTMENTS (INVENTORY 001 DEBIT vs CREDIT) ================")
sc = non_open[(non_open["Acc"] == "INVENTORY 001 Inventory") & (non_open["Memo"].str.contains("Stock count", case=False, na=False))].copy()
sc["Site"] = sc["Document number"].str.extract(r"(SITE-\d+)", expand=False)
sc["Quarter"] = sc["Document number"].str.extract(r"(2025-Q\d)", expand=False)
sc["NetInv"] = sc["Debit"] - sc["Credit"]  # positive = stock added, negative = shortage write-off
print(sc.pivot_table(index="Site", columns="Quarter", values="NetInv", aggfunc="sum").fillna(0))
print("\nAll Stock Count entries sorted by abs(NetInv):")
for _, r in sc.reindex(sc["NetInv"].abs().sort_values(ascending=False).index).head(12).iterrows():
    print(f"  {r['Entry number']} {r['Posting date']} {r['Document number']:20s} NetInv=${r['NetInv']:+10,.2f} | Prep:{r['Preparer']} Appr:{r['Approver']}")

# 4. AP DUPLICATE-SUFFIX CHECK: WHICH ONES WERE ACTUALLY PAID TWICE (NOT VOIDED!)
print("\n================ 4. AP DUPLICATE-SUFFIX INVOICES ACTUALLY PAID TWICE ================")
ap_inv = non_open[(non_open["Source"] == "Accounts Payable") & (non_open["Acc"] == "AP 001 Accounts payable") & (non_open["Credit"] > 0)].copy()
ap_pay = non_open[(non_open["Source"] == "Cash Disbursements") & (non_open["Acc"] == "AP 001 Accounts payable") & (non_open["Debit"] > 0)].copy()
def parse_ap(memo):
    m = re.search(r"(?:AP pymt\s*-\s*)?(.+?)\s+inv\s+([A-Za-z0-9\-]+)", str(memo), re.I)
    return (m.group(1).strip(), m.group(2).strip()) if m else ("", "")
ap_inv[["Sup", "Ref"]] = ap_inv["Memo"].apply(lambda s: pd.Series(parse_ap(s)))
ap_pay[["Sup", "Ref"]] = ap_pay["Memo"].apply(lambda s: pd.Series(parse_ap(s)))
paid_pairs = set(zip(ap_pay["Sup"], ap_pay["Ref"]))
ap_inv["WasPaid"] = [p in paid_pairs for p in zip(ap_inv["Sup"], ap_inv["Ref"])]

def norm_inv(s):
    s = str(s).strip()
    s = re.sub(r"^(CR-|R-|A-|DUP-)", "", s)
    s = re.sub(r"(-A|-1|-2|R)$", "", s)
    return s
ap_inv["Norm"] = ap_inv["Ref"].apply(norm_inv)
paid_inv = ap_inv[ap_inv["WasPaid"]].copy()
g_paid = paid_inv.groupby(["Sup", "Norm"]).agg(
    cnt=("Entry number", "count"),
    refs=("Ref", list),
    amts=("Credit", list),
    entries=("Entry number", list),
    preps=("Preparer", list),
    apprs=("Approver", list),
    dates=("Posting date", list),
).reset_index()
g_paid_dup = g_paid[g_paid["cnt"] > 1]
print(f"PAID-TWICE normalized duplicate invoice groups: {len(g_paid_dup)}")
print("By (Preparer, Approver) across all paid-twice duplicate groups:")
prep_appr = []
for _, r in g_paid_dup.iterrows():
    for p, a in zip(r["preps"], r["apprs"]):
        prep_appr.append((r["Sup"], p, a))
print(pd.DataFrame(prep_appr, columns=["Sup", "Prep", "Appr"]).value_counts().head(20))
print("\nFirst 12 paid-twice suffix duplicate groups:")
for _, r in g_paid_dup.head(12).iterrows():
    print(f"  {r['Sup']:35s} | refs={r['refs']} | amts={r['amts']} | entries={r['entries']} | preps={r['preps']} | apprs={r['apprs']}")

# 5. GENERAL WIRES TO NON-SUPPLIERS: GROUP BY PREPARER & APPROVER & PAYEE TYPE
print("\n================ 5. NON-SUPPLIER GENERAL WIRES (SELF-APPROVED OR SINGLE-PREPARER) ================")
sup_set = set(suppliers["Name"].astype(str))
gw = non_open[(non_open["Source"] == "General") & (non_open["Memo"].str.contains("Wire payment", case=False, na=False)) & (non_open["Debit"] > 0)].copy()
gw["PayeeFull"] = gw["Memo"].str.replace(r"^Wire payment\s*-\s*", "", regex=True)
gw["InSupList"] = gw["PayeeFull"].apply(lambda x: any(s in x for s in sup_set))
non_sup_gw = gw[(~gw["InSupList"]) & (~gw["PayeeFull"].str.contains("Federal Tax|State Department|Zimvard Insurance", case=False))].copy()
print(f"Non-supplier, non-tax, non-insurance General wires: {len(non_sup_gw)} entries, ${non_sup_gw['Debit'].sum():,.2f}")
print("By (Preparer, Approver):")
print(non_sup_gw.groupby(["Preparer", "Approver"]).agg(cnt=("Entry number", "count"), tot=("Debit", "sum"), payees=("PayeeFull", "nunique")))

# 6. RELOCATION ALLOWANCES & PETRA RADMORE WAGE JUMP
print("\n================ 6. RELOCATION ALLOWANCES & PETRA RADMORE ================")
for kw in ["relocation", "682269"]:
    sub = non_open[non_open["Memo"].str.contains(kw, case=False, na=False) & (non_open["Debit"] > 0)]
    print(f"--- Keyword: {kw} ({len(sub)} lines) ---")
    for _, r in sub.head(15).iterrows():
        print(f"  {r['Entry number']} {r['Posting date']} {r['Source']:12s} {r['Acc']:32s} ${r['Debit']:10,.2f} | {r['Memo']} | Prep:{r['Preparer']} Appr:{r['Approver']}")

# Check who Anton E. Stanmore, Quinn D. Halworth, Robin C. Greenmore are in staff directory
for nm in ["Anton E. Stanmore", "Quinn D. Halworth", "Robin C. Greenmore"]:
    m = staff[staff["Name"] == nm]
    print("STAFF:", nm, "->", m.to_dict("records"))

# 7. FAST-PAID SUPPLIERS: CHECK WHICH SUPPLIER HAS PAYMENT TERMS != ACTUAL LAG
# Look at Belley Seals Co vs Junbar Optics LLC vs Zimgate Bearings LLC vs Pellwell Fasteners Ltd vs Corbridge Actuators Co
print("\n================ 7. AP FAST-PAID SUPPLIERS: INDIVIDUAL FAST ENTRIES ================")
ap_inv_m = pd.merge(
    ap_inv[["Entry number", "Date", "Sup", "Ref", "Credit", "Preparer", "Approver"]],
    ap_pay[["Entry number", "Date", "Sup", "Ref", "Debit"]],
    on=["Sup", "Ref"],
    suffixes=("_inv", "_pay"),
)
ap_inv_m["Lag"] = (ap_inv_m["Date_pay"] - ap_inv_m["Date_inv"]).dt.days
# Check suppliers with median lag <= 8d — how many entries have lag <= 8d and what are their AP counts?
for sup in ["Belley Seals Co", "Quorport Consulting Inc", "Ostiton Seals Inc", "Zimside Seals LLC",
            "Holcliff Radiation Electronics LLC", "Terniton Alloys Ltd", "Kelmere Radiation Electronics Co",
            "Havway Optics Ltd", "Kilside Facilities Co", "Pellwell Fasteners Ltd", "Kilview Radiation Electronics Co"]:
    g = ap_inv_m[ap_inv_m["Sup"] == sup].sort_values("Date_inv")
    if len(g) > 0:
        print(f"  {sup:38s} | n={len(g):3d} | tot=${g['Credit'].sum():11,.2f} | lag min/med/max={g['Lag'].min()}/{g['Lag'].median():.0f}/{g['Lag'].max()} | first={g['Entry number_inv'].iloc[0]} last={g['Entry number_inv'].iloc[-1]}")
