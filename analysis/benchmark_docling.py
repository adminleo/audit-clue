"""
Docling Document Extraction Performance Benchmark
Tests IBM Docling once across the real Audit Clue documents:
  - All 18 PDFs in training/records.zip
  - Sample/all HTML files in training/records.zip (comparing Docling vs BeautifulSoup/lxml!)
  - The worked-example supplier invoice PDF from docs/field-guide-examples/
Reports cold-start time, per-doc latency (mean/median/p95/min/max), throughput, memory,
output sizes, and extraction fidelity (tables, person IDs p-XXXXX, monetary values).
"""

from __future__ import annotations

import json
import os
import re
import statistics
import tempfile
import time
import zipfile
from pathlib import Path

# Guard against stale HF_HOME / HUGGINGFACE_HUB_CACHE pointing to unmounted drive (e.g. D:\)
for _env_key in ("HF_HOME", "HUGGINGFACE_HUB_CACHE", "TORCH_HOME", "RAPIDOCR_CACHE_DIR"):
    _val = os.environ.get(_env_key, "")
    if _val and not Path(Path(_val).drive + "\\").exists():
        os.environ.pop(_env_key, None)
os.environ.setdefault("HF_HOME", str(Path.home() / ".cache" / "huggingface"))
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

import psutil
from bs4 import BeautifulSoup

from _paths import REPO_ROOT as ROOT, get_data_dir, get_cache_dir
ZIP_PATH = get_data_dir() / "records.zip"
EXAMPLE_PDF = ROOT / "docs" / "field-guide-examples" / "1-supplier-owned-by-an-employee" / "02-supplier-invoice.pdf"
OUT_DIR = ROOT / "analysis"
EXTRACTED_DIR = OUT_DIR / "docling_extracted"
EXTRACTED_DIR.mkdir(parents=True, exist_ok=True)


def rss_mb() -> float:
    return psutil.Process(os.getpid()).memory_info().rss / (1024 * 1024)


def percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    k = (len(s) - 1) * (p / 100.0)
    f = int(k)
    c = min(f + 1, len(s) - 1)
    return s[f] + (s[c] - s[f]) * (k - f)


def summarize_times(times: list[float]) -> dict:
    if not times:
        return {}
    return {
        "count": len(times),
        "total_s": round(sum(times), 3),
        "mean_s": round(statistics.mean(times), 3),
        "median_s": round(statistics.median(times), 3),
        "p95_s": round(percentile(times, 95), 3),
        "min_s": round(min(times), 3),
        "max_s": round(max(times), 3),
        "docs_per_sec": round(len(times) / sum(times), 2) if sum(times) > 0 else 0.0,
    }


