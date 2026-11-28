"""
Deep-dive zero-unit check on EVERY remaining high-signal area for Culprits #5 and #6:
1. Read ALL meeting_minutes (16), board_resolutions (2), covenant_certificates (8), loan_agreements (2), lease_agreements (5), item_master, opening_items from records.zip!
2. Inspect ALL General Journal wires with cnt == 1 OR unusual memos ("service fee", etc.) & check ALL Cyrus C. Halworth / Kofi D. Mercombe / Jordan / Mateo unusual entries!
3. Check EVERY AP supplier for:
   - Unmatched Cash Disbursements (paid without AP invoice, or paid > AP invoice, or multiple Cash Disbursements per AP invoice!)
   - Exact invoice-number anomalies (missing/altered/short/sequential patterns across ALL 264 suppliers)
   - Split-PO exact pairs (same day or consecutive days, same supplier, both < $5k/$10k/$25k/$50k, sum > limit) — normalize by total invoice count so high-volume suppliers don't drown out true splitters!
   - Disclosed suppliers' filing date vs first invoice date (POL-PROC violation?!)
   - Unit prices in cached PBC supplier invoices vs item_master/list.csv!
4. Check EVERY Sales Rep & Customer for:
   - True 2026-01 bonus payouts (fix Payroll emp_no extraction!) vs Q4 bookings & Q4/Jan credit notes & unpaid Nov/Dec mega-invoices!
   - Unpaid AR invoices > 60 days old (billed <= 2025-11-30 and never paid by 2026-01-31!)
   - Gross margin (Revenue vs COGS) by Sales Rep, Customer, and Month (e.g., unauthorized discounts / zero-margin / kickback sales / fake COGS)!
5. Check EVERY Employee in staff-directory.csv:
   - Any employee NOT on payroll? Or paid MORE than 13 times? Or huge pay spikes? Or unusual titles/managers?
"""

from __future__ import annotations

import io
import re
import zipfile
from pathlib import Path
import numpy as np
import pandas as pd
from bs4 import BeautifulSoup
import pypdfium2 as pdfium

from _paths import REPO_ROOT as ROOT, get_data_dir, get_cache_dir
zpath = get_data_dir() / "records.zip"
df = pd.read_csv(get_data_dir() / "ledger.csv.gz", low_memory=False)
df["Account_clean"] = df["Account"].astype(str).str.replace(r"^Source account\s+", "", regex=True)
df["Description"] = df["Memo"].astype(str)
df["Date_dt"] = pd.to_datetime(df["Posting date"], format="%m/%d/%Y")
df["Date"] = df["Date_dt"].dt.strftime("%Y-%m-%d")
df["ym"] = df["Date_dt"].dt.strftime("%Y-%m")
df["qtr"] = df["Date_dt"].dt.to_period("Q").astype(str)
df["Debit"] = pd.to_numeric(df["Debit"], errors="coerce").fillna(0.0)
df["Credit"] = pd.to_numeric(df["Credit"], errors="coerce").fillna(0.0)

def pdf_bytes_to_text(b: bytes) -> str:
    pdf = pdfium.PdfDocument(b)
    out = []
    for i in range(len(pdf)):
        p = pdf[i]
        tp = p.get_textpage()
        out.append(tp.get_text_range())
        tp.close()
        p.close()
    pdf.close()
    return "\n".join(out)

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
    discl = rcsv("disclosures/all.csv")
    items = rcsv("item_master/list.csv")

    print("=" * 80)
    print("1. ALL MEETING MINUTES, BOARD RESOLUTIONS, COVENANTS (FULL TEXT SEARCH)")
    print("=" * 80)
    for folder in ["meeting_minutes", "board_resolution", "covenant_certificate", "loan_agreement"]:
        fls = sorted([n for n in znames if n.startswith(folder + "/") and not n.endswith("/")])
        for f in fls:
            raw = zf.read(f)
            if f.endswith(".html"):
                txt = BeautifulSoup(raw.decode("utf-8", errors="replace"), "lxml").get_text(" | ", strip=True)
            elif f.endswith(".pdf"):
                txt = re.sub(r"\s+", " ", pdf_bytes_to_text(raw)).strip()
            else:
                txt = raw.decode("utf-8", errors="replace")
            # Strip repetitive header
            txt_clean = re.sub(r"Synthetic challenge record|Anron Manufacturing, Inc\.|7751 Birch Road|Wexcombe|REG-13394393", "", txt)
            txt_clean = re.sub(r"[\s|]{3,}", " | ", txt_clean).strip()
            print(f"  [{f}]: {txt_clean[:900]}")

    print("\n--- ITEM MASTER ---")
    print(items.to_string(index=False))

