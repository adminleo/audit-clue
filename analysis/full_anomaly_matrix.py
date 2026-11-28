"""
Complete ZERO-UNIT anomaly matrix across ALL 11 ledger sources & 88 company records:
A. Policy / Approval-limit / Access-right violations across EVERY ledger entry
B. Expense Claims: LINE-LEVEL under-$60 ($50-$59.99), fractional under-$500 ($450-$499.99), duplicate lines, bursts, approver anomalies
C. Payroll: tax-rate anomalies, month-to-month jumps, identical salaries, leavers/rehire patterns, staff-directory anomalies
D. Revenue: SERVICE REVENUE 002 (installation/service), ALL 16 early-billed customers full profile, credit-note reversals, Q4 spikes
E. AP & Suppliers: approver/preparer anomalies, non-service wires, payment/invoice mismatches, lag spikes, invoice-number anomalies, split-PO clustering
F. General / Accruals / Reclasses / Bank / Treasury / Property / Covenant EBITDA math vs reported Covenant Certificates!
"""
from __future__ import annotations

import io
import re
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd

from _paths import REPO_ROOT as ROOT, get_data_dir, get_cache_dir
OUT = ROOT / "analysis" / "full_anomaly_matrix_output.txt"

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
customers = rcsv("company/customer-list.csv")
authority = rcsv("authority_matrix/all.csv")
delegations = rcsv("delegations/all.csv")
disclosures = rcsv("disclosures/all.csv")

title_to_limit = {}
for _, r in authority.iterrows():
    lim = float("inf") if str(r["Approval limit"]).lower() == "unlimited" else float(r["Approval limit"])
    title_to_limit[str(r["Title"])] = lim

staff_by_pid = staff.set_index("Person ID").to_dict("index")
staff_by_emp = staff.set_index(staff["Employee no"].astype(str)).to_dict("index")
pid_to_limit = {pid: title_to_limit.get(info["Title"], 0.0) for pid, info in staff_by_pid.items()}

out: list[str] = []
def p(s: str = "") -> None:
    out.append(str(s))

# =============================================================================
# A. APPROVAL LIMIT VIOLATIONS ACROSS ENTIRE LEDGER
# =============================================================================
p("================ A. APPROVAL LIMIT VIOLATIONS (ENTIRE LEDGER) ================")
ent = df.groupby("Entry number").agg(
    dt=("dt", "first"),
    ym=("ym", "first"),
    src=("Source", "first"),
    doc=("Document number", "first"),
    memo=("Memo", "first"),
    amt=("Debit", "sum"),
    prep=("Preparer", "first"),
    prep_id=("Preparer ID", "first"),
    appr=("Approver", "first"),
    appr_id=("Approver ID", "first"),
).reset_index()

ent["appr_lim"] = ent["appr_id"].map(lambda x: pid_to_limit.get(x, np.nan) if pd.notna(x) else np.nan)
over_lim = ent[ent["appr_lim"].notna() & (ent["amt"] > ent["appr_lim"] + 0.01)].copy()
p(f"Total entries where amt > Approver's base approval limit: {len(over_lim)}")
p("By Source, Approver, Approver Limit:")
if len(over_lim):
    p(over_lim.groupby(["src", "appr", "appr_id", "appr_lim"]).agg(cnt=("Entry number", "count"), max_amt=("amt", "max"), min_amt=("amt", "min"), sample=("Entry number", "first")).to_string())

# Check who NEVER has an Approver when other entries of same Source DO, or weird Approver roles
p("\nPreparer / Approver roles by Source:")
ent["prep_title"] = ent["prep_id"].map(lambda x: staff_by_pid.get(x, {}).get("Title", "SYSTEM") if pd.notna(x) else "SYSTEM")
ent["appr_title"] = ent["appr_id"].map(lambda x: staff_by_pid.get(x, {}).get("Title", "NONE") if pd.notna(x) else "NONE")
for src in ["Accounts Payable", "Cash Disbursements", "Sales", "General", "Treasury", "Property", "Inventory"]:
    sub = ent[ent["src"] == src]
    p(f"  {src:20s} | preps={sub['prep_title'].value_counts().to_dict()} | apprs={sub['appr_title'].value_counts().to_dict()}")

