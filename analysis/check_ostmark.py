"""Inspect all Ostmark Actuators Inc ledger entries to determine exact fraudulent entries for Nora S. Keston (p-00105)."""
import pandas as pd
from pathlib import Path

from _paths import REPO_ROOT as ROOT, get_data_dir, get_cache_dir
df = pd.read_csv(get_data_dir() / "ledger.csv.gz", low_memory=False)
df["acc"] = df["Account"].astype(str).str.replace(r"^Source account\s+", "", regex=True)
df["dt"] = pd.to_datetime(df["Posting date"], format="%m/%d/%Y")
df["d"] = df["dt"].dt.strftime("%Y-%m-%d")
df["Debit"] = pd.to_numeric(df["Debit"], errors="coerce").fillna(0.0)
df["Credit"] = pd.to_numeric(df["Credit"], errors="coerce").fillna(0.0)

ap = df[(df["Source"] == "Accounts Payable") & (df["acc"] == "AP 001 Accounts payable") & (df["Credit"] > 0)].copy()
ap["sup"] = ap["Memo"].str.extract(r"^(.+?)\s+inv\s+")
ap["inv_ref"] = ap["Memo"].str.extract(r"\sinv\s+(\S+)")
cd = df[(df["Source"] == "Cash Disbursements") & (df["acc"] == "AP 001 Accounts payable")].copy()
cd["sup"] = cd["Memo"].str.extract(r"^AP pymt\s*-\s*(.+?)\s+inv\s+")
cd["inv_ref"] = cd["Memo"].str.extract(r"\sinv\s+(\S+)")
cd_m = cd.groupby(["sup", "inv_ref"])[["dt", "Entry number"]].first().to_dict("index")

print("Distinct AP suppliers containing Ostmark:")
print(ap[ap["sup"].str.contains("Ostmark", na=False)]["sup"].value_counts().to_string())

ost = ap[ap["sup"] == "Ostmark Actuators Inc"].sort_values("dt").copy()
ost["pay_dt"] = [cd_m.get((r.sup, r.inv_ref), {}).get("dt", pd.NaT) for r in ost.itertuples()]
ost["pay_eid"] = [cd_m.get((r.sup, r.inv_ref), {}).get("Entry number", "-") for r in ost.itertuples()]
ost["lag"] = (pd.to_datetime(ost["pay_dt"]) - ost["dt"]).dt.days

print(f"\nOstmark Actuators Inc total AP invoices: {len(ost)}, total=${ost['Credit'].sum():,.2f}")
print("\nLag distribution:")
print(ost["lag"].value_counts(dropna=False).sort_index().to_string())

print("\nALL Ostmark Actuators Inc invoices with lag < 25 OR Approver notna:")
sub = ost[(ost["lag"] < 25) | (ost["Approver"].notna())]
print(sub[["Entry number", "d", "inv_ref", "Credit", "Preparer", "Approver", "lag", "pay_eid"]].to_string(index=False))

print("\nOstmark Actuators Inc invoices with lag <= 10:")
fast = ost[ost["lag"] <= 10]
print(f"Count={len(fast)}, Total=${fast['Credit'].sum():,.2f}")
print(fast[["Entry number", "d", "inv_ref", "Credit", "Preparer", "Approver", "lag", "pay_eid"]].to_string(index=False))

print("\nCheck ALL Ostmark Actuators Inc invoices in 2025 vs 2026:")
print("2025 count:", len(ost[ost["d"] < "2026-01-01"]), "total:", f"${ost[ost['d'] < '2026-01-01']['Credit'].sum():,.2f}")
print("2026 count:", len(ost[ost["d"] >= "2026-01-01"]), "total:", f"${ost[ost['d'] >= '2026-01-01']['Credit'].sum():,.2f}")
print("\nCheck Ostmark Actuators Inc by month:")
ost["ym"] = ost["dt"].dt.strftime("%Y-%m")
print(ost.groupby("ym").agg(n=("Credit", "count"), tot=("Credit", "sum"), med_lag=("lag", "median"), min_lag=("lag", "min"), n_appr=("Approver", lambda s: s.notna().sum())).to_string())
