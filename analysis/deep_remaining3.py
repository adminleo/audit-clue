"""
Laser-focused ZERO-UNIT forensic deep dive into the remaining 3 Practice culprits:
1. Revenue cutoff (ALL 85 early-billed invoices + Sales Rep bonuses + Credit notes)
2. Procurement / AP (exact Source names: fast pay, new suppliers, ALL 49 dup-suffix groups, $5k/$10k/$50k splits, price drift, non-supplier wires)
3. Expense claims (peer-normalized outliers, fractional vs integer, multi-line, account mix, weekend/bursts)
4. Payroll anomalies, relocation wires, rent schedules, loan covenants, tax filings
"""
from __future__ import annotations

import io
import re
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd

from _paths import REPO_ROOT as ROOT, get_data_dir, get_cache_dir
LEDGER_PATH = get_data_dir() / "ledger.csv.gz"
ZIP_PATH = get_data_dir() / "records.zip"
OUT_PATH = ROOT / "analysis" / "deep_remaining3_output.txt"


def read_record_csv(zf: zipfile.ZipFile, name: str) -> pd.DataFrame:
    raw = zf.read(name).decode("utf-8", errors="replace").replace("\r\n", "\n")
    lines = raw.split("\n")
    blank = next((i for i, l in enumerate(lines) if l.strip() == ""), -1)
    body = "\n".join(lines[blank + 1 :]) if blank >= 0 else raw
    return pd.read_csv(io.StringIO(body))