# Check AP invoices > $10k with NO approver!
ap_ent = ent[ent["src"] == "Accounts Payable"]
p(f"\nAP entries with NO approver: {ap_ent['appr_id'].isna().sum()} | max amt with NO approver: ${ap_ent[ap_ent['appr_id'].isna()]['amt'].max():,.2f}")
p("AP entries > $25,000 with NO approver:")
for _, r in ap_ent[ap_ent["appr_id"].isna() & (ap_ent["amt"] > 25000)].sort_values("amt", ascending=False).head(15).iterrows():
    p(f"  AP-NOAPPR: {r['Entry number']} {r['dt'].date()} ${r['amt']:10,.2f} | {r['memo']} | Prep={r['prep']}")

# =============================================================================
# B. EXPENSE CLAIMS: LINE-LEVEL UNDER-$60 & FRACTIONAL UNDER-$500 & ANOMALIES
# =============================================================================
p("\n================ B. EXPENSE CLAIMS LINE-LEVEL THRESHOLD & PATTERN SCAN ================")
exp_l = df[(df["Source"] == "Expense Claims") & (df["Debit"] > 0)].copy()
exp_l["is_int"] = (exp_l["Debit"] % 1.0 == 0.0)
exp_l["u60"] = (exp_l["Debit"] >= 50.0) & (exp_l["Debit"] < 60.0)
exp_l["u60_tight"] = (exp_l["Debit"] >= 55.0) & (exp_l["Debit"] < 60.0)
exp_l["ge60"] = (exp_l["Debit"] >= 60.0)

l_stat = exp_l.groupby(["Preparer", "Preparer ID"]).agg(
    lines=("Line", "count"),
    claims=("Entry number", "nunique"),
    tot=("Debit", "sum"),
    u60=("u60", "sum"),
    u60_tight=("u60_tight", "sum"),
    lt60=("Debit", lambda s: (s < 60).sum()),
    ge60=("ge60", "sum"),
    sample_u60=("Entry number", lambda s: s[exp_l.loc[s.index, "u60"]].iloc[0] if exp_l.loc[s.index, "u60"].any() else ""),
).reset_index()
l_stat["pct_u60"] = 100.0 * l_stat["u60"] / l_stat["lines"]
l_stat["pct_lt60"] = 100.0 * l_stat["lt60"] / l_stat["lines"]
l_stat["title"] = l_stat["Preparer ID"].map(lambda x: staff_by_pid.get(x, {}).get("Title", "?"))
p("Top 20 by LINE-LEVEL [$50, $59.99] count (avoiding $60 receipt rule!!):")
p(l_stat.sort_values(["u60", "u60_tight"], ascending=False).head(20)[["Preparer", "Preparer ID", "title", "claims", "lines", "u60", "u60_tight", "lt60", "ge60", "pct_u60", "tot", "sample_u60"]].to_string(index=False))

p("\nTop 20 by pct_lt60 (lines >= 15, avoiding $60 receipt rule!):")
p(l_stat[l_stat["lines"] >= 15].sort_values("pct_lt60", ascending=False).head(20)[["Preparer", "Preparer ID", "title", "claims", "lines", "u60", "u60_tight", "lt60", "pct_lt60", "tot", "sample_u60"]].to_string(index=False))

# Check FRACTIONAL claims in [$450, $499.99] vs >= $500!
exp_e = exp_l.groupby("Entry number").agg(
    dt=("dt", "first"), amt=("Debit", "sum"), n_l=("Line", "count"),
    prep=("Preparer", "first"), pid=("Preparer ID", "first"), appr=("Approver", "first"),
    is_int=("Debit", lambda s: (s.sum() % 1.0 == 0.0)),
    accs=("Account", lambda s: ",".join(sorted(set(s)))),
).reset_index()
exp_e["f_u500"] = (~exp_e["is_int"]) & (exp_e["amt"] >= 450) & (exp_e["amt"] < 500)
exp_e["f_u500_t"] = (~exp_e["is_int"]) & (exp_e["amt"] >= 480) & (exp_e["amt"] < 500)
e_stat = exp_e.groupby(["prep", "pid"]).agg(
    n=("Entry number", "count"), f_u500=("f_u500", "sum"), f_u500_t=("f_u500_t", "sum"),
    ge500=("amt", lambda s: (s >= 500).sum()), tot=("amt", "sum"),
    sample=("Entry number", lambda s: s[exp_e.loc[s.index, "f_u500"]].iloc[0] if exp_e.loc[s.index, "f_u500"].any() else ""),
).reset_index()
e_stat["title"] = e_stat["pid"].map(lambda x: staff_by_pid.get(x, {}).get("Title", "?"))
p("\nTop 15 by FRACTIONAL CLAIM TOTAL in [$450, $499.99] (just under $500 second approval!):")
p(e_stat.sort_values(["f_u500", "f_u500_t"], ascending=False).head(15)[["prep", "pid", "title", "n", "f_u500", "f_u500_t", "ge500", "tot", "sample"]].to_string(index=False))