# ==============================================================================
# 2. GROSS MARGIN (REVENUE VS COGS) BY SALES REP, CUSTOMER, MONTH, AND SINGLE INVOICE!
# ==============================================================================
print("\n" + "=" * 80)
print("2. SALES GROSS MARGIN, UNPAID AR, CREDIT NOTES, AND TRUE 2026-01 PAYROLL BONUSES")
print("=" * 80)
sales = df[(df["Source"] == "Sales") & (df["Account_clean"].str.startswith("SERVICE REVENUE"))].copy()
sales["inv"] = sales["Document number"].astype(str).str.strip()
sales["cust"] = sales["Description"].str.extract(r"^(.+?)\s+(?:inv|credit note)\s+", flags=re.I)
sales["sr"] = sales["Description"].str.extract(r"SR\s+(\d+)")
sales["is_cn"] = sales["Debit"] > 0
emp_map = staff.set_index(staff["Employee no"].astype(str))["Name"].to_dict()

cogs = df[(df["Source"] == "Inventory") & (df["Account_clean"].str.startswith("COGS"))].copy()
cogs["inv"] = cogs["Description"].str.extract(r"for\s+(INV-\d+)")
cogs_by_inv = cogs.groupby("inv").agg(cogs_dr=("Debit", "sum"), cogs_cr=("Credit", "sum"), ship_dt=("Date_dt", "min")).reset_index()
cogs_by_inv["cogs_net"] = cogs_by_inv["cogs_dr"] - cogs_by_inv["cogs_cr"]

prod_inv = sales[(~sales["is_cn"]) & (sales["Account_clean"].str.contains("001"))].merge(cogs_by_inv, on="inv", how="left")
prod_inv["gm_pct"] = (prod_inv["Credit"] - prod_inv["cogs_net"]) / prod_inv["Credit"] * 100
print("Gross Margin % by Sales Rep (Product sales REV 001):")
print(prod_inv.groupby("sr").agg(
    name=("sr", lambda s: emp_map.get(s.iloc[0], "?")),
    n=("Credit", "count"),
    rev=("Credit", "sum"),
    cogs=("cogs_net", "sum"),
    gm_med=("gm_pct", "median"),
    gm_min=("gm_pct", "min"),
    gm_max=("gm_pct", "max"),
    low_gm=("gm_pct", lambda s: (s < 30).sum()),
    high_gm=("gm_pct", lambda s: (s > 75).sum()),
).to_string())

print("\nLowest 15 Gross Margin Product Invoices (possible unauthorized discounts / kickbacks!):")
for _, r in prod_inv.sort_values("gm_pct").head(15).iterrows():
    print(f"  LOW-GM: {r['Entry number']} {r['Date']} rev=${r['Credit']:>10,.2f} cogs=${r['cogs_net']:>10,.2f} GM={r['gm_pct']:5.1f}% | {r['cust']:<34} | SR={r['sr']}({emp_map.get(r['sr'],'?')})")

print("\nHighest 10 Gross Margin Product Invoices:")
for _, r in prod_inv.sort_values("gm_pct", ascending=False).head(10).iterrows():
    print(f"  HIGH-GM: {r['Entry number']} {r['Date']} rev=${r['Credit']:>10,.2f} cogs=${r['cogs_net']:>10,.2f} GM={r['gm_pct']:5.1f}% | {r['cust']:<34} | SR={r['sr']}({emp_map.get(r['sr'],'?')})")

