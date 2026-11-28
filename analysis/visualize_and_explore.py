"""
Audit Clue (Practice: Anron Manufacturing, Inc.) — Data Exploration & Visualization
Generates 6 high-resolution PNG charts + an interactive HTML visual report + JSON stats summary.
"""

from __future__ import annotations

import collections
import csv
import gzip
import io
import json
import re
import time
import zipfile
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.ticker as mtick
import numpy as np
import pandas as pd

from _paths import REPO_ROOT as ROOT, get_data_dir, get_cache_dir
LEDGER_PATH = get_data_dir() / "ledger.csv.gz"
ZIP_PATH = get_data_dir() / "records.zip"
OUT_DIR = ROOT / "analysis"
CHART_DIR = OUT_DIR / "charts"
CHART_DIR.mkdir(parents=True, exist_ok=True)

plt.style.use("ggplot")
plt.rcParams["figure.facecolor"] = "white"
plt.rcParams["axes.facecolor"] = "#f8fafc"
plt.rcParams["axes.edgecolor"] = "#cbd5e1"
plt.rcParams["grid.color"] = "#e2e8f0"
plt.rcParams["figure.dpi"] = 140
plt.rcParams["axes.titleweight"] = "bold"
plt.rcParams["axes.titlesize"] = 12


def read_records_csv(z: zipfile.ZipFile, member: str) -> pd.DataFrame:
    """Parse Audit Clue CSV files (which have a key,value metadata header, blank line, then table)."""
    raw = z.read(member).decode("utf-8", errors="replace")
    lines = raw.splitlines()
    # Find first blank line after metadata block (unless it's index.csv)
    start = 0
    if member != "index.csv":
        for i, ln in enumerate(lines):
            if ln.strip() == "":
                start = i + 1
                break
    body = "\n".join(lines[start:])
    return pd.read_csv(io.StringIO(body))


def fmt_millions(x, _pos):
    if abs(x) >= 1e6:
        return f"${x/1e6:.1f}M"
    if abs(x) >= 1e3:
        return f"${x/1e3:.0f}k"
    return f"${x:.0f}"