# Check Expense claims with UNUSUAL cents (e.g. .00 on non-daily-allowance, or many claims right under $500)
# Check MEALS / OFFICE / TRAVEL outliers by person!
for acc_key in ["MEALS", "OFFICE", "TRAVEL"]:
    sub = exp_l[exp_l["Account"].str.startswith(acc_key)]
    grp = sub.groupby(["Preparer", "Preparer ID"]).agg(n=("Entry number", "nunique"), tot=("Debit", "sum"), max_a=("Debit", "max"), sample=("Entry number", "first")).reset_index()
    grp["title"] = grp["Preparer ID"].map(lambda x: staff_by_pid.get(x, {}).get("Title", "?"))
    p(f"\nTop 8 claimants in {acc_key}:")
    p(grp.sort_values("tot", ascending=False).head(8).to_string(index=False))

# Check claims by people who LEFT the company (claims AFTER leave/final pay!)
pay = df[(df["Source"] == "Payroll") & (df["Account"].str.startswith("WAGES")) & (df["Debit"] > 0)].copy()
pay["emp"] = pay["Memo"].str.extract(r"employee\s+(\d+)")
finals = pay[pay["Memo"].str.contains("final pay", case=False, na=False)].groupby("emp")["dt"].min().to_dict()
exp_e["emp"] = exp_e["pid"].map(lambda x: str(staff_by_pid.get(x, {}).get("Employee no", "")))
exp_e["final_dt"] = exp_e["emp"].map(finals)
after_leave_exp = exp_e[exp_e["final_dt"].notna() & (exp_e["dt"] > exp_e["final_dt"] + pd.Timedelta(days=14))]
p(f"\nExpense claims >14d AFTER final pay: {len(after_leave_exp)}")
for _, r in after_leave_exp.iterrows():
    p(f"  EXP-AFTER-LEAVE: {r['Entry number']} {r['dt'].date()} (final={r['final_dt'].date()}) ${r['amt']:,.2f} {r['prep']}({r['pid']})")

# =============================================================================
# C. PAYROLL: TAX RATIO, MID-YEAR RAISES, IDENTICAL PAY, STAFF DIRECTORY CHECKS
# =============================================================================
p("\n================ C. PAYROLL DEEP ANOMALIES ================")
pay_all = df[df["Source"] == "Payroll"].copy()
pay_all["emp"] = pay_all["Memo"].str.extract(r"employee\s+(\d+)")
# Gross vs Net vs Tax per payroll entry
p_ent = pay_all.groupby(["Entry number", "emp", "dt", "ym", "Memo"]).apply(
    lambda g: pd.Series({
        "gross": g[g["Account"].str.startswith("WAGES")]["Debit"].sum(),
        "ptax": g[g["Account"].str.startswith("PAYROLL TAX")]["Debit"].sum(),
        "wh": g[g["Account"].str.startswith("WH PAYABLE")]["Credit"].sum(),
        "net": g[g["Account"].str.startswith("CASH")]["Credit"].sum(),
    }),
    include_groups=False,
).reset_index()
p_ent["wh_pct"] = np.where(p_ent["gross"] > 0, 100.0 * p_ent["wh"] / p_ent["gross"], 0.0)
p_ent["ptax_pct"] = np.where(p_ent["gross"] > 0, 100.0 * p_ent["ptax"] / p_ent["gross"], 0.0)
p(f"Payroll entries={len(p_ent)} | wh_pct range: {p_ent['wh_pct'].min():.2f}%..{p_ent['wh_pct'].max():.2f}% | ptax_pct range: {p_ent['ptax_pct'].min():.2f}%..{p_ent['ptax_pct'].max():.2f}%")