def main() -> None:
    out: list[str] = []

    def p(msg: str = "") -> None:
        out.append(str(msg))

    zf = zipfile.ZipFile(ZIP_PATH)
    df = pd.read_csv(LEDGER_PATH, low_memory=False)
    df["Account"] = df["Account"].astype(str).str.replace(r"^Source account\s+", "", regex=True)
    df["dt"] = pd.to_datetime(df["Posting date"], format="%m/%d/%Y")
    df["ym"] = df["dt"].dt.strftime("%Y-%m")
    df["Debit"] = pd.to_numeric(df["Debit"], errors="coerce").fillna(0.0)
    df["Credit"] = pd.to_numeric(df["Credit"], errors="coerce").fillna(0.0)

    staff = read_record_csv(zf, "company/staff-directory.csv")
    suppliers = read_record_csv(zf, "company/supplier-list.csv")
    customers = read_record_csv(zf, "company/customer-list.csv")
    disclosures = read_record_csv(zf, "disclosures/all.csv")
    disclosed_sups = set(disclosures["Supplier"].dropna().astype(str)) - {"-"}

    staff_by_pid = staff.set_index("Person ID").to_dict("index")
    staff_by_emp = staff.set_index(staff["Employee no"].astype(str)).to_dict("index")

    p("Ledger Sources:\n" + df["Source"].value_counts().to_string())

    # =========================================================================
    # 1. REVENUE CUTOFF — ALL 85 EARLY-BILLED INVOICES & SALES REP BONUSES
    # =========================================================================
    p("\n================ 1. ALL EARLY-BILLED SALES (ship_dt > bill_dt + 2d) ================")
    sales = df[(df["Source"] == "Sales") & (df["Account"].str.startswith("SERVICE REVENUE")) & (df["Credit"] > 0)].copy()
    sales["inv"] = sales["Document number"].astype(str).str.strip()
    sales["sr"] = sales["Memo"].str.extract(r"SR\s+(\d+)")
    sales["cust"] = sales["Memo"].str.extract(r"^(.+?)\s+inv\s+")
    sales_agg = (
        sales.groupby("Entry number")
        .agg(
            sale_dt=("dt", "first"),
            sale_ym=("ym", "first"),
            inv=("inv", "first"),
            amt=("Credit", "sum"),
            cust=("cust", "first"),
            sr=("sr", "first"),
            prep=("Preparer", "first"),
            prep_id=("Preparer ID", "first"),
            memo=("Memo", "first"),
        )
        .reset_index()
    )
    cogs = df[(df["Source"] == "Inventory") & (df["Account"].str.startswith("COGS")) & (df["Debit"] > 0)].copy()
    cogs["inv"] = cogs["Memo"].str.extract(r"for\s+(INV-\d+)")
    cogs_agg = cogs.groupby("inv").agg(cogs_tx=("Entry number", "first"), cogs_dt=("dt", "first"), cogs_ym=("ym", "first")).reset_index()

    sc = sales_agg.merge(cogs_agg, on="inv", how="left")
    sc["gap"] = (sc["cogs_dt"] - sc["sale_dt"]).dt.days
    early = sc[sc["gap"] > 2].sort_values(["cust", "sale_dt"])
    p(f"Total early-billed (>2d): {len(early)} entries across {early['cust'].nunique()} customers, ${early['amt'].sum():,.2f}")
    p("\nEarly-billed by Customer:")
    for cust, g in early.groupby("cust"):
        srs = sorted(set(g["sr"].dropna()))
        preps = Counter_str(g["prep"])
        p(f"  CUST: {cust:40s} | n={len(g):2d} | tot=${g['amt'].sum():10,.2f} | {g['sale_dt'].min().date()}..{g['sale_dt'].max().date()} | max_gap={int(g['gap'].max()):2d}d | SR={srs} | Prep={preps}")

    p("\nEarly-billed in Nov-Dec 2025 (ALL of them):")
    for _, r in early[early["sale_dt"] >= "2025-11-01"].sort_values("sale_dt").iterrows():
        sr_nm = staff_by_emp.get(str(r["sr"]), {}).get("Name", "?")
        p(f"  EARLY-ND: {r['Entry number']} bill={r['sale_dt'].date()} ship={r['cogs_dt'].date()} (+{int(r['gap']):2d}d) {r['inv']} ${r['amt']:10,.2f} | {r['cust']:35s} | SR={r['sr']}({sr_nm}) | Prep={r['prep']}")

    p("\nEarly-billed by Sales Rep (ALL months + Q4 specifically):")
    early["is_q4"] = early["sale_dt"] >= "2025-10-01"
    for sr, g in early.groupby("sr"):
        nm = staff_by_emp.get(str(sr), {}).get("Name", "?")
        q4g = g[g["is_q4"]]
        p(f"  SR {sr} ({nm:22s}): all={len(g):2d} (${g['amt'].sum():10,.2f}) | Q4={len(q4g):2d} (${q4g['amt'].sum():10,.2f}) | Dec={len(g[g['sale_ym']=='2025-12']):2d}")

    # Check ALL Sales invoices posted in Dec 2025 where COGS is >0 days later (even 1-2 days!) or missing
    dec_sales = sc[sc["sale_ym"] == "2025-12"].copy()
    p(f"\nDec 2025 sales total={len(dec_sales)}, with gap>0: {(dec_sales['gap']>0).sum()}, with cogs missing (services?): {dec_sales['cogs_dt'].isna().sum()}")
    for _, r in dec_sales[dec_sales["gap"] > 0].sort_values("sale_dt").iterrows():
        sr_nm = staff_by_emp.get(str(r["sr"]), {}).get("Name", "?")
        p(f"  DEC-GAP: {r['Entry number']} bill={r['sale_dt'].date()} ship={r['cogs_dt'].date()} (+{int(r['gap']):2d}d) {r['inv']} ${r['amt']:10,.2f} | {r['cust']} | SR={r['sr']}({sr_nm}) | Prep={r['prep']}")

    # Check Sales Reps' 2026-01 payroll (bonuses!) vs 2025 monthly median
    p("\n--- 2026-01 Payroll spikes (bonuses!) vs 2025 median ---")
    pay = df[(df["Source"] == "Payroll") & (df["Account"].str.startswith("WAGES")) & (df["Debit"] > 0)].copy()
    pay["emp"] = pay["Memo"].str.extract(r"employee\s+(\d+)")
    pay_m = pay.groupby(["emp", "ym"])["Debit"].sum().unstack(fill_value=0.0)
    cols_25 = [c for c in pay_m.columns if c.startswith("2025-")]
    pay_m["med25"] = pay_m[cols_25].replace(0, np.nan).median(axis=1)
    pay_m["jan26"] = pay_m.get("2026-01", 0.0)
    pay_m["diff"] = pay_m["jan26"] - pay_m["med25"]
    for emp, r in pay_m[pay_m["diff"] > 500].sort_values("diff", ascending=False).head(30).iterrows():
        info = staff_by_emp.get(str(emp), {})
        p(f"  JAN26-BONUS: emp={emp} {info.get('Name','?'):22s} ({info.get('Person ID','?')}, {info.get('Title','?')}, {info.get('Department','?')}) | med25=${r['med25']:9,.2f} jan26=${r['jan26']:10,.2f} (+${r['diff']:10,.2f})")

    # Check ALL credit notes in 2025-2026 matched by customer + exact/near amount to prior invoice!
    p("\n--- Large / Suspicious Credit Notes (Jan 2026 + >$30k in 2025) ---")
    cn = df[(df["Source"] == "Sales") & (df["Account"].str.startswith("SERVICE REVENUE")) & (df["Debit"] > 0)].copy()
    cn["cust"] = cn["Memo"].str.extract(r"^(.+?)\s+credit note")
    cn_agg = cn.groupby("Entry number").agg(dt=("dt", "first"), doc=("Document number", "first"), amt=("Debit", "sum"), cust=("cust", "first"), prep=("Preparer", "first"), appr=("Approver", "first")).reset_index()
    for _, r in cn_agg[(cn_agg["dt"] >= "2025-12-20") | (cn_agg["amt"] > 40000)].sort_values("dt").iterrows():
        # Find matching sales invoices for same customer within 60 days prior
        m = sales_agg[(sales_agg["cust"] == r["cust"]) & (sales_agg["sale_dt"] <= r["dt"]) & (sales_agg["sale_dt"] >= r["dt"] - pd.Timedelta(days=60))]
        exact = m[(m["amt"] - r["amt"]).abs() < 1.0]
        match_s = f"EXACT->{exact.iloc[0]['Entry number']}({exact.iloc[0]['sale_dt'].date()},SR={exact.iloc[0]['sr']})" if len(exact) else f"prior_invs={len(m)}"
        p(f"  CN: {r['Entry number']} {r['dt'].date()} {r['doc']} ${r['amt']:10,.2f} | {r['cust']:35s} | Prep={r['prep']} Appr={r['appr']} | {match_s}")

    # =========================================================================
    # 2. PROCUREMENT / AP DEEP SCAN (EXACT SOURCE NAMES!)
    # =========================================================================
    p("\n================ 2. AP SUPPLIERS: FAST PAY, NEW SUPPLIERS, SPLITS, DRIFT, DUPLICATES ================")
    ap_inv = df[(df["Source"] == "Accounts Payable") & (df["Account"].str.startswith("AP ")) & (df["Credit"] > 0)].copy()
    ap_inv["sup"] = ap_inv["Memo"].str.extract(r"^(.+?)\s+inv\s+")
    ap_inv["inv_ref"] = ap_inv["Document number"].astype(str).str.strip()

    # Find payment source!
    ap_pay = df[(df["Account"].str.startswith("AP ")) & (df["Debit"] > 0) & (~df["Memo"].str.contains("Void|Correction", case=False, na=False))].copy()
    p("AP Debit sources: " + str(ap_pay["Source"].value_counts().to_dict()))
    ap_pay["sup"] = ap_pay["Memo"].str.extract(r"AP pymt - (.+?)\s+inv\s+")
    ap_pay["inv_ref"] = ap_pay["Memo"].str.extract(r"inv\s+(\S+)$")

    m_ap = ap_inv[["Entry number", "dt", "sup", "inv_ref", "Credit", "Preparer", "Approver"]].merge(
        ap_pay[["Entry number", "dt", "sup", "inv_ref", "Debit"]],
        on=["sup", "inv_ref"],
        suffixes=("_inv", "_pay"),
        how="inner",
    )
    m_ap["lag"] = (m_ap["dt_pay"] - m_ap["dt_inv"]).dt.days

    sup_stat = m_ap.groupby("sup").agg(
        n=("lag", "count"),
        med_lag=("lag", "median"),
        min_lag=("lag", "min"),
        max_lag=("lag", "max"),
        le7=("lag", lambda s: (s <= 7).sum()),
        ge25=("lag", lambda s: (s >= 25).sum()),
        tot=("Credit", "sum"),
        mean_amt=("Credit", "mean"),
        first_dt=("dt_inv", "min"),
        last_dt=("dt_inv", "max"),
        sample_fast=("Entry number_inv", lambda s: s.loc[m_ap.loc[s.index, "lag"].idxmin()]),
    ).reset_index()
    sup_m = suppliers.merge(sup_stat, left_on="Name", right_on="sup", how="left")
    sup_m["disclosed"] = sup_m["Name"].isin(disclosed_sups)

    p("\n--- A. ALL suppliers first appearing AFTER 2025-01-20 (newly onboarded/started in 2025!) ---")
    for _, r in sup_m[sup_m["first_dt"] >= "2025-01-20"].sort_values("first_dt").head(30).iterrows():
        dtag = " [DISCLOSED]" if r["disclosed"] else ""
        p(f"  NEW-SUP: {r['Supplier ID']} {r['Name']:38s} ({r['Category']:9s}) | first={r['first_dt'].date()} n={int(r['n']):3d} | med={r['med_lag']:4.1f}d (min={int(r['min_lag'])},max={int(r['max_lag'])}) | tot=${r['tot']:11,.2f} | {r['sample_fast']}{dtag}")

    p("\n--- B. ALL suppliers with med_lag <= 10 days (NOT disclosed) ---")
    for _, r in sup_m[(sup_m["med_lag"] <= 10) & (~sup_m["disclosed"])].sort_values(["n", "tot"], ascending=[True, False]).iterrows():
        p(f"  FAST-SUP: {r['Supplier ID']} {r['Name']:38s} ({r['Category']:9s}) | n={int(r['n']):3d} | med={r['med_lag']:4.1f}d ({int(r['min_lag'])}..{int(r['max_lag'])}) | first={r['first_dt'].date()} | tot=${r['tot']:11,.2f} | {r['sample_fast']}")

    p("\n--- C. Suppliers with SPLIT lag (both fast <=7d AND slow >=25d, NOT disclosed) ---")
    for _, r in sup_m[(sup_m["le7"] >= 2) & (sup_m["ge25"] >= 2) & (~sup_m["disclosed"])].sort_values("le7", ascending=False).iterrows():
        p(f"  MIX-LAG: {r['Supplier ID']} {r['Name']:38s} ({r['Category']:9s}) | n={int(r['n']):3d} <=7d:{int(r['le7']):2d} >=25d:{int(r['ge25']):2d} | med={r['med_lag']:4.1f}d | tot=${r['tot']:11,.2f} | {r['sample_fast']}")

    p("\n--- D. SPLIT PURCHASES under authority thresholds ($5k, $10k, $25k, $50k) ---")
    ap_inv["week"] = ap_inv["dt"].dt.strftime("%Y-W%W")
    for thresh, lo in [(5000, 3800), (10000, 7800), (25000, 20000), (50000, 40000)]:
        sub = ap_inv[(ap_inv["Credit"] >= lo) & (ap_inv["Credit"] < thresh)]
        grp = sub.groupby(["sup", "week"]).agg(cnt=("Entry number", "count"), tot=("Credit", "sum"), amts=("Credit", list), txs=("Entry number", list)).reset_index()
        grp_multi = grp[grp["cnt"] >= 2]
        by_sup = grp_multi.groupby("sup").agg(weeks=("week", "count"), total_invs=("cnt", "sum"), tot=("tot", "sum"), sample=("txs", lambda s: s.iloc[0][0])).sort_values(["weeks", "total_invs"], ascending=False)
        p(f"  Split threshold ${thresh:,} (${lo:,}..${thresh:,}): {len(grp_multi)} supplier-weeks across {len(by_sup)} suppliers")
        for sup, r in by_sup.head(8).iterrows():
            # Also check what % of ALL this supplier's invoices are in [lo, thresh) vs >= thresh!
            all_s = ap_inv[ap_inv["sup"] == sup]["Credit"]
            pct_band = 100.0 * ((all_s >= lo) & (all_s < thresh)).mean()
            above = (all_s >= thresh).sum()
            p(f"    {sup:38s} | weeks={int(r['weeks']):2d} invs={int(r['total_invs']):2d} | all_n={len(all_s):3d} pct_in_band={pct_band:5.1f}% above_thresh={above:3d} | sample={r['sample']}")

    p("\n--- E. INVOICE AMOUNT / PRICE DRIFT (corr > 0.35 or late/early > 2.0, n >= 8) ---")
    drift_rows = []
    for sup, g in ap_inv.sort_values("dt").groupby("sup"):
        if len(g) < 8:
            continue
        x = (g["dt"] - g["dt"].min()).dt.days.values.astype(float)
        y = g["Credit"].values.astype(float)
        if np.std(x) == 0 or np.std(y) == 0:
            continue
        corr = float(np.corrcoef(x, y)[0, 1])
        half = len(y) // 2
        early_med = float(np.median(y[:half]))
        late_med = float(np.median(y[half:]))
        ratio = late_med / early_med if early_med > 0 else 0
        if corr > 0.35 or ratio > 2.0:
            drift_rows.append((corr, ratio, sup, len(g), early_med, late_med, y.sum(), g.iloc[-1]["Entry number"]))
    for corr, ratio, sup, n, em, lm, tot, smp in sorted(drift_rows, reverse=True)[:15]:
        p(f"  DRIFT: {sup:38s} | n={n:3d} corr={corr:+.3f} | early=${em:9,.2f} -> late=${lm:9,.2f} ({ratio:.2f}x) | tot=${tot:11,.2f} | {smp}")

    p("\n--- F. ALL 49 NORMALIZED DUPLICATE-SUFFIX AP INVOICES (WITH PAYMENT ENTRIES!) ---")
    def norm_inv(s: str) -> str:
        s = str(s).strip()
        s = re.sub(r"^(?:CR-|R-|A-)", "", s)
        s = re.sub(r"(?:/2|-A|-1|R)$", "", s)
        return s

    ap_inv["norm_inv"] = ap_inv["inv_ref"].apply(norm_inv)
    void_refs = set(df[df["Memo"].str.contains("Void duplicate", case=False, na=False)]["Document number"].astype(str))
    pay_map = ap_pay.groupby(["sup", "inv_ref"])["Entry number"].apply(list).to_dict()
    dup_g = ap_inv.groupby(["sup", "norm_inv"]).filter(lambda g: len(g) >= 2).sort_values(["sup", "norm_inv", "dt"])
    p(f"Total dup-suffix AP rows: {len(dup_g)} across {dup_g['sup'].nunique()} suppliers")
    for sup, sg in dup_g.groupby("sup"):
        live_grps = 0
        void_grps = 0
        samples = []
        for ninv, g in sg.groupby("norm_inv"):
            is_v = any(r in void_refs for r in g["inv_ref"])
            if is_v:
                void_grps += 1
            else:
                live_grps += 1
                if len(samples) < 2:
                    row_s = " + ".join(
                        f"{r['Entry number']}({r['inv_ref']},{r['dt'].date()},${r['Credit']:,.2f},P={r['Preparer']},pay={pay_map.get((sup, r['inv_ref']), [])})"
                        for _, r in g.iterrows()
                    )
                    samples.append(row_s)
        p(f"  DUP-SUP: {sup:38s} | live={live_grps:2d} void={void_grps:2d}")
        for s in samples:
            p(f"     -> {s}")

    # =========================================================================
    # 3. EXPENSE CLAIMS — PEER-NORMALIZED BY TITLE & DEPARTMENT
    # =========================================================================
    p("\n================ 3. EXPENSE CLAIMS PEER-NORMALIZED OUTLIERS ================")
    exp_lines = df[(df["Source"] == "Expense Claims") & (df["Debit"] > 0)].copy()
    exp = (
        exp_lines.groupby("Entry number")
        .agg(
            dt=("dt", "first"),
            ym=("ym", "first"),
            amt=("Debit", "sum"),
            n_lines=("Line", "count"),
            prep=("Preparer", "first"),
            pid=("Preparer ID", "first"),
            appr=("Approver", "first"),
            appr_id=("Approver ID", "first"),
            memo=("Memo", "first"),
        )
        .reset_index()
    )
    exp["is_int"] = (exp["amt"] % 1.0 == 0.0)
    exp["title"] = exp["pid"].map(lambda x: staff_by_pid.get(x, {}).get("Title", "?"))
    exp["dept"] = exp["pid"].map(lambda x: staff_by_pid.get(x, {}).get("Department", "?"))

    by_p = (
        exp.groupby(["prep", "pid", "title", "dept"])
        .agg(
            n=("Entry number", "count"),
            tot=("amt", "sum"),
            n_frac=("is_int", lambda s: (~s).sum()),
            tot_frac=("amt", lambda s: s[~exp.loc[s.index, "is_int"]].sum()),
            mean_amt=("amt", "mean"),
            ge500=("amt", lambda s: (s >= 500).sum()),
            u500=("amt", lambda s: ((s >= 450) & (s < 500)).sum()),
            u60=("amt", lambda s: ((s >= 50) & (s < 60)).sum()),
            sample=("Entry number", lambda s: s.loc[exp.loc[s.index, "amt"].idxmax()]),
        )
        .reset_index()
    )
    title_med = by_p.groupby("title")["tot_frac"].median().to_dict()
    title_n_med = by_p.groupby("title")["n"].median().to_dict()
    by_p["ratio_vs_title_frac"] = by_p.apply(lambda r: r["tot_frac"] / title_med.get(r["title"], 1.0) if title_med.get(r["title"], 0) > 0 else 0, axis=1)
    by_p["ratio_n"] = by_p.apply(lambda r: r["n"] / title_n_med.get(r["title"], 1.0) if title_n_med.get(r["title"], 0) > 0 else 0, axis=1)

    p("Top 25 expense claimants by ratio vs peer Title median (tot_frac >= $3,000):")
    p(by_p[by_p["tot_frac"] >= 3000].sort_values("ratio_vs_title_frac", ascending=False).head(25)[["prep", "pid", "title", "dept", "n", "tot_frac", "mean_amt", "ge500", "u500", "ratio_vs_title_frac", "sample"]].to_string(index=False))

    # Check expense claims where memo employee != Preparer employee!
    exp["memo_emp"] = exp["memo"].str.extract(r"employee\s+(\d+)")
    exp["prep_emp"] = exp["pid"].map(lambda x: str(staff_by_pid.get(x, {}).get("Employee no", "")))
    mismatch_emp = exp[exp["memo_emp"] != exp["prep_emp"]]
    p(f"\nExpense claims where memo employee != Preparer: {len(mismatch_emp)}")

    # Check expense claims by day of week (Sat/Sun) or high-frequency bursts
    exp["dow"] = exp["dt"].dt.dayofweek
    p(f"Weekend expense postings: {(exp['dow'] >= 5).sum()}")

    # Check expense claims by Approver — any approver approving unusual volume or people outside their team?
    exp["prep_mgr"] = exp["pid"].map(lambda x: staff_by_pid.get(x, {}).get("Manager", ""))
    non_mgr_under500 = exp[(exp["amt"] < 500) & (exp["appr_id"] != exp["prep_mgr"])]
    p(f"Expense claims < $500 NOT approved by direct manager: {len(non_mgr_under500)}")
    for _, r in non_mgr_under500.head(15).iterrows():
        p(f"  NONMGR-U500: {r['Entry number']} {r['dt'].date()} ${r['amt']:7,.2f} | {r['prep']}({r['pid']}) mgr={r['prep_mgr']} appr={r['appr']}({r['appr_id']})")

    # Check people in high-expense departments (Sales, Maintenance, Field Service, Dept Mgrs) side-by-side!
    p("\nALL Account executives (Sales) expense comparison:")
    p(by_p[by_p["title"] == "Account executive"].sort_values("tot", ascending=False)[["prep", "pid", "n", "n_frac", "tot", "tot_frac", "mean_amt", "ge500", "u500", "sample"]].to_string(index=False))
    p("\nALL Department managers expense comparison:")
    p(by_p[by_p["title"] == "Department manager"].sort_values("tot", ascending=False)[["prep", "pid", "dept", "n", "n_frac", "tot", "tot_frac", "mean_amt", "ge500", "u500", "sample"]].to_string(index=False))

    # =========================================================================
    # 4. CHECK RENT SCHEDULES, TAX FILINGS, PROPERTY, PAYROLL OUTLIERS
    # =========================================================================
    p("\n================ 4. RENT SCHEDULES VS LEDGER PROPERTY WIRES ================")
    prop = df[df["Source"] == "Property"].copy()
    prop_ent = prop.groupby("Entry number").agg(dt=("dt", "first"), amt=("Debit", "sum"), memo=("Memo", "first"), prep=("Preparer", "first"), appr=("Approver", "first")).reset_index()
    for name in sorted(n for n in zf.namelist() if n.startswith("rent_schedule/")):
        rs = read_record_csv(zf, name)
        p(f"  {name}: rows={len(rs)} cols={list(rs.columns)} sum={pd.to_numeric(rs.iloc[:, -2], errors='coerce').sum() if len(rs.columns)>=2 else 0:,.2f}")
    p("Property ledger summary by Memo prefix:")
    prop_ent["prefix"] = prop_ent["memo"].str.split().str[:4].str.join(" ")
    p(prop_ent.groupby("prefix").agg(cnt=("Entry number", "count"), tot=("amt", "sum"), min_a=("amt", "min"), max_a=("amt", "max"), sample=("Entry number", "first")).to_string())

    # Check ALL non-supplier WIRES where payee is NOT in supplier-list.csv (checking single-preparer or self-approved or odd pattern)
    p("\n================ 5. ALL NON-SUPPLIER GENERAL WIRE PAYEES (GROUPED BY PAYEE) ================")
    sup_names = set(suppliers["Name"].astype(str))
    gw = df[(df["Source"] == "General") & (df["Memo"].str.startswith("Wire payment - ")) & (df["Credit"] > 0) & (df["Account"].str.startswith("CASH"))].copy()
    gw["payee"] = gw["Memo"].str.replace("^Wire payment - ", "", regex=True).str.replace(r"\s+(?:settlement of account|per agreement|monthly retainer|service fee|membership dues|rent|settlement instalment|payroll withholdings|sales tax|relocation allowance|premium .*)$", "", regex=True)
    gw["is_sup"] = gw["payee"].isin(sup_names)
    non_sup_w = gw[~gw["is_sup"]]
    p(f"Non-supplier General wires: {len(non_sup_w)} entries across {non_sup_w['payee'].nunique()} payees")
    w_grp = non_sup_w.groupby("payee").agg(
        n=("Entry number", "count"),
        tot=("Credit", "sum"),
        preps=("Preparer", Counter_str),
        apprs=("Approver", Counter_str),
        self_appr=("Entry number", lambda s: (non_sup_w.loc[s.index, "Preparer"] == non_sup_w.loc[s.index, "Approver"]).sum()),
        sample=("Entry number", "first"),
    ).reset_index()
    p("Non-supplier wires with n >= 3 (excluding tax authorities):")
    p(w_grp[(w_grp["n"] >= 3) & (~w_grp["payee"].str.contains("Federal|State Department"))].sort_values("tot", ascending=False).to_string(index=False))

    # Check <person> (p-XXXXX) payroll jump & <person> (p-XXXXX) gap!
    p("\n================ 6. PAYROLL INDIVIDUAL ANOMALIES ================")
    for emp_no in ["<employee-no>", "<employee-no>", "<employee-no>", "<employee-no>", "<employee-no>"]:
        sub = pay[pay["emp"] == emp_no].sort_values("dt")
        info = staff_by_emp.get(emp_no, {})
        p(f"  EMP {emp_no} {info.get('Name')} ({info.get('Person ID')}, {info.get('Title')}, mgr={info.get('Manager')}):")
        for _, r in sub.iterrows():
            p(f"     {r['Entry number']} {r['dt'].date()} ${r['Debit']:9,.2f} | {r['Memo']} | Prep={r['Preparer']} Appr={r['Approver']}")

    OUT_PATH.write_text("\n".join(out), encoding="utf-8")
    print(f"Wrote {len(out)} lines to {OUT_PATH}")


def Counter_str(s: pd.Series) -> str:
    vc = s.value_counts().to_dict()
    return ", ".join(f"{k}:{v}" for k, v in vc.items())


if __name__ == "__main__":
    main()