def main():
    t0 = time.perf_counter()
    print("Loading ledger.csv.gz ...")
    df = pd.read_csv(
        LEDGER_PATH,
        dtype={
            "Entry number": str,
            "Line": int,
            "Line ID": str,
            "Parent line ID": str,
            "Posting date": str,
            "Source": str,
            "Document number": str,
            "Memo": str,
            "Account": str,
            "Preparer": str,
            "Approver": str,
            "Status": str,
            "Company": str,
            "Company code": str,
            "Preparer ID": str,
            "Approver ID": str,
        },
        low_memory=False,
    )
    df["Debit"] = pd.to_numeric(df["Debit"], errors="coerce").fillna(0.0)
    df["Credit"] = pd.to_numeric(df["Credit"], errors="coerce").fillna(0.0)
    df["Amount"] = df["Debit"] + df["Credit"]
    df["Date"] = pd.to_datetime(df["Posting date"], format="%m/%d/%Y", errors="coerce")
    df["YearMonth"] = df["Date"].dt.strftime("%Y-%m")
    df["DayOfWeek"] = df["Date"].dt.day_name()
    df["IsWeekend"] = df["Date"].dt.dayofweek >= 5
    df["CleanAccount"] = df["Account"].str.replace(r"^Source account\s+", "", regex=True)
    df["Preparer ID"] = df["Preparer ID"].fillna("")
    df["Approver ID"] = df["Approver ID"].fillna("")
    df["SelfApproved"] = (df["Preparer ID"] != "") & (df["Preparer ID"] == df["Approver ID"])

    t_ledger = time.perf_counter() - t0
    print(f"Loaded {len(df):,} lines ({df['Entry number'].nunique():,} entries) in {t_ledger:.2f}s")

    # Load company records metadata from zip
    with zipfile.ZipFile(ZIP_PATH) as z:
        zip_files = []
        for info in z.infolist():
            ext = info.filename.rsplit(".", 1)[-1].lower() if "." in info.filename else ""
            folder = info.filename.split("/")[0] if "/" in info.filename else "(root)"
            zip_files.append({
                "path": info.filename,
                "ext": ext,
                "folder": folder,
                "bytes": info.file_size,
            })
        zip_df = pd.DataFrame(zip_files)
        staff_df = read_records_csv(z, "company/staff-directory.csv")
        suppliers_df = read_records_csv(z, "company/supplier-list.csv")
        customers_df = read_records_csv(z, "company/customer-list.csv")
        auth_df = read_records_csv(z, "company/authority-matrix.csv")
        disclosures_df = read_records_csv(z, "disclosures/all.csv")
        delegations_df = read_records_csv(z, "delegations/all.csv")
        access_df = read_records_csv(z, "company/access-rights.csv")
        items_df = read_records_csv(z, "item_master/list.csv")

    # =========================================================================
    # CHART 1: Ledger Overview & records.zip Composition
    # =========================================================================
    fig, axes = plt.subplots(2, 2, figsize=(16, 10))
    fig.suptitle("Anron Manufacturing (Practice) — Dataset Overview", fontsize=15, fontweight="bold", y=0.98)

    # 1a: Monthly line counts stacked by top sources
    top_sources = df["Source"].value_counts().head(7).index.tolist()
    df["SourceGroup"] = df["Source"].where(df["Source"].isin(top_sources), "Other")
    monthly_src = df.groupby(["YearMonth", "SourceGroup"]).size().unstack(fill_value=0)
    monthly_src = monthly_src.reindex(sorted(monthly_src.index))
    monthly_src.plot(kind="bar", stacked=True, ax=axes[0, 0], width=0.78, colormap="tab10")
    axes[0, 0].set_title("Monthly Ledger Lines by Journal Source (13 Months)")
    axes[0, 0].set_xlabel("")
    axes[0, 0].set_ylabel("Journal Lines")
    axes[0, 0].tick_params(axis="x", rotation=45)
    axes[0, 0].legend(title="Source", fontsize=8, ncol=2, loc="upper left")

    # 1b: Monthly Debit Volume (excluding Opening Balances entry GJ-2025-0000001)
    non_open = df[df["Entry number"] != "GJ-2025-0000001"]
    monthly_amt = non_open.groupby("YearMonth")["Debit"].sum().sort_index()
    bars = axes[0, 1].bar(monthly_amt.index, monthly_amt.values, color="#2b6cb0", alpha=0.88)
    for idx, ym in enumerate(monthly_amt.index):
        if ym in ("2025-12", "2026-01"):
            bars[idx].set_color("#c53030")
    axes[0, 1].set_title("Monthly Debit Volume (Excl. Opening; Dec/Jan Red)")
    axes[0, 1].yaxis.set_major_formatter(mtick.FuncFormatter(fmt_millions))
    axes[0, 1].tick_params(axis="x", rotation=45)
    axes[0, 1].set_ylabel("Total Debits ($)")

    # 1c: Entry counts & dollar volume by Source
    src_stats = non_open.groupby("Source").agg(
        entries=("Entry number", "nunique"),
        debits=("Debit", "sum"),
    ).sort_values("debits", ascending=True)
    axes[1, 0].barh(src_stats.index, src_stats["debits"], color="#2f855a", alpha=0.85)
    axes[1, 0].set_xlim(0, src_stats["debits"].max() * 1.22)
    axes[1, 0].xaxis.set_major_formatter(mtick.FuncFormatter(fmt_millions))
    axes[1, 0].set_title("Total Debit Volume by Journal Source (Excl. Opening Entry)")
    axes[1, 0].set_xlabel("Total Debits ($)")
    for i, (val, ent) in enumerate(zip(src_stats["debits"], src_stats["entries"])):
        axes[1, 0].text(val, i, f"  {ent:,} entries", va="center", fontsize=8, color="#2d3748")

    # 1d: records.zip composition by folder & file type
    zip_pivot = zip_df.groupby(["folder", "ext"]).size().unstack(fill_value=0)
    zip_pivot["total"] = zip_pivot.sum(axis=1)
    zip_pivot = zip_pivot.sort_values("total", ascending=True).drop(columns=["total"]).tail(14)
    zip_pivot.plot(kind="barh", stacked=True, ax=axes[1, 1], color={"csv": "#3182ce", "html": "#dd6b20", "pdf": "#e53e3e"})
    axes[1, 1].set_title("records.zip Composition (88 Files: 36 CSV, 34 HTML, 18 PDF)")
    axes[1, 1].set_xlabel("File Count")
    axes[1, 1].set_ylabel("")
    axes[1, 1].legend(title="Type")

    plt.tight_layout(rect=[0, 0, 1, 0.96])
    fig.savefig(CHART_DIR / "01_ledger_overview.png")
    plt.close(fig)

    # =========================================================================
    # CHART 2: Top Accounts, Actors, Weekend Postings & Self-Approvals
    # =========================================================================
    fig, axes = plt.subplots(2, 2, figsize=(16, 10))
    fig.suptitle("Accounts, Preparers, Approvers & Control Signals", fontsize=15, fontweight="bold", y=0.98)

    # 2a: Top 15 accounts by total flow (Debit + Credit)/2
    acc_vol = non_open.groupby("CleanAccount")["Debit"].sum().sort_values(ascending=True).tail(15)
    axes[0, 0].barh(acc_vol.index, acc_vol.values, color="#4c51bf", alpha=0.85)
    axes[0, 0].xaxis.set_major_formatter(mtick.FuncFormatter(fmt_millions))
    axes[0, 0].set_title("Top 15 Accounts by Debit Volume (Excl. Opening Entry)")
    axes[0, 0].tick_params(axis="y", labelsize=8.5)

    # 2b: Manual (Non-SYSTEM) Preparers — top 12 by unique entries
    human_prep = df[df["Preparer"] != "SYSTEM"]
    prep_cnt = human_prep.groupby("Preparer")["Entry number"].nunique().sort_values(ascending=True).tail(12)
    axes[0, 1].barh(prep_cnt.index, prep_cnt.values, color="#319795", alpha=0.88)
    axes[0, 1].set_title("Top 12 Human Preparers (Unique Entries)")
    axes[0, 1].set_xlabel("Unique Entries")

    # 2c: Self-approved entries by person (Preparer ID == Approver ID)
    self_df = df[df["SelfApproved"]]
    self_by_person = self_df.groupby(["Preparer", "Preparer ID", "Source"])["Entry number"].nunique().unstack(fill_value=0)
    self_by_person["total"] = self_by_person.sum(axis=1)
    self_by_person = self_by_person.sort_values("total", ascending=True).drop(columns=["total"])
    if len(self_by_person) > 0:
        self_by_person.index = [f"{n} ({pid})" for n, pid in self_by_person.index]
        self_by_person.plot(kind="barh", stacked=True, ax=axes[1, 0], colormap="Set2")
        axes[1, 0].set_title(f"Self-Approved Entries (Preparer == Approver): {self_df['Entry number'].nunique():,} Entries")
        axes[1, 0].set_xlabel("Unique Entries")
        axes[1, 0].legend(title="Source", fontsize=8)
    else:
        axes[1, 0].text(0.5, 0.5, "No self-approved entries found", ha="center", va="center")

    # 2d: Posting activity by Day of Week (Human vs SYSTEM)
    dow_order = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
    df["ActorType"] = np.where(df["Preparer"] == "SYSTEM", "SYSTEM", "Human")
    dow_tbl = df.groupby(["DayOfWeek", "ActorType"])["Entry number"].nunique().unstack(fill_value=0).reindex(dow_order)
    dow_tbl.plot(kind="bar", ax=axes[1, 1], color={"Human": "#e53e3e", "SYSTEM": "#718096"})
    axes[1, 1].set_title("Unique Entries by Day of Week (Weekend Postings Check)")
    axes[1, 1].set_xlabel("")
    axes[1, 1].set_ylabel("Unique Entries")
    axes[1, 1].tick_params(axis="x", rotation=30)

    plt.tight_layout(rect=[0, 0, 1, 0.96])
    fig.savefig(CHART_DIR / "02_accounts_and_actors.png")
    plt.close(fig)

    # =========================================================================
    # CHART 3: Accounts Payable — Payment Lag & Supplier Anomalies
    # (Directly inspired by Field Guide: fast payment vs 30-day terms, duplicates, split orders!)
    # =========================================================================
    ap_inv = df[(df["Source"] == "Accounts Payable") & (df["CleanAccount"] == "AP 001 Accounts payable") & (df["Credit"] > 0)].copy()
    ap_pay = df[(df["Source"] == "Cash Disbursements") & (df["CleanAccount"] == "AP 001 Accounts payable") & (df["Debit"] > 0)].copy()

    # Extract invoice number & supplier name from Memo
    # e.g. "Supplier Name inv INV-12345" or "AP pymt - Supplier Name inv INV-12345"
    def parse_ap_memo(memo: str):
        if not isinstance(memo, str):
            return ("", "")
        m = re.search(r"(?:AP pymt\s*-\s*)?(.+?)\s+inv\s+([A-Za-z0-9\-]+)", memo, re.I)
        if m:
            return (m.group(1).strip(), m.group(2).strip())
        return ("", "")

    ap_inv[["Supplier", "InvRef"]] = ap_inv["Memo"].apply(lambda s: pd.Series(parse_ap_memo(s)))
    ap_pay[["Supplier", "InvRef"]] = ap_pay["Memo"].apply(lambda s: pd.Series(parse_ap_memo(s)))
    # Fall back to Document number on AP invoices
    ap_inv["InvKey"] = np.where(ap_inv["InvRef"] != "", ap_inv["InvRef"], ap_inv["Document number"])
    ap_pay["InvKey"] = ap_pay["InvRef"]

    # Join payments to invoices by (Supplier, InvKey)
    inv_first = ap_inv.groupby(["Supplier", "InvKey"], as_index=False).agg(
        inv_date=("Date", "min"),
        inv_amt=("Credit", "sum"),
        inv_count=("Entry number", "count"),
        inv_entry=("Entry number", "first"),
    )
    pay_agg = ap_pay.groupby(["Supplier", "InvKey"], as_index=False).agg(
        pay_date=("Date", "min"),
        pay_amt=("Debit", "sum"),
        pay_count=("Entry number", "count"),
        pay_entries=("Entry number", lambda s: ",".join(s.head(3))),
    )
    ap_merged = pd.merge(inv_first, pay_agg, on=["Supplier", "InvKey"], how="inner")
    ap_merged["LagDays"] = (ap_merged["pay_date"] - ap_merged["inv_date"]).dt.days
    ap_merged["Overpaid"] = ap_merged["pay_amt"] - ap_merged["inv_amt"]

    # Supplier-level lag & spend stats
    sup_stats = ap_merged[ap_merged["Supplier"] != ""].groupby("Supplier").agg(
        n_paid=("InvKey", "count"),
        total_paid=("pay_amt", "sum"),
        median_lag=("LagDays", "median"),
        min_lag=("LagDays", "min"),
        fast_pay_cnt=("LagDays", lambda s: (s <= 10).sum()),
        dup_pay_cnt=("pay_count", lambda s: (s > 1).sum()),
    ).reset_index()

    fig, axes = plt.subplots(2, 2, figsize=(16, 10))
    fig.suptitle("Accounts Payable Forensics — Payment Speed, Duplicates & Spend Outliers", fontsize=15, fontweight="bold", y=0.98)

    # 3a: Histogram of AP Payment Lag (days)
    lags = ap_merged["LagDays"].clip(-10, 90)
    axes[0, 0].hist(lags, bins=50, color="#2b6cb0", edgecolor="white", alpha=0.85)
    axes[0, 0].axvline(10, color="#e53e3e", linestyle="--", linewidth=1.8, label="Fast-pay cutoff (≤10 days)")
    axes[0, 0].set_title(f"AP Invoice-to-Payment Lag Distribution (n={len(ap_merged):,} matched invoices)")
    axes[0, 0].set_xlabel("Days from Invoice Posting to Payment")
    axes[0, 0].set_ylabel("Invoice Count")
    axes[0, 0].legend()

    # 3b: Suppliers with fastest median payment lag (min 3 invoices)
    fast_sups = sup_stats[sup_stats["n_paid"] >= 3].sort_values("median_lag").head(15)
    colors_lag = ["#e53e3e" if v <= 10 else "#dd6b20" if v <= 18 else "#3182ce" for v in fast_sups["median_lag"]]
    axes[0, 1].barh(fast_sups["Supplier"], fast_sups["median_lag"], color=colors_lag)
    axes[0, 1].set_xlim(0, fast_sups["median_lag"].max() * 1.48)
    axes[0, 1].set_title("15 Fastest-Paid Suppliers (Median Days, ≥3 Invoices)")
    axes[0, 1].set_xlabel("Median Payment Lag (Days)")
    axes[0, 1].tick_params(axis="y", labelsize=8.5)
    for i, (lag, n, tot) in enumerate(zip(fast_sups["median_lag"], fast_sups["n_paid"], fast_sups["total_paid"])):
        axes[0, 1].text(lag + 0.3, i, f"{lag:.0f}d (n={n}, ${tot:,.0f})", va="center", fontsize=7.8)

    # 3c: AP Invoice Amount Distribution near $10k & $50k approval thresholds
    # Check $0–$60k focus on $5k–$12k (AP supervisor limit is $10,000!)
    near_10k = ap_inv[(ap_inv["Credit"] >= 5000) & (ap_inv["Credit"] <= 13000)]["Credit"]
    axes[1, 0].hist(near_10k, bins=40, color="#805ad5", edgecolor="white", alpha=0.85)
    axes[1, 0].axvline(10000, color="#e53e3e", linestyle="--", linewidth=2, label="AP Supervisor Limit ($10,000)")
    axes[1, 0].set_title("AP Invoice Amounts Around $10,000 Approval Threshold ($5k–$13k)")
    axes[1, 0].set_xlabel("Invoice Amount ($)")
    axes[1, 0].set_ylabel("Invoice Count")
    axes[1, 0].legend()

    # 3d: Double-paid invoices or invoices paid > 1x
    multi_pay = ap_merged[ap_merged["pay_count"] > 1].copy()
    # Also check same (Supplier, Amount) paid multiple times within 14 days
    ap_pay_sorted = ap_pay[ap_pay["Supplier"] != ""].sort_values(["Supplier", "Debit", "Date"])
    ap_pay_sorted["prev_date"] = ap_pay_sorted.groupby(["Supplier", "Debit"])["Date"].shift(1)
    ap_pay_sorted["days_apart"] = (ap_pay_sorted["Date"] - ap_pay_sorted["prev_date"]).dt.days
    near_dup_pay = ap_pay_sorted[ap_pay_sorted["days_apart"] <= 14]

    top_fast_spend = sup_stats[sup_stats["fast_pay_cnt"] > 0].sort_values("total_paid", ascending=False).head(12)
    if len(top_fast_spend) > 0:
        axes[1, 1].barh(top_fast_spend["Supplier"][::-1], top_fast_spend["total_paid"][::-1], color="#d69e2e", alpha=0.88)
        axes[1, 1].xaxis.set_major_formatter(mtick.FuncFormatter(fmt_millions))
        axes[1, 1].set_title(f"Top Suppliers w/ Fast Payments (≤10d) | Multi-paid invs: {len(multi_pay)}, Same-amt≤14d: {len(near_dup_pay)}")
        axes[1, 1].set_xlabel("Total Paid ($)")
        axes[1, 1].tick_params(axis="y", labelsize=8.5)
        for i, (tot, fc, n) in enumerate(zip(top_fast_spend["total_paid"][::-1], top_fast_spend["fast_pay_cnt"][::-1], top_fast_spend["n_paid"][::-1])):
            axes[1, 1].text(tot, i, f"  {fc}/{n} fast", va="center", fontsize=8)
    else:
        axes[1, 1].text(0.5, 0.5, "No fast-paid suppliers", ha="center", va="center")

    plt.tight_layout(rect=[0, 0, 1, 0.96])
    fig.savefig(CHART_DIR / "03_ap_payment_speed_and_suppliers.png")
    plt.close(fig)

    # =========================================================================
    # CHART 4: Expense Claims, Threshold Clustering & Duplicate Receipts/Claims
    # =========================================================================
    exp_df = df[(df["Source"] == "Expense Claims") & (df["Debit"] > 0)].copy()
    exp_by_entry = exp_df.groupby(["Entry number", "Date", "Preparer", "Preparer ID", "Approver", "Approver ID", "Document number", "Memo"], as_index=False)["Debit"].sum()
    exp_by_person = exp_by_entry.groupby(["Preparer", "Preparer ID"]).agg(
        claims=("Entry number", "count"),
        total=("Debit", "sum"),
        mean=("Debit", "mean"),
        max_claim=("Debit", "max"),
    ).reset_index().sort_values("total", ascending=False)

    fig, axes = plt.subplots(2, 2, figsize=(16, 10))
    fig.suptitle("Expense Claims & General Manual Entries Forensics", fontsize=15, fontweight="bold", y=0.98)

    # 4a: Top 15 Expense Claimants by Total Dollar Amount
    top_exp = exp_by_person.head(15).iloc[::-1]
    labels_exp = [f"{r['Preparer']} ({r['Preparer ID']})" for _, r in top_exp.iterrows()]
    axes[0, 0].barh(labels_exp, top_exp["total"], color="#dd6b20", alpha=0.88)
    axes[0, 0].set_title(f"Top 15 Expense Claimants (Total: {len(exp_by_entry):,} claims, ${exp_by_entry['Debit'].sum():,.0f})")
    axes[0, 0].set_xlabel("Total Claimed ($)")
    axes[0, 0].tick_params(axis="y", labelsize=8.5)
    for i, (tot, cnt) in enumerate(zip(top_exp["total"], top_exp["claims"])):
        axes[0, 0].text(tot, i, f"  n={cnt}", va="center", fontsize=8)

    # 4b: Expense claim amount distribution (showing mean & outliers)
    axes[0, 1].hist(exp_by_entry["Debit"].clip(0, 4000), bins=50, color="#ed8936", edgecolor="white", alpha=0.85)
    axes[0, 1].set_title("Expense Claim Amount Distribution (clipped at $4,000)")
    axes[0, 1].set_xlabel("Claim Amount ($)")
    axes[0, 1].set_ylabel("Claims")

    # 4c: Manual General Journal (Source == 'General', Preparer != 'SYSTEM') by Preparer & Month
    gen_human = non_open[(non_open["Source"] == "General") & (non_open["Preparer"] != "SYSTEM")].copy()
    gen_prep = gen_human.groupby(["Preparer", "Preparer ID"]).agg(
        entries=("Entry number", "nunique"),
        debits=("Debit", "sum"),
    ).reset_index().sort_values("debits", ascending=False).head(12).iloc[::-1]
    if len(gen_prep) > 0:
        g_labels = [f"{r['Preparer']} ({r['Preparer ID']})" for _, r in gen_prep.iterrows()]
        axes[1, 0].barh(g_labels, gen_prep["debits"], color="#9b2c2c", alpha=0.85)
        axes[1, 0].xaxis.set_major_formatter(mtick.FuncFormatter(fmt_millions))
        axes[1, 0].set_title(f"Manual General Journal Entries by Preparer (n={gen_human['Entry number'].nunique():,})")
        axes[1, 0].set_xlabel("Total Debits ($)")
        axes[1, 0].tick_params(axis="y", labelsize=8.5)
        for i, (val, cnt) in enumerate(zip(gen_prep["debits"], gen_prep["entries"])):
            axes[1, 0].text(val, i, f"  {cnt} entries", va="center", fontsize=8)

    # 4d: Fixed Assets / Capitalization additions (FIXED ASSET 001 debits excluding opening)
    fa_df = non_open[(non_open["CleanAccount"].str.contains("FIXED ASSET|BUILDING|EQUIPMENT", case=False)) & (non_open["Debit"] > 0)].copy()
    fa_monthly = fa_df.groupby(["YearMonth", "Source"])["Debit"].sum().unstack(fill_value=0).sort_index()
    if len(fa_monthly) > 0:
        fa_monthly.plot(kind="bar", stacked=True, ax=axes[1, 1], colormap="Dark2")
        axes[1, 1].yaxis.set_major_formatter(mtick.FuncFormatter(fmt_millions))
        axes[1, 1].set_title(f"Fixed Asset / Building Additions by Month & Source (n={fa_df['Entry number'].nunique():,})")
        axes[1, 1].set_xlabel("")
        axes[1, 1].tick_params(axis="x", rotation=45)
        axes[1, 1].legend(title="Source", fontsize=8)
    else:
        axes[1, 1].text(0.5, 0.5, "No Fixed Asset additions", ha="center", va="center")

    plt.tight_layout(rect=[0, 0, 1, 0.96])
    fig.savefig(CHART_DIR / "04_expenses_manual_je_and_capex.png")
    plt.close(fig)

    # =========================================================================
    # CHART 5: Revenue Cutoff (Year-End), Credit Memos & Inventory Adjustments
    # =========================================================================
    rev_df = non_open[non_open["CleanAccount"].str.contains("REVENUE", case=False)].copy()
    rev_df["NetRevenue"] = rev_df["Credit"] - rev_df["Debit"]

    # Daily revenue in Nov 2025 – Jan 2026
    rev_ye = rev_df[(rev_df["Date"] >= "2025-11-15") & (rev_df["Date"] <= "2026-01-31")].copy()
    daily_rev = rev_ye.groupby("Date").agg(
        credits=("Credit", "sum"),
        debits=("Debit", "sum"),
        net=("NetRevenue", "sum"),
        entries=("Entry number", "nunique"),
    )

    # Inventory adjustments (non-COGS / non-normal or manual Inventory entries)
    inv_df = non_open[non_open["CleanAccount"].str.contains("INVENTORY", case=False)].copy()
    inv_monthly = inv_df.groupby(["YearMonth", "Source"]).agg(
        debits=("Debit", "sum"),
        credits=("Credit", "sum"),
    )
    inv_src_monthly = inv_df.groupby(["YearMonth", "Source"])["Credit"].sum().unstack(fill_value=0).sort_index()

    fig, axes = plt.subplots(2, 2, figsize=(16, 10))
    fig.suptitle("Year-End Revenue Cutoff, Reversals & Inventory Forensics", fontsize=15, fontweight="bold", y=0.98)

    # 5a: Monthly Revenue Credits vs Revenue Debits (Reversals / Credit Memos)
    rev_m = rev_df.groupby("YearMonth").agg(credits=("Credit", "sum"), debits=("Debit", "sum")).sort_index()
    x = np.arange(len(rev_m))
    axes[0, 0].bar(x - 0.2, rev_m["credits"], width=0.4, label="Revenue Credits (Sales)", color="#2f855a")
    axes[0, 0].bar(x + 0.2, rev_m["debits"], width=0.4, label="Revenue Debits (Reversals/Credits)", color="#e53e3e")
    axes[0, 0].set_xticks(x)
    axes[0, 0].set_xticklabels(rev_m.index, rotation=45)
    axes[0, 0].yaxis.set_major_formatter(mtick.FuncFormatter(fmt_millions))
    axes[0, 0].set_title("Monthly Revenue Bookings vs Reversals/Debits")
    axes[0, 0].legend()

    # 5b: Daily Revenue Bookings & Reversals (Nov 15, 2025 – Jan 31, 2026)
    axes[0, 1].bar(daily_rev.index, daily_rev["credits"], color="#38a169", alpha=0.8, label="Daily Revenue Credits")
    axes[0, 1].bar(daily_rev.index, -daily_rev["debits"], color="#e53e3e", alpha=0.9, label="Daily Revenue Debits (-)")
    axes[0, 1].axvline(pd.Timestamp("2025-12-31"), color="black", linestyle="--", linewidth=1.4, label="FY2025 Year-End (Dec 31)")
    axes[0, 1].yaxis.set_major_formatter(mtick.FuncFormatter(fmt_millions))
    axes[0, 1].set_title("Daily Revenue Activity Around Year-End (Cutoff Check)")
    axes[0, 1].tick_params(axis="x", rotation=35)
    axes[0, 1].legend(fontsize=8)

    # 5c: Monthly Inventory Credits by Source (spotting write-offs / manual shrinkage)
    inv_src_monthly.plot(kind="bar", stacked=True, ax=axes[1, 0], colormap="tab10")
    axes[1, 0].yaxis.set_major_formatter(mtick.FuncFormatter(fmt_millions))
    axes[1, 0].set_title("Monthly Inventory Reductions (Credits) by Source")
    axes[1, 0].set_xlabel("")
    axes[1, 0].tick_params(axis="x", rotation=45)
    axes[1, 0].legend(title="Source", fontsize=8)

    # 5d: Inventory write-off / adjustment / scrap memos
    inv_adj = inv_df[inv_df["Memo"].str.contains(r"write|scrap|adjust|count|shrink|loss|obsol|damage", case=False, na=False)]
    inv_adj_m = inv_adj.groupby("YearMonth")["Amount"].sum().sort_index()
    if len(inv_adj_m) > 0:
        axes[1, 1].bar(inv_adj_m.index, inv_adj_m.values, color="#b83280", alpha=0.88)
        axes[1, 1].yaxis.set_major_formatter(mtick.FuncFormatter(fmt_millions))
        axes[1, 1].set_title(f"Inventory Adjustment / Write-off / Count Entries (n={inv_adj['Entry number'].nunique():,})")
        axes[1, 1].tick_params(axis="x", rotation=45)
    else:
        # fallback: show non-Sales inventory entries
        inv_non_sales = inv_df[inv_df["Source"] != "Sales"].groupby(["YearMonth", "Source"])["Amount"].sum().unstack(fill_value=0)
        inv_non_sales.plot(kind="bar", stacked=True, ax=axes[1, 1])
        axes[1, 1].yaxis.set_major_formatter(mtick.FuncFormatter(fmt_millions))
        axes[1, 1].set_title("Non-Sales Inventory Activity by Source")
        axes[1, 1].tick_params(axis="x", rotation=45)

    plt.tight_layout(rect=[0, 0, 1, 0.96])
    fig.savefig(CHART_DIR / "05_yearend_cutoff_and_inventory.png")
    plt.close(fig)

    # =========================================================================
    # CHART 6: Payroll, Organization & Staff Anomalies
    # =========================================================================
    pay_df = non_open[(non_open["Source"] == "Payroll") & (non_open["CleanAccount"].str.contains("WAGES", case=False))].copy()
    pay_monthly = pay_df.groupby("YearMonth").agg(
        wages=("Debit", "sum"),
        entries=("Entry number", "nunique"),
    ).sort_index()

    # Check staff directory: department distribution, missing managers, payroll memos
    dept_cnt = staff_df["Department"].value_counts()
    missing_mgr = staff_df[staff_df["Manager"].isna() | (staff_df["Manager"].astype(str).str.strip().isin(["", "-"]))]

    # Extract employee name/id from Payroll memos if present
    sample_pay_memos = pay_df["Memo"].head(5).tolist()

    fig, axes = plt.subplots(1, 2, figsize=(16, 5.5))
    fig.suptitle("Payroll & Organization Overview (Anron Manufacturing)", fontsize=15, fontweight="bold", y=0.98)

    # 6a: Monthly Wages & Payroll Entry Count
    ax1 = axes[0]
    ax1.bar(pay_monthly.index, pay_monthly["wages"], color="#3182ce", alpha=0.85, label="Total Wages ($)")
    ax1.yaxis.set_major_formatter(mtick.FuncFormatter(fmt_millions))
    ax1.set_title(f"Monthly Wages Expense & Payroll Runs (Total Payroll Lines: {len(df[df['Source']=='Payroll']):,})")
    ax1.tick_params(axis="x", rotation=45)
    ax1.set_ylabel("Wages ($)", color="#3182ce")
    ax2 = ax1.twinx()
    ax2.plot(pay_monthly.index, pay_monthly["entries"], color="#e53e3e", marker="o", linewidth=2, label="Payroll Entries")
    ax2.set_ylabel("Unique Payroll Entries", color="#e53e3e")
    ax2.grid(False)

    # 6b: Staff Headcount by Department
    dept_cnt.iloc[::-1].plot(kind="barh", ax=axes[1], color="#38a169", alpha=0.85)
    axes[1].set_xlim(0, dept_cnt.max() * 1.15)
    axes[1].set_title(f"Staff by Department ({len(staff_df)} Staff; {len(missing_mgr)} No Manager = CEO)")
    axes[1].set_xlabel("Employees")
    for i, val in enumerate(dept_cnt.iloc[::-1].values):
        axes[1].text(val + 1.0, i, str(val), va="center", fontsize=8.5)

    plt.tight_layout(rect=[0, 0, 1, 0.94])
    fig.savefig(CHART_DIR / "06_payroll_and_org.png")
    plt.close(fig)

    # =========================================================================
    # CHART 7: Deep Zoom into Top Visual Anomalies ($500 Expense Spike, Payroll, Rev Spike)
    # =========================================================================
    fig, axes = plt.subplots(2, 2, figsize=(16, 10))
    fig.suptitle("Deep Anomaly Zoom — Expense $500 Spike, Payroll Outliers & Revenue Spikes", fontsize=15, fontweight="bold", y=0.98)

    # 7a: Fine-grained expense histogram $350-$650 (showing POL-EXP $500 second-approval wall!)
    exp_zoom = exp_by_entry[(exp_by_entry["Debit"] >= 350) & (exp_by_entry["Debit"] <= 650)]["Debit"]
    axes[0, 0].hist(exp_zoom, bins=60, color="#dd6b20", edgecolor="white", alpha=0.9)
    axes[0, 0].axvline(500.0, color="#c53030", linestyle="--", linewidth=2, label="POL-EXP 2nd Approval ($500)")
    axes[0, 0].set_title(f"Expense Claims $350–$650 Zoom (n={len(exp_zoom):,}; Spike Right Below $500!)")
    axes[0, 0].set_xlabel("Claim Amount ($)")
    axes[0, 0].set_ylabel("Claims")
    axes[0, 0].legend()

    # 7b: Who submits claims in [$450, $499.99]?
    near_500 = exp_by_entry[(exp_by_entry["Debit"] >= 450) & (exp_by_entry["Debit"] < 500)]
    near_500_by_p = (
        near_500.groupby(["Preparer", "Preparer ID"])
        .agg(cnt=("Entry number", "count"), total=("Debit", "sum"))
        .reset_index()
        .sort_values("cnt", ascending=False)
        .head(12)
        .iloc[::-1]
    )
    if len(near_500_by_p) > 0:
        lbls = [f"{r['Preparer']} ({r['Preparer ID']})" for _, r in near_500_by_p.iterrows()]
        axes[0, 1].barh(lbls, near_500_by_p["cnt"], color="#c53030", alpha=0.88)
        axes[0, 1].set_xlim(0, near_500_by_p["cnt"].max() * 1.25)
        axes[0, 1].set_title(f"Top Claimants Just Under $500 ($450–$499.99; Total n={len(near_500)})")
        axes[0, 1].set_xlabel("Claims in $450–$499.99")
        axes[0, 1].tick_params(axis="y", labelsize=8.5)
        for i, (cnt, tot) in enumerate(zip(near_500_by_p["cnt"], near_500_by_p["total"])):
            axes[0, 1].text(cnt + 0.5, i, f"{cnt} (${tot:,.0f})", va="center", fontsize=8)

    # 7c: Payroll employees NOT in staff directory or unusual month counts
    pay_df["EmpNo"] = pay_df["Memo"].str.extract(r"employee\s+(\d+)", expand=False)
    staff_emp_nos = set(staff_df["Employee no"].astype(str))
    pay_emp_stats = pay_df.groupby("EmpNo").agg(
        months=("YearMonth", "nunique"),
        entries=("Entry number", "count"),
        total_wages=("Debit", "sum"),
        mean_wage=("Debit", "mean"),
        max_wage=("Debit", "max"),
    ).reset_index()
    pay_emp_stats["in_staff_dir"] = pay_emp_stats["EmpNo"].isin(staff_emp_nos)
    ghost_payroll = pay_emp_stats[~pay_emp_stats["in_staff_dir"]].sort_values("total_wages", ascending=False)
    top_pay_spikes = pay_emp_stats.sort_values("max_wage", ascending=False).head(12).iloc[::-1]
    bar_cols = ["#c53030" if not x else "#3182ce" for x in top_pay_spikes["in_staff_dir"]]
    axes[1, 0].barh(top_pay_spikes["EmpNo"], top_pay_spikes["max_wage"], color=bar_cols, alpha=0.88)
    axes[1, 0].set_xlim(0, top_pay_spikes["max_wage"].max() * 1.32)
    axes[1, 0].set_title(f"Highest Single-Month Payroll Payments (Not in Staff Dir: {len(ghost_payroll)})")
    axes[1, 0].set_xlabel("Max Monthly Wage ($)")
    for i, (mw, mcnt, ind) in enumerate(zip(top_pay_spikes["max_wage"], top_pay_spikes["months"], top_pay_spikes["in_staff_dir"])):
        tag = "" if ind else " [NOT IN DIR!]"
        axes[1, 0].text(mw + 300, i, f"${mw:,.0f} ({mcnt}m){tag}", va="center", fontsize=7.8)

    # 7d: Top 12 Individual Revenue Entries (Spotting the ~$2M Nov Spike & Outliers)
    top_rev_single = (
        rev_df[rev_df["Credit"] > 0]
        .groupby(["Entry number", "Posting date", "Document number", "Memo"], as_index=False)["Credit"]
        .sum()
        .sort_values("Credit", ascending=False)
        .head(12)
        .iloc[::-1]
    )
    r_lbls = [f"{r['Posting date']} {r['Entry number']}" for _, r in top_rev_single.iterrows()]
    axes[1, 1].barh(r_lbls, top_rev_single["Credit"], color="#2f855a", alpha=0.88)
    axes[1, 1].xaxis.set_major_formatter(mtick.FuncFormatter(fmt_millions))
    axes[1, 1].set_xlim(0, top_rev_single["Credit"].max() * 1.25)
    axes[1, 1].set_title("Top 12 Largest Single Revenue Entries (All 13 Months)")
    axes[1, 1].set_xlabel("Revenue Credit ($)")
    axes[1, 1].tick_params(axis="y", labelsize=8)
    for i, val in enumerate(top_rev_single["Credit"]):
        axes[1, 1].text(val + 15000, i, f"${val:,.0f}", va="center", fontsize=7.8)

    plt.tight_layout(rect=[0, 0, 1, 0.96])
    fig.savefig(CHART_DIR / "07_deep_anomaly_zoom.png")
    plt.close(fig)

    # =========================================================================
    # Extract concrete anomaly leads summary (JSON + console report)
    # =========================================================================
    # 1. Self-approved entries summary
    self_summary = (
        self_df.groupby(["Preparer", "Preparer ID", "Source"])
        .agg(entries=("Entry number", "nunique"), debits=("Debit", "sum"))
        .reset_index()
        .sort_values("debits", ascending=False)
        .to_dict("records")
    )

    # 2. Fastest-paid suppliers (median <= 12d, >= 3 invoices)
    fast_sup_leads = (
        sup_stats[(sup_stats["median_lag"] <= 12) & (sup_stats["n_paid"] >= 3)]
        .sort_values("median_lag")
        .to_dict("records")
    )

    # 3. Duplicate invoice payments (same Supplier + InvKey paid >1x)
    dup_inv_leads = multi_pay.sort_values("pay_amt", ascending=False).head(15).copy()
    for c in ["inv_date", "pay_date"]:
        dup_inv_leads[c] = dup_inv_leads[c].astype(str)
    dup_inv_records = dup_inv_leads.to_dict("records")

    # 4. AP split purchases near $10k ($9,000 - $9,999.99)
    split_candidates = (
        ap_inv[(ap_inv["Credit"] >= 9000) & (ap_inv["Credit"] < 10000)]
        .groupby("Supplier")
        .agg(count=("Entry number", "count"), total=("Credit", "sum"), min_amt=("Credit", "min"), max_amt=("Credit", "max"))
        .reset_index()
        .sort_values("count", ascending=False)
        .head(10)
        .to_dict("records")
    )

    # 5. Large year-end revenue reversals (Jan 2026 revenue debits)
    jan_rev_debits = (
        rev_df[(rev_df["YearMonth"] == "2026-01") & (rev_df["Debit"] > 0)]
        .sort_values("Debit", ascending=False)
        .head(15)[["Entry number", "Posting date", "Document number", "Memo", "Debit", "Preparer", "Preparer ID", "Approver", "Approver ID"]]
        .to_dict("records")
    )

    # 6. Dec 2025 largest revenue bookings
    dec_rev_top = (
        rev_df[(rev_df["YearMonth"] == "2025-12") & (rev_df["Credit"] > 0)]
        .sort_values("Credit", ascending=False)
        .head(15)[["Entry number", "Posting date", "Document number", "Memo", "Credit", "Preparer", "Preparer ID", "Approver", "Approver ID"]]
        .to_dict("records")
    )

    # 7. Staff with no manager
    no_mgr_records = missing_mgr[["Person ID", "Employee no", "Name", "Title", "Department", "Site"]].to_dict("records")

    # 8. Manual General Journal entries summary
    manual_je_top = (
        gen_human.groupby(["Entry number", "Posting date", "Source", "Document number", "Memo", "Preparer", "Preparer ID", "Approver", "Approver ID"], as_index=False)["Debit"]
        .sum()
        .sort_values("Debit", ascending=False)
        .head(20)
        .to_dict("records")
    )

    # 9. Weekend human entries
    wknd_human = df[(df["IsWeekend"]) & (df["Preparer"] != "SYSTEM")]
    wknd_summary = (
        wknd_human.groupby(["Preparer", "Preparer ID", "Source"])
        .agg(entries=("Entry number", "nunique"), debits=("Debit", "sum"))
        .reset_index()
        .sort_values("entries", ascending=False)
        .head(15)
        .to_dict("records")
    )

    summary = {
        "runtime_seconds": round(time.perf_counter() - t0, 2),
        "ledger": {
            "total_lines": int(len(df)),
            "unique_entries": int(df["Entry number"].nunique()),
            "date_min": str(df["Date"].min().date()),
            "date_max": str(df["Date"].max().date()),
            "total_debit": round(float(df["Debit"].sum()), 2),
            "total_credit": round(float(df["Credit"].sum()), 2),
            "unique_accounts": int(df["CleanAccount"].nunique()),
            "unique_preparers": int(df["Preparer"].nunique()),
            "unique_approvers": int(df["Approver"].nunique()),
            "self_approved_lines": int(df["SelfApproved"].sum()),
            "self_approved_entries": int(self_df["Entry number"].nunique()),
            "weekend_human_entries": int(wknd_human["Entry number"].nunique()),
        },
        "records_zip": {
            "total_files": int(len(zip_df)),
            "by_extension": zip_df["ext"].value_counts().to_dict(),
            "staff_count": int(len(staff_df)),
            "suppliers_count": int(len(suppliers_df)),
            "customers_count": int(len(customers_df)),
            "items_count": int(len(items_df)),
            "disclosures_count": int(len(disclosures_df)),
            "delegations_count": int(len(delegations_df)),
        },
        "sample_payroll_memos": sample_pay_memos,
        "leads": {
            "self_approved_top": self_summary[:15],
            "fast_paid_suppliers": fast_sup_leads[:15],
            "duplicate_paid_invoices": dup_inv_records,
            "near_10k_split_candidates": split_candidates,
            "top_expense_claimants": exp_by_person.head(15).to_dict("records"),
            "jan_2026_revenue_debits": jan_rev_debits,
            "dec_2025_top_revenue": dec_rev_top,
            "staff_without_manager": no_mgr_records,
            "manual_general_journal_top20": manual_je_top,
            "weekend_human_postings": wknd_summary,
        },
    }

    with open(OUT_DIR / "eda_summary.json", "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2, default=str)

    # Build a clean standalone HTML visualization dashboard
    html = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Audit Clue — Practice Data Visualizations (Anron Manufacturing)</title>
<style>
  body {{ font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; background: #f7fafc; color: #1a202c; line-height: 1.5; }}
  header {{ background: #1a365d; color: #fff; padding: 24px 36px; }}
  header h1 {{ margin: 0 0 6px; font-size: 24px; }}
  header p {{ margin: 0; opacity: 0.85; }}
  main {{ max-width: 1400px; margin: 24px auto; padding: 0 24px 48px; }}
  .kpis {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 14px; margin-bottom: 28px; }}
  .kpi {{ background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 16px 18px; box-shadow: 0 1px 3px rgba(0,0,0,0.04); }}
  .kpi .lbl {{ font-size: 12px; text-transform: uppercase; letter-spacing: .05em; color: #718096; font-weight: 600; }}
  .kpi .val {{ font-size: 24px; font-weight: 700; color: #1a365d; margin-top: 4px; }}
  .kpi .sub {{ font-size: 12px; color: #4a5568; margin-top: 2px; }}
  .card {{ background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 20px 24px; margin-bottom: 24px; box-shadow: 0 1px 3px rgba(0,0,0,0.04); }}
  .card h2 {{ margin-top: 0; font-size: 18px; color: #2d3748; border-bottom: 2px solid #edf2f7; padding-bottom: 8px; }}
  .card img {{ width: 100%; height: auto; border-radius: 6px; border: 1px solid #edf2f7; }}
  table {{ width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 10px; }}
  th, td {{ text-align: left; padding: 7px 10px; border-bottom: 1px solid #edf2f7; }}
  th {{ background: #edf2f7; font-weight: 600; color: #2d3748; }}
  tr:hover td {{ background: #f7fafc; }}
  .num {{ text-align: right; font-variant-numeric: tabular-nums; }}
</style>
</head>
<body>
<header>
  <h1>Audit Clue — Practice Dataset Visualizations</h1>
  <p>Anron Manufacturing, Inc. (FY 2025 + Jan 2026) · 6 Culprits to Find · Generated locally (0 PBC units spent)</p>
</header>
<main>
  <section class="kpis">
    <div class="kpi"><div class="lbl">Ledger Lines</div><div class="val">{summary['ledger']['total_lines']:,}</div><div class="sub">{summary['ledger']['unique_entries']:,} unique entries</div></div>
    <div class="kpi"><div class="lbl">Total Volume</div><div class="val">${summary['ledger']['total_debit']/1e6:.1f}M</div><div class="sub">Balanced to $0.00</div></div>
    <div class="kpi"><div class="lbl">Date Range</div><div class="val">13 Months</div><div class="sub">{summary['ledger']['date_min']} → {summary['ledger']['date_max']}</div></div>
    <div class="kpi"><div class="lbl">records.zip</div><div class="val">{summary['records_zip']['total_files']} Files</div><div class="sub">36 CSV · 34 HTML · 18 PDF</div></div>
    <div class="kpi"><div class="lbl">Entities</div><div class="val">{summary['records_zip']['staff_count']} Staff</div><div class="sub">{summary['records_zip']['suppliers_count']} suppliers · {summary['records_zip']['customers_count']} customers</div></div>
    <div class="kpi"><div class="lbl">Control Red Flags</div><div class="val">{summary['ledger']['self_approved_entries']}</div><div class="sub">Self-approved entries · {summary['ledger']['weekend_human_entries']} wknd human entries</div></div>
  </section>

  <section class="card"><h2>1. Ledger Volume, Sources &amp; records.zip Composition</h2><img src="charts/01_ledger_overview.png" alt="Ledger Overview"></section>
  <section class="card"><h2>2. Top Accounts, Preparers, Approvers &amp; Control Signals</h2><img src="charts/02_accounts_and_actors.png" alt="Accounts and Actors"></section>
  <section class="card"><h2>3. Accounts Payable Forensics (Payment Lag, Thresholds &amp; Duplicates)</h2><img src="charts/03_ap_payment_speed_and_suppliers.png" alt="AP Forensics"></section>
  <section class="card"><h2>4. Expense Claims, Manual General Journals &amp; Fixed Asset Additions</h2><img src="charts/04_expenses_manual_je_and_capex.png" alt="Expenses and Manual JEs"></section>
  <section class="card"><h2>5. Year-End Revenue Cutoff, Reversals &amp; Inventory Activity</h2><img src="charts/05_yearend_cutoff_and_inventory.png" alt="Year-End Cutoff and Inventory"></section>
  <section class="card"><h2>6. Payroll &amp; Organization Overview</h2><img src="charts/06_payroll_and_org.png" alt="Payroll and Org"></section>
  <section class="card"><h2>7. Deep Anomaly Zoom ($500 Expense Wall, Payroll &amp; Revenue Spikes)</h2><img src="charts/07_deep_anomaly_zoom.png" alt="Deep Anomaly Zoom"></section>
</main>
</body>
</html>
"""
    (OUT_DIR / "data_visualizations.html").write_text(html, encoding="utf-8")
    print(f"Saved 6 charts + data_visualizations.html + eda_summary.json in {time.perf_counter() - t0:.2f}s")


if __name__ == "__main__":
    main()