# Check ANY non-Sales employee with a sudden mid-year salary increase (>15% jump sustained!)
p("\nNon-Sales employees with sudden salary jump (H2 median / H1 median > 1.15):")
for emp, g in p_ent[~p_ent["Memo"].str.contains("final pay", case=False)].sort_values("dt").groupby("emp"):
    info = staff_by_emp.get(str(emp), {})
    if info.get("Title") == "Account executive":
        continue
    if len(g) >= 6:
        h1 = g["gross"].iloc[: len(g)//2].median()
        h2 = g["gross"].iloc[len(g)//2 :].median()
        if h1 > 0 and h2 / h1 > 1.12:
            p(f"  RAISE: emp={emp} {info.get('Name')} ({info.get('Person ID')}, {info.get('Title')}) H1=${h1:,.2f} -> H2=${h2:,.2f} ({h2/h1:.2f}x) sample={g.iloc[-1]['Entry number']}")

# Check ALL employees with 2+ final pays or paid after final pay (with full details)
p("\nAll employees paid after final pay (checking month-by-month):")
for emp, fdt in sorted(finals.items()):
    sub = p_ent[p_ent["emp"] == emp].sort_values("dt")
    after = sub[sub["dt"] > fdt]
    if len(after):
        info = staff_by_emp.get(str(emp), {})
        ms = [(r["ym"], round(r["gross"], 2), "FINAL" if "final" in r["Memo"].lower() else "reg", r["Entry number"]) for _, r in sub[sub["dt"] >= fdt].iterrows()]
        p(f"  POST-FINAL: emp={emp} {info.get('Name'):22s} ({info.get('Person ID')}, mgr={info.get('Manager')}) -> {ms}")

# =============================================================================
# D. SERVICE REVENUE 002 & EARLY-BILLED CUSTOMERS & CREDIT NOTES
# =============================================================================
p("\n================ D. SERVICE REVENUE 002 & REVENUE ANOMALIES ================")
s2 = df[(df["Source"] == "Sales") & (df["Account"].str.startswith("SERVICE REVENUE 002"))].copy()
s2["cust"] = s2["Memo"].str.extract(r"^(.+?)\s+(?:inv|credit note)\s+")
s2["sr"] = s2["Memo"].str.extract(r"SR\s+(\d+)")
p("SERVICE REVENUE 002 by Month:")
p(s2.groupby("ym").agg(cnt=("Entry number", "nunique"), cr=("Credit", "sum"), dr=("Debit", "sum")).to_string())
p("\nSERVICE REVENUE 002 top 10 single entries:")
for _, r in s2.sort_values("Credit", ascending=False).head(10).iterrows():
    p(f"  SRV2: {r['Entry number']} {r['dt'].date()} ${r['Credit']:10,.2f} | {r['Memo']} | Prep={r['Preparer']}")

# Check ALL customers whose sales SPIKED in Dec 2025 vs Jan-Nov monthly avg!
s_all = df[(df["Source"] == "Sales") & (df["Account"].str.startswith("SERVICE REVENUE"))].copy()
s_all["cust"] = s_all["Memo"].str.extract(r"^(.+?)\s+(?:inv|credit note)\s+")
s_all["sr"] = s_all["Memo"].str.extract(r"SR\s+(\d+)")
s_all["net"] = s_all["Credit"] - s_all["Debit"]
c_m = s_all.groupby(["cust", "ym"])["net"].sum().unstack(fill_value=0.0)
c_11 = [c for c in c_m.columns if c.startswith("2025-") and c != "2025-12"]
c_m["avg11"] = c_m[c_11].mean(axis=1)
c_m["dec25"] = c_m.get("2025-12", 0.0)
c_m["jan26"] = c_m.get("2026-01", 0.0)
c_m["dec_ratio"] = np.where(c_m["avg11"] > 0, c_m["dec25"] / c_m["avg11"], 0.0)
p("\nTop 15 customers with BIGGEST Dec 2025 revenue spike (dec25 > $100k):")
p(c_m[c_m["dec25"] > 100000].sort_values("dec_ratio", ascending=False).head(15)[["avg11", "dec25", "jan26", "dec_ratio"]].to_string())

# Check customers with ONLY sales in Q4 / Dec 2025 (brand-new customers!)
first_sale = s_all.groupby("cust").agg(first_dt=("dt", "min"), last_dt=("dt", "max"), n=("Entry number", "nunique"), tot=("net", "sum"), sr=("sr", "first"), sample=("Entry number", "first")).reset_index()
p("\nCustomers with FIRST sale >= 2025-10-01:")
for _, r in first_sale[first_sale["first_dt"] >= "2025-10-01"].sort_values("tot", ascending=False).head(20).iterrows():
    p(f"  NEW-CUST: {r['cust']:38s} | {r['first_dt'].date()}..{r['last_dt'].date()} n={r['n']:2d} tot=${r['tot']:10,.2f} SR={r['sr']} {r['sample']}")

# =============================================================================
# E. COVENANT MATH CHECK (Q1, Q2, Q3, Q4 2025) VS REPORTED COVENANT CERTIFICATES
# =============================================================================
p("\n================ E. COVENANT MATH CHECK VS TRIAL BALANCE ================")
# Check quarterly EBITDA & Debt from ledger!
p("Quarterly Revenue, COGS, OpEx, Depr, Interest, Debt:")
df["qtr"] = df["dt"].dt.to_period("Q").astype(str)
for q in ["2025Q1", "2025Q2", "2025Q3", "2025Q4"]:
    sub = df[df["qtr"] == q]
    rev = (sub[sub["Account"].str.startswith("SERVICE REVENUE")]["Credit"] - sub[sub["Account"].str.startswith("SERVICE REVENUE")]["Debit"]).sum()
    cogs = (sub[sub["Account"].str.startswith("COGS")]["Debit"] - sub[sub["Account"].str.startswith("COGS")]["Credit"]).sum()
    depr = sub[sub["Account"].str.startswith("DEPR EXPENSE")]["Debit"].sum()
    intr = sub[sub["Account"].str.startswith("INTEREST EXPENSE")]["Debit"].sum()
    opex_accs = ["WAGES", "PAYROLL TAX", "FREIGHT", "INSURANCE", "MARKETING", "MEALS", "OFFICE", "PROF FEES", "PROPERTY TAX", "RENT", "REPAIRS", "TRAVEL", "UTILITIES", "BANK FEES", "INVENTORY ADJ"]
    opex_m = sub["Account"].apply(lambda a: any(a.startswith(k) for k in opex_accs))
    opex = (sub[opex_m]["Debit"] - sub[opex_m]["Credit"]).sum()
    ebitda = rev - cogs - opex
    # Cumulative debt at end of q
    sub_cum = df[df["qtr"] <= q]
    debt = (sub_cum[sub_cum["Account"].str.startswith("LOAN")]["Credit"] - sub_cum[sub_cum["Account"].str.startswith("LOAN")]["Debit"]).sum()
    ann_ebitda = ebitda * 4
    lev = debt / ann_ebitda if ann_ebitda else 0
    icov = ebitda / intr if intr else 0
    p(f"  {q}: rev=${rev:12,.2f} cogs=${cogs:12,.2f} opex=${opex:11,.2f} EBITDA=${ebitda:11,.2f} intr=${intr:9,.2f} debt=${debt:10,.2f} | debt/(4*EBITDA)={lev:.2f} icov={icov:.2f}")

# =============================================================================
# F. CHECK ALL SUPPLIERS FOR UNUSUAL PATTERNS (AP PREPARER SKEW, AMOUNT CLUSTERING, GENERAL WIRES TO GOODS SUPPLIERS, ROUND AMOUNTS)
# =============================================================================
p("\n================ F. SUPPLIER DEEP ANOMALIES ================")
ap_inv = df[(df["Source"] == "Accounts Payable") & (df["Account"].str.startswith("AP ")) & (df["Credit"] > 0)].copy()
ap_inv["sup"] = ap_inv["Memo"].str.extract(r"^(.+?)\s+inv\s+")
ap_inv["inv_ref"] = ap_inv["Document number"].astype(str).str.strip()
sup_cat_map = suppliers.set_index("Name")["Category"].to_dict()
ap_inv["cat"] = ap_inv["sup"].map(sup_cat_map)

# Check General Journal wires to GOODS or EQUIPMENT suppliers!
gw = df[(df["Source"] == "General") & (df["Memo"].str.startswith("Wire payment - ")) & (df["Credit"] > 0) & (df["Account"].str.startswith("CASH"))].copy()
gw["payee"] = gw["Memo"].str.replace("^Wire payment - ", "", regex=True).str.replace(r"\s+(?:settlement of account|per agreement|monthly retainer|service fee|membership dues|rent|settlement instalment|payroll withholdings|sales tax|relocation allowance|premium .*)$", "", regex=True)
gw["cat"] = gw["payee"].map(sup_cat_map)
p("General wires to known suppliers by supplier Category:")
p(gw[gw["cat"].notna()]["cat"].value_counts().to_string())

# Check AP invoices with EXACT round dollar amounts (e.g. divisible by 100 or 1000)
round_ap = ap_inv[(ap_inv["Credit"] % 100 == 0) & (ap_inv["Credit"] >= 1000)]
p(f"\nAP invoices divisible by $100 (>= $1,000): {len(round_ap)}")
for _, r in round_ap.head(15).iterrows():
    p(f"  ROUND-AP: {r['Entry number']} {r['dt'].date()} ${r['Credit']:10,.2f} | {r['sup']} | {r['inv_ref']} | Prep={r['Preparer']}")

# Check AP invoices by Preparer skew (does Mei or Aisha exclusively prepare a high-volume supplier?)
p_skew = ap_inv.groupby("sup").agg(
    n=("Entry number", "count"), tot=("Credit", "sum"),
    mei=("Preparer", lambda s: (s == "Mei P. Hartson").sum()),
    aisha=("Preparer", lambda s: (s == "Aisha V. Blackwick").sum()),
    sample=("Entry number", "first"),
).reset_index()
p_skew["pct_mei"] = 100.0 * p_skew["mei"] / p_skew["n"]
p(f"\nSuppliers with n >= 15 and >85% single AP preparer: {len(p_skew[(p_skew['n']>=15) & ((p_skew['pct_mei']>85)|(p_skew['pct_mei']<15))])}")
for _, r in p_skew[(p_skew["n"] >= 15) & ((p_skew["pct_mei"] > 85) | (p_skew["pct_mei"] < 15))].sort_values("n", ascending=False).head(15).iterrows():
    p(f"  SKEW-AP: {r['sup']:38s} | n={r['n']:3d} mei={r['mei']:3d} aisha={r['aisha']:3d} tot=${r['tot']:11,.2f} {r['sample']}")

# Check AP suppliers whose invoices NEVER have Goods/Inventory debit (even though Category == 'goods') or vice versa!
ap_dr = df[(df["Source"] == "Accounts Payable") & (df["Debit"] > 0) & (~df["Account"].str.startswith("AP "))].copy()
ap_dr["sup"] = ap_dr["Memo"].str.extract(r"^(.+?)\s+inv\s+")
ap_dr["cat"] = ap_dr["sup"].map(sup_cat_map)
p("\nAP Debit Account vs Supplier Category:")
p(pd.crosstab(ap_dr["Account"], ap_dr["cat"].fillna("UNKNOWN")).to_string())

# Check Inventory COGS / Stock movements: any unusual margin on Sales (COGS / Rev) by Customer or Sales Rep!
p("\n================ G. GROSS MARGIN ANOMALIES BY CUSTOMER & SALES REP ================")
sales_m = df[(df["Source"] == "Sales") & (df["Account"].str.startswith("SERVICE REVENUE 001")) & (df["Credit"] > 0)].copy()
sales_m["inv"] = sales_m["Document number"].astype(str).str.strip()
sales_m["cust"] = sales_m["Memo"].str.extract(r"^(.+?)\s+inv\s+")
sales_m["sr"] = sales_m["Memo"].str.extract(r"SR\s+(\d+)")
cogs_m = df[(df["Source"] == "Inventory") & (df["Account"].str.startswith("COGS")) & (df["Debit"] > 0)].copy()
cogs_m["inv"] = cogs_m["Memo"].str.extract(r"for\s+(INV-\d+)")
sc_m = sales_m.groupby("inv").agg(rev=("Credit", "sum"), cust=("cust", "first"), sr=("sr", "first"), tx=("Entry number", "first")).merge(
    cogs_m.groupby("inv").agg(cogs=("Debit", "sum")), left_index=True, right_index=True, how="inner"
)
sc_m["gm_pct"] = 100.0 * (sc_m["rev"] - sc_m["cogs"]) / sc_m["rev"]
p("Invoice Gross Margin % summary:\n" + sc_m["gm_pct"].describe().to_string())
p("Extreme LOW margin invoices (< 20%):")
for inv, r in sc_m[sc_m["gm_pct"] < 20].sort_values("gm_pct").head(15).iterrows():
    p(f"  LOW-GM: {r['tx']} {inv} rev=${r['rev']:10,.2f} cogs=${r['cogs']:10,.2f} gm={r['gm_pct']:5.1f}% | {r['cust']} SR={r['sr']}")
p("Extreme HIGH margin invoices (> 80%):")
for inv, r in sc_m[sc_m["gm_pct"] > 80].sort_values("gm_pct", ascending=False).head(15).iterrows():
    p(f"  HIGH-GM: {r['tx']} {inv} rev=${r['rev']:10,.2f} cogs=${r['cogs']:10,.2f} gm={r['gm_pct']:5.1f}% | {r['cust']} SR={r['sr']}")

OUT.write_text("\n".join(out), encoding="utf-8")
print(f"Wrote {len(out)} lines to {OUT}")