# Check ALL Cash Receipts vs Sales Invoices (check customers with HUGE unpaid Dec/Nov invoices!)
ar_inv = df[(df["Source"] == "Sales") & (df["Account_clean"] == "AR 001 Accounts receivable")].copy()
ar_inv["cust"] = ar_inv["Description"].str.extract(r"^(.+?)\s+(?:inv|credit note)\s+", flags=re.I)
ar_cr = df[(df["Source"] == "Cash Receipts") & (df["Account_clean"] == "AR 001 Accounts receivable")].copy()
ar_cr["cust"] = ar_cr["Description"].str.extract(r"Deposit\s*-\s*(.+)$", flags=re.I)
ar_inv_sum = ar_inv.groupby("cust").agg(billed=("Debit", "sum"), credited=("Credit", "sum"), n_inv=("Debit", lambda s: (s>0).sum()), max_dt=("Date", "max"))
ar_cr_sum = ar_cr.groupby("cust").agg(paid=("Credit", "sum"), n_pay=("Credit", "count"), last_pay=("Date", "max"))
arm = ar_inv_sum.join(ar_cr_sum, how="left").fillna({"paid": 0, "n_pay": 0, "last_pay": "NEVER"})
arm["ar_bal"] = arm["billed"] - arm["credited"] - arm["paid"]
print("\nCustomers with LARGEST ending AR balance as of 2026-01-31 (top 15):")
print(arm.sort_values("ar_bal", ascending=False).head(15).to_string())

# Check Payroll 2026-01 bonuses cleanly!
pay = df[df["Source"] == "Payroll"].copy()
print("\nSample Payroll Memo & Accounts:")
print(pay[["Account_clean", "Description", "Debit", "Credit"]].head(8).to_string(index=False))
pay_g = pay[pay["Account_clean"].str.startswith("PAYROLL") & (pay["Debit"] > 0)].copy()
pay_g["emp_no"] = pay_g["Description"].str.extract(r"(\d{6})")
# Aggregate per employee & month
pm = pay_g.groupby(["emp_no", "ym"])["Debit"].sum().unstack(fill_value=0.0)
pm["med_2025"] = pm[[c for c in pm.columns if c.startswith("2025-")]].replace(0, np.nan).median(axis=1)
pm["jan26"] = pm.get("2026-01", 0.0)
pm["jan_jump"] = pm["jan26"] - pm["med_2025"]
pm["name"] = pm.index.map(lambda x: emp_map.get(str(x), "?"))
title_map = staff.set_index(staff["Employee no"].astype(str))["Title"].to_dict()
pm["title"] = pm.index.map(lambda x: title_map.get(str(x), "?"))
print("\nTOP 20 Employees by 2026-01 Pay Jump over 2025 Median (BONUSES!):")
print(pm.sort_values("jan_jump", ascending=False)[["name", "title", "med_2025", "jan26", "jan_jump"]].head(20).to_string())

# Also check ANY employee with pay jump in ANY month of 2025 (Q1/Q2/Q3/Q4 spikes)!
mcols = [c for c in pm.columns if c.startswith("2025-")]
pm["max_2025"] = pm[mcols].max(axis=1)
pm["max_ratio"] = pm["max_2025"] / pm["med_2025"]
print("\nTOP 15 Employees by Max Monthly Pay / Median Pay in 2025:")
print(pm.sort_values("max_ratio", ascending=False)[["name", "title", "med_2025", "max_2025", "max_ratio"]].head(15).to_string())

# ==============================================================================
# 3. GENERAL WIRES: ALL NON-SUPPLIER PAYEES (INCLUDING cnt == 1 & "service fee"!)
# ==============================================================================
print("\n" + "=" * 80)
print("3. GENERAL JOURNAL WIRES — ALL UNIQUE PAYEE PATTERNS & UNUSUAL ENTRIES")
print("=" * 80)
gen_w = df[(df["Source"] == "General") & (df["Account_clean"].str.startswith("CASH")) & (df["Credit"] > 0)].copy()
# Split payee and suffix!
gen_w["desc_rest"] = gen_w["Description"].str.replace(r"^Wire payment\s*-\s*", "", regex=True)
# Check ALL suffixes!
def get_suffix(s: str):
    for suf in ["settlement of account", "settlement instalment", "membership dues", "monthly retainer", "per agreement", "service fee", "relocation allowance", "sales tax", "payroll withholdings", "rent"]:
        if s.lower().endswith(suf):
            return suf
    return "OTHER: " + s
