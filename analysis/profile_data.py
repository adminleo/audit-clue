import zipfile
import gzip
import csv
import collections
from pathlib import Path

from _paths import REPO_ROOT as ROOT, get_data_dir, get_cache_dir
ZIP_PATH = get_data_dir() / "records.zip"
LEDGER_PATH = get_data_dir() / "ledger.csv.gz"

print("=== records.zip ===")
with zipfile.ZipFile(ZIP_PATH) as z:
    names = z.namelist()
    exts = collections.Counter(n.rsplit(".", 1)[-1].lower() if "." in n else "" for n in names)
    dirs = collections.Counter(n.split("/")[0] if "/" in n else "(root)" for n in names)
    print(f"Total files: {len(names)}")
    print("Extensions:", dict(exts))
    print("Top folders:", dict(dirs))
    print("\n--- All CSV files ---")
    for n in sorted(names):
        if n.endswith(".csv"):
            data = z.read(n).decode("utf-8", errors="replace")
            lines = data.splitlines()
            head = lines[0][:120] if lines else ""
            print(f"  {n}: {len(lines)} lines | {head}")
    print("\n--- All PDF files ---")
    for n in sorted(names):
        if n.endswith(".pdf"):
            info = z.getinfo(n)
            print(f"  {n}: {info.file_size:,} bytes")
    print("\n--- All HTML files ---")
    html_files = [n for n in sorted(names) if n.endswith(".html")]
    print(f"  Count: {len(html_files)} | sample: {html_files[:10]}")

print("\n=== ledger.csv.gz ===")
with gzip.open(LEDGER_PATH, "rt", encoding="utf-8") as f:
    r = csv.DictReader(f)
    print("Columns:", r.fieldnames)
    rows = 0
    entries = set()
    sources = collections.Counter()
    statuses = collections.Counter()
    preparers = collections.Counter()
    approvers = collections.Counter()
    accounts = collections.Counter()
    months = collections.Counter()
    self_approved = 0
    total_debit = 0.0
    total_credit = 0.0
    for row in r:
        rows += 1
        entries.add(row["Entry number"])
        sources[row["Source"]] += 1
        statuses[row["Status"]] += 1
        preparers[f"{row['Preparer']} ({row['Preparer ID']})"] += 1
        approvers[f"{row['Approver']} ({row['Approver ID']})"] += 1
        accounts[row["Account"]] += 1
        d = row["Posting date"]
        if len(d) >= 10:
            months[d[6:10] + "-" + d[:2]] += 1
        if row["Preparer ID"] and row["Preparer ID"] == row["Approver ID"]:
            self_approved += 1
        if row["Debit"]:
            total_debit += float(row["Debit"])
        if row["Credit"]:
            total_credit += float(row["Credit"])

    print(f"Total lines: {rows:,} | Unique entries: {len(entries):,}")
    print(f"Total Debit: {total_debit:,.2f} | Total Credit: {total_credit:,.2f} | Diff: {total_debit - total_credit:,.2f}")
    print("Sources:", dict(sources))
    print("Statuses:", dict(statuses))
    print(f"Unique preparers: {len(preparers)} | Unique approvers: {len(approvers)}")
    print(f"Self-approved lines (Preparer ID == Approver ID): {self_approved}")
    print(f"Unique accounts: {len(accounts)}")
    print("\nTop 20 accounts:")
    for acc, cnt in accounts.most_common(20):
        print(f"  {cnt:6d}  {acc}")
    print("\nTop 15 preparers:")
    for p, cnt in preparers.most_common(15):
        print(f"  {cnt:6d}  {p}")
    print("\nTop 15 approvers:")
    for p, cnt in approvers.most_common(15):
        print(f"  {cnt:6d}  {p}")
    print("\nMonthly line counts:")
    for m, cnt in sorted(months.items()):
        print(f"  {m}: {cnt:6d}")
