"""Zero-unit deep forensic check for Practice Culprit #6:
1. Compare cached Pellwell (GJ-2025-0013887) vs Ostmark (GJ-2025-0010262)
2. ALL Ostmark Actuators Inc & fast-pay goods/services suppliers in ledger
3. Nora S. Keston (p-00105) staff record, expense claims, payroll, reports
4. ALL early-billed sales invoices (cross-quarter / cross-year, Laura vs Dev, ALL customers)
5. ALL Credit notes in Jan 2026 & late 2025
6. Check ALL other <$25k goods AP with Approver (Rinport, Varburn, Varpoint, Zimgate, Monwell, etc.)
"""
import io, re, zipfile
from pathlib import Path
import pandas as pd

from _paths import REPO_ROOT as ROOT, get_data_dir, get_cache_dir
CACHE = get_cache_dir()

ledger = pd.read_csv(get_data_dir() / "ledger.csv.gz", low_memory=False)
ledger["d"] = pd.to_datetime(ledger["Posting date"], format="%m/%d/%Y")
ledger["Debit"] = pd.to_numeric(ledger["Debit"], errors="coerce").fillna(0.0)
ledger["Credit"] = pd.to_numeric(ledger["Credit"], errors="coerce").fillna(0.0)
ledger["AccCode"] = ledger["Account"].astype(str).str.replace(r"^Source account\s+", "", regex=True)

with zipfile.ZipFile(get_data_dir() / "records.zip") as zf:
    def rcsv(name: str) -> pd.DataFrame:
        raw = zf.read(name).decode("utf-8", errors="replace").replace("\r\n", "\n")
        lines = raw.split("\n")
        b = next((i for i, l in enumerate(lines) if l.strip() == ""), -1)
        return pd.read_csv(io.StringIO("\n".join(lines[b + 1 :]) if b >= 0 else raw))
    staff = rcsv("company/staff-directory.csv")
    sup = rcsv("company/supplier-list.csv")
    cust_files = [n for n in zf.namelist() if "customer" in n.lower()]
    print("Customer files in zip:", cust_files)
    cust = rcsv(cust_files[0]) if cust_files else pd.DataFrame()
    discl = rcsv("disclosures/all.csv")

print("Staff cols:", list(staff.columns))
print("Sup cols:", list(sup.columns))
print("Cust cols:", list(cust.columns))

print("\n" + "=" * 80)
print("1. COMPARE CACHED PELLWELL (GJ-2025-0013887) DOCS")
print("=" * 80)
import json
tx_p = json.loads((CACHE / "tx" / "GJ-2025-0013887.json").read_text(encoding="utf-8"))
for doc in tx_p.get("documents", []):
    did = doc["document_id"]
    fn = re.sub(r"[^A-Za-z0-9._\-]", "_", doc["filename"])
    if any(k in fn for k in ("payee_setup", "account_holder", "registry", "correspondence", "goods_receipt", "vendor_master", "change_history", "contract")):
        txt = (CACHE / "extracted" / f"{did}__{fn}.txt").read_text(encoding="utf-8", errors="replace")
        print(f"--- {fn} ---")
        print(txt[:1200])

print("\n" + "=" * 80)
print("2. ALL OSTMARK ACTUATORS INC & FAST-PAY GOODS SUPPLIERS IN LEDGER")
print("=" * 80)
ap = ledger[(ledger["Source"] == "Purchases") & (ledger["AccCode"].str.startswith("AP 001")) & (ledger["Credit"] > 0)].copy()
cd = ledger[(ledger["Source"] == "Cash disbursements") & (ledger["AccCode"].str.startswith("AP 001")) & (ledger["Debit"] > 0)].copy()

ap["inv"] = ap["Memo"].str.extract(r"Supplier invoice ([^\s]+) -")
ap["sup"] = ap["Memo"].str.extract(r" - (.+)$")
cd["inv"] = cd["Memo"].str.extract(r"Payment of ([^\s]+) -")
cd["sup"] = cd["Memo"].str.extract(r" - (.+)$")

