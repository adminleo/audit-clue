"""
Quick baseline: raw text extraction with pypdfium2 on the exact same 19 PDFs
to measure how many Audit Clue PDFs are native text vs scanned images, and compare latency vs Docling.
"""
import json
import re
import statistics
import tempfile
import time
import zipfile
from pathlib import Path
import pypdfium2 as pdfium

from _paths import REPO_ROOT as ROOT, get_data_dir, get_cache_dir
ZIP_PATH = get_data_dir() / "records.zip"
EXAMPLE_PDF = ROOT / "docs" / "field-guide-examples" / "1-supplier-owned-by-an-employee" / "02-supplier-invoice.pdf"
OUT_PATH = ROOT / "analysis" / "pypdfium2_baseline.json"

with tempfile.TemporaryDirectory() as tmp:
    tmp_path = Path(tmp)
    with zipfile.ZipFile(ZIP_PATH) as z:
        z.extractall(tmp_path)
    all_pdfs = [(p.relative_to(tmp_path).as_posix(), p) for p in sorted(tmp_path.rglob("*.pdf"))]
    if EXAMPLE_PDF.exists():
        all_pdfs.append(("example/02-supplier-invoice.pdf", EXAMPLE_PDF))

    rows = []
    times = []
    for rel, fpath in all_pdfs:
        t0 = time.perf_counter()
        pdf = pdfium.PdfDocument(str(fpath))
        n_pages = len(pdf)
        texts = []
        for i in range(n_pages):
            page = pdf[i]
            tp = page.get_textpage()
            texts.append(tp.get_text_range())
            tp.close()
            page.close()
        pdf.close()
        dt = time.perf_counter() - t0
        full_txt = "\n".join(texts)
        times.append(dt)
        rows.append({
            "file": rel,
            "pages": n_pages,
            "elapsed_s": round(dt, 4),
            "chars": len(full_txt),
            "is_text_native": len(full_txt.strip()) > 50,
            "person_ids": sorted(set(re.findall(r"p-\d{5}", full_txt))),
        })

summary = {
    "count": len(rows),
    "text_native_count": sum(1 for r in rows if r["is_text_native"]),
    "scanned_or_empty_count": sum(1 for r in rows if not r["is_text_native"]),
    "total_s": round(sum(times), 4),
    "mean_ms": round(statistics.mean(times) * 1000, 2),
    "median_ms": round(statistics.median(times) * 1000, 2),
    "docs_per_sec": round(len(times) / sum(times), 1),
    "per_file": rows,
}
OUT_PATH.write_text(json.dumps(summary, indent=2), encoding="utf-8")
print(json.dumps({k: v for k, v in summary.items() if k != "per_file"}, indent=2))