gen_w["suf"] = gen_w["desc_rest"].apply(get_suffix)
print("General Wire Memo Suffix distribution:")
print(gen_w["suf"].value_counts().head(25).to_string())

print("\nALL General wires with suf == 'service fee' OR 'OTHER':")
sf = gen_w[gen_w["suf"].str.startswith(("service fee", "OTHER"))]
for _, r in sf.sort_values("Date").iterrows():
    print(f"  WIRE-SPEC: {r['Entry number']} {r['Date']} ${r['Credit']:>10,.2f} | Prep={r['Preparer']} Appr={r['Approver']} | {r['Description']}")

print("\nALL General wires with cnt == 1 by payee (top 30 by amount):")
g1 = gen_w.groupby("desc_rest").agg(cnt=("Credit", "count"), tot=("Credit", "sum"), dt=("Date", "first"), prep=("Preparer", "first"), appr=("Approver", "first"), eid=("Entry number", "first")).reset_index()
g1_single = g1[g1["cnt"] == 1].sort_values("tot", ascending=False)
print(f"Total single-wire descriptions: {len(g1_single)}")
print(g1_single.head(35).to_string(index=False))

# Check ALL non-supplier payees with >= 2 wires, showing ALL details (especially preps & apprs & dates)
known_sups = set(suppliers["Name"])
def strip_suf(s: str):
    for suf in [" settlement of account", " settlement instalment", " membership dues", " monthly retainer", " per agreement", " service fee", " rent"]:
        if s.lower().endswith(suf):
            return s[:-len(suf)].strip()
    return s
gen_w["entity"] = gen_w["desc_rest"].apply(strip_suf)
gen_w["in_suplist"] = gen_w["entity"].isin(known_sups)
print(f"\nGeneral wires to entities IN supplier-list.csv: {gen_w['in_suplist'].sum()} | NOT in supplier-list.csv: {(~gen_w['in_suplist']).sum()}")
ns = gen_w[(~gen_w["in_suplist"]) & (~gen_w["entity"].str.contains("Tax|Revenue|relocation", case=False))]
print("\nALL NON-SUPPLIER recurring wire entities (sorted by total):")
print(ns.groupby("entity").agg(
    cnt=("Credit", "count"), tot=("Credit", "sum"), med=("Credit", "median"),
    suf=("suf", "first"),
    preps=("Preparer", lambda s: ",".join(sorted(set(s.dropna())))),
    apprs=("Approver", lambda s: ",".join(sorted(set(s.dropna())))),
    first_dt=("Date", "min"), last_dt=("Date", "max"), sample=("Entry number", "first")
).sort_values("tot", ascending=False).to_string())

# ==============================================================================
# 4. AP DEEP DIVE: DISCLOSURES TIMING, SPLIT PO RATE, CD vs AP MISMATCHES, VENDOR ANOMALIES
# ==============================================================================
print("\n" + "=" * 80)
print("4. AP & PROCUREMENT DEEP DIVE")
print("=" * 80)
ap = df[(df["Source"] == "Accounts Payable") & (df["Account_clean"] == "AP 001 Accounts payable")].copy()
ap["sup"] = ap["Description"].str.extract(r"^(.+?)\s+inv\s+")
ap["inv_ref"] = ap["Description"].str.extract(r"\sinv\s+(\S+)")
ap["amt"] = ap["Credit"]
cd = df[(df["Source"] == "Cash Disbursements") & (df["Account_clean"] == "AP 001 Accounts payable")].copy()
cd["sup"] = cd["Description"].str.extract(r"^(.+?)\s+inv\s+")
cd["inv_ref"] = cd["Description"].str.extract(r"\sinv\s+(\S+)")
cd["amt"] = cd["Debit"]