def main():
    mem_start = rss_mb()

    # 1. Measure Docling import + DocumentConverter initialization
    t_imp0 = time.perf_counter()
    from docling.document_converter import DocumentConverter, PdfFormatOption
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions
    t_import = time.perf_counter() - t_imp0

    t_init0 = time.perf_counter()
    # Default Docling converter (standard PDF pipeline)
    converter_default = DocumentConverter()
    t_init_default = time.perf_counter() - t_init0

    # Also prepare a fast no-OCR converter for native digital PDFs (to compare!)
    fast_opts = PdfPipelineOptions()
    fast_opts.do_ocr = False
    fast_opts.do_table_structure = True
    converter_fast = DocumentConverter(
        format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=fast_opts)}
    )

    mem_after_init = rss_mb()
    print(f"Docling import: {t_import:.2f}s | Converter init: {t_init_default:.2f}s | RSS: {mem_start:.0f} -> {mem_after_init:.0f} MB")

    # Extract zip into temp dir for clean file-based benchmarking
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        with zipfile.ZipFile(ZIP_PATH) as z:
            z.extractall(tmp_path)

        pdf_files = sorted(tmp_path.rglob("*.pdf"))
        html_files = sorted(tmp_path.rglob("*.html"))
        # Include worked example invoice PDF as well
        all_pdfs = [(p.relative_to(tmp_path).as_posix(), p) for p in pdf_files]
        if EXAMPLE_PDF.exists():
            all_pdfs.append(("example/02-supplier-invoice.pdf", EXAMPLE_PDF))

        # ------------------------------------------------------------------
        # BENCHMARK A: Docling (default pipeline) on ALL PDFs (18 + 1 example)
        # ------------------------------------------------------------------
        print(f"\n[Benchmark A] Docling (default pipeline) on {len(all_pdfs)} PDFs ...")
        pdf_default_results = []
        peak_rss = mem_after_init
        for idx, (rel_name, fpath) in enumerate(all_pdfs):
            t0 = time.perf_counter()
            res = converter_default.convert(str(fpath))
            md = res.document.export_to_markdown()
            dt = time.perf_counter() - t0
            mem_now = rss_mb()
            peak_rss = max(peak_rss, mem_now)

            pages = len(res.document.pages) if hasattr(res.document, "pages") else 1
            tables = len(res.document.tables) if hasattr(res.document, "tables") else 0
            person_ids = sorted(set(re.findall(r"p-\d{5}", md)))
            amounts = re.findall(r"(?:\$|USD\s*)\d[\d,]*(?:\.\d{2})?", md)

            # Save markdown output for inspection
            safe_name = rel_name.replace("/", "__").replace(".pdf", ".md")
            (EXTRACTED_DIR / safe_name).write_text(md, encoding="utf-8")

            pdf_default_results.append({
                "file": rel_name,
                "size_bytes": fpath.stat().st_size,
                "pages": pages,
                "tables_detected": tables,
                "elapsed_s": round(dt, 3),
                "md_chars": len(md),
                "person_ids_found": person_ids,
                "money_mentions": len(amounts),
                "is_cold_first_doc": idx == 0,
            })
            print(f"  [{idx+1:2d}/{len(all_pdfs)}] {rel_name:42s} | {dt:5.2f}s | {pages}p | {tables} tbl | {len(md):5d} chars")

        # ------------------------------------------------------------------
        # BENCHMARK B: Docling (do_ocr=False, table_structure=True) on same PDFs
        # ------------------------------------------------------------------
        print(f"\n[Benchmark B] Docling (fast native-PDF: do_ocr=False) on {len(all_pdfs)} PDFs ...")
        pdf_fast_results = []
        for idx, (rel_name, fpath) in enumerate(all_pdfs):
            t0 = time.perf_counter()
            res = converter_fast.convert(str(fpath))
            md = res.document.export_to_markdown()
            dt = time.perf_counter() - t0
            peak_rss = max(peak_rss, rss_mb())
            tables = len(res.document.tables) if hasattr(res.document, "tables") else 0
            pdf_fast_results.append({
                "file": rel_name,
                "elapsed_s": round(dt, 3),
                "tables_detected": tables,
                "md_chars": len(md),
            })

        # ------------------------------------------------------------------
        # BENCHMARK C: Docling vs BeautifulSoup/lxml on ALL 34 HTML files
        # ------------------------------------------------------------------
        print(f"\n[Benchmark C] Docling vs BeautifulSoup/lxml on {len(html_files)} HTML files ...")
        html_docling_times = []
        html_docling_chars = []
        html_bs4_times = []
        html_bs4_chars = []
        for idx, fpath in enumerate(html_files):
            rel_name = fpath.relative_to(tmp_path).as_posix()
            # Docling
            t0 = time.perf_counter()
            res = converter_default.convert(str(fpath))
            md = res.document.export_to_markdown()
            html_docling_times.append(time.perf_counter() - t0)
            html_docling_chars.append(len(md))
            if idx < 3:
                safe_name = rel_name.replace("/", "__").replace(".html", ".md")
                (EXTRACTED_DIR / safe_name).write_text(md, encoding="utf-8")

            # BeautifulSoup/lxml
            t1 = time.perf_counter()
            raw = fpath.read_text(encoding="utf-8", errors="replace")
            soup = BeautifulSoup(raw, "lxml")
            for tag in soup(["style", "script", "svg"]):
                tag.decompose()
            txt = soup.get_text("\n", strip=True)
            html_bs4_times.append(time.perf_counter() - t1)
            html_bs4_chars.append(len(txt))

        peak_rss = max(peak_rss, rss_mb())

        # Compute warm (excluding first doc) vs all PDF stats
        default_all_times = [r["elapsed_s"] for r in pdf_default_results]
        default_warm_times = [r["elapsed_s"] for r in pdf_default_results[1:]]
        fast_all_times = [r["elapsed_s"] for r in pdf_fast_results]
        fast_warm_times = [r["elapsed_s"] for r in pdf_fast_results[1:]]
        total_pages = sum(r["pages"] for r in pdf_default_results)

        report = {
            "environment": {
                "rss_start_mb": round(mem_start, 1),
                "rss_after_init_mb": round(mem_after_init, 1),
                "rss_peak_mb": round(peak_rss, 1),
                "import_s": round(t_import, 3),
                "converter_init_s": round(t_init_default, 3),
            },
            "pdf_default": {
                "all": summarize_times(default_all_times),
                "warm_excl_first": summarize_times(default_warm_times),
                "cold_first_doc_s": default_all_times[0] if default_all_times else 0.0,
                "total_pages": total_pages,
                "pages_per_sec_warm": round((total_pages - pdf_default_results[0]["pages"]) / sum(default_warm_times), 2) if sum(default_warm_times) > 0 else 0.0,
                "total_tables_detected": sum(r["tables_detected"] for r in pdf_default_results),
                "per_file": pdf_default_results,
            },
            "pdf_fast_no_ocr": {
                "all": summarize_times(fast_all_times),
                "warm_excl_first": summarize_times(fast_warm_times),
                "total_tables_detected": sum(r["tables_detected"] for r in pdf_fast_results),
                "avg_md_chars_ratio_vs_default": round(
                    sum(r["md_chars"] for r in pdf_fast_results) / max(1, sum(r["md_chars"] for r in pdf_default_results)),
                    4,
                ),
            },
            "html_comparison": {
                "docling": summarize_times(html_docling_times),
                "beautifulsoup_lxml": summarize_times(html_bs4_times),
                "bs4_speedup_x": round(sum(html_docling_times) / max(1e-9, sum(html_bs4_times)), 1),
                "docling_avg_chars": round(statistics.mean(html_docling_chars), 1),
                "bs4_avg_chars": round(statistics.mean(html_bs4_chars), 1),
            },
        }

        with open(OUT_DIR / "docling_benchmark.json", "w", encoding="utf-8") as f:
            json.dump(report, f, indent=2)

        print("\n=== BENCHMARK SUMMARY ===")
        print(json.dumps({k: v for k, v in report.items() if k != "pdf_default"} | {
            "pdf_default": {k: v for k, v in report["pdf_default"].items() if k != "per_file"}
        }, indent=2))


if __name__ == "__main__":
    main()