cd_map = cd.drop_duplicates(["sup", "inv"]).set_index(["sup", "inv"])[["d", "Entry number"]].to_dict("index")
ap["pay_d"] = pd.to_datetime([cd_map.get((r.sup, r.inv), {}).get("d", pd.NaT) for r in ap.itertuples()])
ap["lag"] = (ap["pay_d"] - ap["d"]).dt.days
terms_col = next((c for c in sup.columns if "term" in c.lower()), None)
ap = ap.merge(sup[["Name", "Category"] + ([terms_col] if terms_col else [])], left_on="sup", right_on="Name", how="left")

goods_ap = ap[ap["Category"] == "goods"].copy()
g_stats = goods_ap.groupby("sup").agg(
    n=("Credit", "count"),
    tot=("Credit", "sum"),
    med_lag=("lag", "median"),
    min_lag=("lag", "min"),
    n_lag_le5=("lag", lambda s: (s <= 5).sum()),
    n_appr_lt25k=("Credit", lambda s: ((s < 25000) & goods_ap.loc[s.index, "Approver"].notna()).sum()),
    sample=("Entry number", "first"),
).reset_index()

print("Goods suppliers with n_lag_le5 >= 2 OR n_appr_lt25k >= 2:")
hot_g = g_stats[(g_stats["n_lag_le5"] >= 2) | (g_stats["n_appr_lt25k"] >= 2)].sort_values(["n_lag_le5", "n_appr_lt25k"], ascending=False)
print(hot_g.to_string(index=False))

print("\nALL Ostmark Actuators Inc AP invoices:")
ost = ap[ap["sup"] == "Ostmark Actuators Inc"].sort_values("d")
print(ost[["Entry number", "d", "inv", "Credit", "Approver", "lag"]].to_string(index=False))

print("\nALL Rinport Fasteners LLC AP invoices:")
rin = ap[ap["sup"] == "Rinport Fasteners LLC"].sort_values("d")
print(rin[["Entry number", "d", "inv", "Credit", "Approver", "lag"]].to_string(index=False))

print("\nNora S. Keston (p-00105) staff record & claims:")
nora_row = staff[staff["Person ID"] == "p-00105"]
print(nora_row.to_string(index=False))
nora_exp = ledger[(ledger["Source"] == "Expense claims") & (ledger["Preparer ID"] == "p-00105") & (ledger["Credit"] > 0)]
print(f"Nora expense claims: {len(nora_exp)}")
if len(nora_exp):
    print(nora_exp[["Entry number", "d", "Credit", "Approver", "Memo"]].head(5).to_string(index=False))
nora_empno = str(nora_row["Employee no"].iloc[0])
nora_pay = ledger[(ledger["Source"] == "Payroll") & (ledger["Memo"].str.contains(nora_empno, na=False)) & (ledger["Debit"] > 0)]
print(f"Nora payroll sample: {nora_pay['Entry number'].iloc[0] if len(nora_pay) else 'none'}")

# Also check if ANY staff member has last name Blackbrook or first name Esme
print("\nAny staff named Blackbrook or Esme:")
print(staff[staff["Name"].str.contains("Blackbrook|Esme", case=False, na=False)][["Employee no", "Person ID", "Name", "Title", "Manager"]].to_string(index=False))

print("\n" + "=" * 80)
print("3. ALL EARLY-BILLED SALES INVOICES ACROSS ENTIRE 2025 (CROSS-PERIOD CHECK!)")
print("=" * 80)
sales_ar = ledger[(ledger["Source"] == "Sales") & (ledger["AccCode"].str.startswith("AR 001")) & (ledger["Debit"] > 0)].copy()
sales_ar["inv"] = sales_ar["Memo"].str.extract(r"Customer invoice ([^\s]+) -")
sales_ar["cust"] = sales_ar["Memo"].str.extract(r" - (.+)$")

cogs = ledger[(ledger["Source"] == "Sales") & (ledger["AccCode"].str.startswith("COGS 001")) & (ledger["Debit"] > 0)].copy()
cogs["inv"] = cogs["Memo"].str.extract(r"Cost of goods sold ([^\s]+) -")
cogs_map = cogs.groupby("inv")["d"].min().to_dict()