# 4A. Check Disclosed Suppliers: Filed on vs FIRST AP invoice date!
print("\n4A. Disclosed Suppliers: Filing Date vs First/Last AP Invoice & Total:")
for _, r in discl.iterrows():
    s = str(r["Supplier"])
    if s == "-":
        continue
    sub = ap[ap["sup"] == s]
    print(f"  DISCL: filed={r['Filed on']} | {r['Employee']:<30} | {s:<32} | n={len(sub):3d} first={sub['Date'].min() if len(sub) else 'NONE'} tot=${sub['amt'].sum():>12,.2f}")

# 4B. Check Cash Disbursements WITHOUT matching AP invoice, OR >1 Cash Disbursement for SAME (sup, inv_ref)!
ap_keys = ap.groupby(["sup", "inv_ref"]).agg(ap_cnt=("amt", "count"), ap_sum=("amt", "sum"), ap_eid=("Entry number", "first")).reset_index()
cd_keys = cd.groupby(["sup", "inv_ref"]).agg(cd_cnt=("amt", "count"), cd_sum=("amt", "sum"), cd_eid=("Entry number", "first")).reset_index()
m_ac = ap_keys.merge(cd_keys, on=["sup", "inv_ref"], how="outer").fillna({"ap_cnt": 0, "cd_cnt": 0, "ap_sum": 0, "cd_sum": 0})
print(f"\n4B. AP vs Cash Disbursements key check: total keys={len(m_ac)}")
print(f"  cd_cnt > ap_cnt (paid MORE times than invoiced!): {(m_ac['cd_cnt'] > m_ac['ap_cnt']).sum()}")
if (m_ac["cd_cnt"] > m_ac["ap_cnt"]).any():
    print(m_ac[m_ac["cd_cnt"] > m_ac["ap_cnt"]].head(20).to_string(index=False))
print(f"  ap_cnt > 1 (EXACT same supplier + inv_ref invoiced twice!): {(m_ac['ap_cnt'] > 1).sum()}")
if (m_ac["ap_cnt"] > 1).any():
    print(m_ac[m_ac["ap_cnt"] > 1].head(20).to_string(index=False))
print(f"  cd_sum > ap_sum + 0.05 (paid MORE dollars than invoiced!): {(m_ac['cd_sum'] > m_ac['ap_sum'] + 0.05).sum()}")
if (m_ac["cd_sum"] > m_ac["ap_sum"] + 0.05).any():
    print(m_ac[m_ac["cd_sum"] > m_ac["ap_sum"] + 0.05].head(20).to_string(index=False))

# 4C. NORMALIZED SPLIT-PO DETECTION!
# If someone splits orders to stay under $5k, $10k, $25k, or $50k, look for:
# % of a supplier's invoices that fall on the SAME DAY (or within 1 day) AND each is in [0.5*L, L) where sum > L!
print("\n4C. NORMALIZED SPLIT-PO DETECTOR (suppliers where HIGH % of invoices are same-day/1-day pairs just below a limit!):")
ap_s = ap.sort_values(["sup", "Date_dt", "Entry number"]).copy()
split_rows = []
for sup, grp in ap_s.groupby("sup"):
    n = len(grp)
    if n < 6:
        continue
    # Same-day pairs!
    by_day = grp.groupby("Date").agg(c=("amt", "count"), s=("amt", "sum"), mx=("amt", "max"), mn=("amt", "min"), e=("Entry number", "first"))
    sd = by_day[by_day["c"] >= 2]
    pct_in_sd = sd["c"].sum() / n * 100
    # Check specific threshold-straddling same-day or <=2-day groups!
    straddle = {5000: 0, 10000: 0, 25000: 0, 50000: 0}
    sample_str = ""
    for dt_k, r in sd.iterrows():
        for lim in [5000, 10000, 25000, 50000]:
            if r["mx"] < lim and r["s"] >= lim and r["mn"] >= lim * 0.25:
                straddle[lim] += 1
                if not sample_str:
                    sample_str = f"{r['e']}({dt_k}: {r['c']}x max=${r['mx']:,.0f} sum=${r['s']:,.0f} vs ${lim:,})"
    # Also check invoices in [0.85*lim, lim) vs [lim, 1.3*lim) for sharp cliff!
    cliff_scores = {}
    for lim in [5000, 10000, 25000, 50000, 250000]:
        below = ((grp["amt"] >= lim * 0.80) & (grp["amt"] < lim)).sum()
        above = ((grp["amt"] >= lim) & (grp["amt"] < lim * 1.40)).sum()
        cliff_scores[lim] = (below, above)
    max_cliff = max((b - a, lim, b, a) for lim, (b, a) in cliff_scores.items())
    split_rows.append({
        "sup": sup, "n": n, "tot": grp["amt"].sum(), "max_inv": grp["amt"].max(),
        "sd_days": len(sd), "pct_sd": pct_in_sd,
        "s5": straddle[5000], "s10": straddle[10000], "s25": straddle[25000], "s50": straddle[50000],
        "cliff_lim": max_cliff[1], "cliff_b": max_cliff[2], "cliff_a": max_cliff[3],
        "sample": sample_str or grp["Entry number"].iloc[0]
    })
