import json
import sys
from pathlib import Path

from _paths import REPO_ROOT as ROOT, get_data_dir, get_cache_dir
KEYS = (
    "incentive", "bonus", "correspondence", "change_history", "registry",
    "goods_receipt", "approval", "purchase_order", "sales_order", "dispatch",
    "contract", "vendor_master", "customer_master", "payee_setup", "account_holder",
    "journal_voucher", "claim_form", "expense_receipt", "personnel_file", "timesheet",
)

txs = sys.argv[1:]
for t in txs:
    j = json.loads((get_cache_dir() / "tx" / f"{t}.json").read_text(encoding="utf-8"))
    print("=" * 80)
    print(f"TX {t} | docs={len(j.get('documents', []))}")
    for d in j.get("documents", []):
        fn = d["filename"]
        did = d["document_id"]
        if any(k in fn for k in KEYS):
            p = get_cache_dir() / "extracted" / f"{did}__{fn}.txt"
            txt = p.read_text(encoding="utf-8", errors="replace") if p.exists() else "(missing)"
            lines = [
                l.strip() for l in txt.splitlines()
                if l.strip() and "Synthetic challenge" not in l and "Registrar of Companies" not in l
                and l.strip() not in ("Anron Manufacturing, Inc.", "7751 Birch Road", "Wexcombe", "REG-13394393")
            ]
            print(f"--- {did} | {fn} ---")
            print("\n".join(lines[:45]))