sales_ar["ship_d"] = sales_ar["inv"].map(cogs_map)
sales_ar["early_days"] = (sales_ar["ship_d"] - sales_ar["d"]).dt.days
eb = sales_ar[sales_ar["early_days"] > 0].copy()
rep_col = next((c for c in cust.columns if "rep" in c.lower() or "sales" in c.lower()), None)
if rep_col:
    eb = eb.merge(cust[["Name", rep_col]], left_on="cust", right_on="Name", how="left")
else:
    eb["rep"] = "?"
    rep_col = "rep"
eb["inv_q"] = eb["d"].dt.to_period("Q")
eb["ship_q"] = eb["ship_d"].dt.to_period("Q")
eb["cross_q"] = eb["inv_q"] != eb["ship_q"]
eb["cross_y"] = eb["d"].dt.year != eb["ship_d"].dt.year

print(f"Total early-billed invoices: {len(eb)} | cross-quarter: {eb['cross_q'].sum()} | cross-year (2025->2026): {eb['cross_y'].sum()}")
grp = eb.groupby(["Preparer", "cust", rep_col]).agg(
    n=("Debit", "count"),
    tot=("Debit", "sum"),
    cross_q=("cross_q", "sum"),
    cross_y=("cross_y", "sum"),
    first_d=("d", "min"),
    last_d=("d", "max"),
    sample=("Entry number", "last"),
).reset_index().sort_values(["cross_y", "cross_q", "Preparer", "n"], ascending=[False, False, True, False])
print(grp.to_string(index=False))

print("\nALL Cross-Quarter Early-Billed Invoices:")
cq = eb[eb["cross_q"]].sort_values("d")
print(cq[["Entry number", "d", "ship_d", "early_days", "Debit", "Preparer", "cust", rep_col]].to_string(index=False))

print("\n" + "=" * 80)
print("4. SERVICES SUPPLIERS WITH FAST PAY OR THRESHOLD CLUSTERING")
print("=" * 80)
svc_ap = ap[ap["Category"] == "services"].copy()
s_stats = svc_ap.groupby("sup").agg(
    n=("Credit", "count"),
    tot=("Credit", "sum"),
    med_lag=("lag", "median"),
    min_lag=("lag", "min"),
    n_lag_le5=("lag", lambda s: (s <= 5).sum()),
    n_4500_5000=("Credit", lambda s: ((s >= 4500) & (s < 5000)).sum()),
    n_9000_10000=("Credit", lambda s: ((s >= 9000) & (s < 10000)).sum()),
    sample=("Entry number", "first"),
).reset_index()
hot_s = s_stats[(s_stats["n_lag_le5"] >= 2) | (s_stats["n_4500_5000"] >= 3) | (s_stats["n_9000_10000"] >= 3)].sort_values("n_lag_le5", ascending=False)
print(hot_s.to_string(index=False))

print("\n" + "=" * 80)
print("5. CREDIT NOTES BY MONTH & JAN 2026 CREDIT NOTES")
print("=" * 80)
cn = ledger[(ledger["Source"] == "Sales") & (ledger["AccCode"].str.startswith("AR 001")) & (ledger["Credit"] > 0)].copy()
cn["cust"] = cn["Memo"].str.extract(r" - (.+)$")
cn["month"] = cn["d"].dt.to_period("M")
print(cn.groupby("month").agg(n=("Credit", "count"), tot=("Credit", "sum")).to_string())
cn_jan = cn[cn["d"] >= "2026-01-01"].copy()
if rep_col and rep_col in cust.columns:
    cn_jan = cn_jan.merge(cust[["Name", rep_col]], left_on="cust", right_on="Name", how="left")
print("\nJan 2026 CNs:")
print(cn_jan[["Entry number", "d", "Credit", "Preparer", "Approver", "cust", rep_col, "Memo"]].sort_values("Credit", ascending=False).head(25).to_string(index=False))