spdf = pd.DataFrame(split_rows)
print("Top 15 by pct_sd (highest % of invoices occurring on same day as another invoice to same supplier!):")
print(spdf.sort_values(["pct_sd", "sd_days"], ascending=False).head(15).to_string(index=False))

print("\nTop 15 by cliff_b (most invoices in [0.8*L, L) with few/zero in [L, 1.4*L)):")
spdf["cliff_diff"] = spdf["cliff_b"] - spdf["cliff_a"]
print(spdf.sort_values(["cliff_diff", "cliff_b"], ascending=False).head(15).to_string(index=False))

# 4D. Check ALL AP suppliers with VERY FEW invoices (1..8) that are HUGE OR weird services/consulting/equipment!
print("\n4D. Small-count (n <= 8) Suppliers sorted by total spend (excluding Fixed Assets):")
ap_net = df[(df["Source"] == "Accounts Payable") & (~df["Account_clean"].str.startswith(("AP 001", "TAX")))].groupby("Entry number")["Account_clean"].first().to_dict()
ap["exp_acc"] = ap["Entry number"].map(ap_net)
sm = ap.groupby("sup").agg(n=("amt", "count"), tot=("amt", "sum"), med=("amt", "median"), max_a=("amt", "max"), acc=("exp_acc", "first"), first=("Date", "min"), last=("Date", "max"), sample=("Entry number", "first")).reset_index()
print(sm[(sm["n"] <= 8) & (sm["acc"] != "FIXED ASSET 001 Property and equipment")].sort_values("tot", ascending=False).head(25).to_string(index=False))

# 4E. Check ALL AP invoices for "duplicate altered invoice numbers" across ALL 264 suppliers (just in case there's a second duplicate scheme!)
print("\n4E. Checking altered-suffix invoice numbers (like -1, /2, -R, A, B) across ALL suppliers:")
ap["base_inv"] = ap["inv_ref"].str.replace(r"[-/][A-Za-z0-9]+$|[A-Za-z]$", "", regex=True)
dup_base = ap.groupby(["sup", "base_inv"]).filter(lambda g: len(g) >= 2 and g["amt"].nunique() == 1)
print(f"Same supplier + same base_inv + IDENTICAL amount: {len(dup_base)} rows across {dup_base['sup'].nunique()} suppliers:")
print(dup_base.groupby("sup").agg(cnt=("amt", "count"), tot=("amt", "sum"), sample_refs=("inv_ref", lambda s: ",".join(s.head(4))), sample_eid=("Entry number", "first")).sort_values("cnt", ascending=False).to_string())

# 4F. Check ALL 264 suppliers for ANY AP invoice whose Amount is IDENTICAL to another AP invoice of SAME supplier within 60 days!
print("\n4F. Suppliers with MOST identical-amount AP invoices (possible recurring fake/duplicate billing!):")
exact_dup = ap.groupby(["sup", "amt"]).filter(lambda g: len(g) >= 2)
print(exact_dup.groupby("sup").agg(n_dup_rows=("amt", "count"), n_uniq_amts=("amt", "nunique"), tot_dup=("amt", "sum"), sample_eid=("Entry number", "first")).sort_values("n_dup_rows", ascending=False).head(20).to_string())
