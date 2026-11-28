"""Generate Chart 8: Docling Document Extraction Performance Benchmark."""
import json
from pathlib import Path
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

from _paths import REPO_ROOT as ROOT, get_data_dir, get_cache_dir
OUT_DIR = ROOT / "analysis"
CHART_DIR = OUT_DIR / "charts"

docling_data = json.loads((OUT_DIR / "docling_benchmark.json").read_text(encoding="utf-8"))
raw_data = json.loads((OUT_DIR / "pypdfium2_baseline.json").read_text(encoding="utf-8"))

plt.style.use("ggplot")
plt.rcParams["figure.facecolor"] = "white"
plt.rcParams["axes.facecolor"] = "#f8fafc"
plt.rcParams["figure.dpi"] = 140
plt.rcParams["axes.titleweight"] = "bold"

fig, axes = plt.subplots(1, 3, figsize=(17, 5.4))
fig.suptitle("Docling Document Extraction Performance Benchmark (19 PDFs + 34 HTMLs, CPU)", fontsize=14, fontweight="bold", y=0.98)

# 1. PDF median latency comparison (log scale)
labels_pdf = ["Docling\n(Default + OCR)", "Docling\n(do_ocr=False)", "pypdfium2\n(Raw Text)"]
medians_s = [
    docling_data["pdf_default"]["warm_excl_first"]["median_s"],
    docling_data["pdf_fast_no_ocr"]["warm_excl_first"]["median_s"],
    raw_data["median_ms"] / 1000.0,
]
means_s = [
    docling_data["pdf_default"]["warm_excl_first"]["mean_s"],
    docling_data["pdf_fast_no_ocr"]["warm_excl_first"]["mean_s"],
    raw_data["mean_ms"] / 1000.0,
]
bars1 = axes[0].bar(labels_pdf, medians_s, color=["#e53e3e", "#dd6b20", "#2f855a"], alpha=0.9, width=0.55)
axes[0].set_yscale("log")
axes[0].set_ylim(0.001, 80)
axes[0].set_ylabel("Median Latency per PDF (seconds, log scale)")
axes[0].set_title("PDF Median Latency (Warm, n=18)")
for b, med, mn in zip(bars1, medians_s, means_s):
    lbl = f"{med:.2f}s\n(mean {mn:.2f}s)" if med >= 0.1 else f"{med*1000:.1f}ms\n(mean {mn*1000:.1f}ms)"
    axes[0].text(b.get_x() + b.get_width() / 2, med * 1.25, lbl, ha="center", va="bottom", fontsize=8.5, fontweight="bold")

# 2. Per-PDF warm latency (Default vs Fast No-OCR)
per_def = docling_data["pdf_default"]["per_file"][1:]  # exclude cold 1st doc
# Recompute per-file names sorted by default latency
names = [Path(r["file"]).name for r in per_def]
def_t = [r["elapsed_s"] for r in per_def]
order = np.argsort(def_t)
names_s = [names[i] for i in order]
def_s = [def_t[i] for i in order]
y = np.arange(len(names_s))
axes[1].barh(y, def_s, color="#3182ce", alpha=0.88)
axes[1].axvline(docling_data["pdf_default"]["warm_excl_first"]["median_s"], color="#e53e3e", linestyle="--", linewidth=1.4, label=f"Default median ({docling_data['pdf_default']['warm_excl_first']['median_s']:.1f}s)")
axes[1].axvline(docling_data["pdf_fast_no_ocr"]["warm_excl_first"]["median_s"], color="#dd6b20", linestyle=":", linewidth=1.8, label=f"No-OCR median ({docling_data['pdf_fast_no_ocr']['warm_excl_first']['median_s']:.1f}s)")
axes[1].set_yticks(y)
axes[1].set_yticklabels(names_s, fontsize=7.5)
axes[1].set_xlabel("Seconds (Default Docling)")
axes[1].set_title("Per-File Latency (Warm PDFs, Default Pipeline)")
axes[1].legend(fontsize=7.5, loc="lower right")

# 3. HTML throughput comparison (34 HTML files)
html_labels = ["Docling\n(HTML → Markdown)", "BeautifulSoup\n+ lxml (Text)"]
html_dps = [
    docling_data["html_comparison"]["docling"]["docs_per_sec"],
    docling_data["html_comparison"]["beautifulsoup_lxml"]["docs_per_sec"],
]
html_ms = [
    docling_data["html_comparison"]["docling"]["mean_s"] * 1000,
    docling_data["html_comparison"]["beautifulsoup_lxml"]["mean_s"] * 1000,
]
bars3 = axes[2].bar(html_labels, html_dps, color=["#805ad5", "#319795"], alpha=0.9, width=0.5)
axes[2].set_ylim(0, max(html_dps) * 1.25)
axes[2].set_ylabel("Throughput (docs / sec)")
axes[2].set_title("HTML Throughput (n=34 records.zip HTMLs)")
for b, dps, ms in zip(bars3, html_dps, html_ms):
    axes[2].text(b.get_x() + b.get_width() / 2, dps + 3, f"{dps:.1f} docs/s\n({ms:.1f} ms/doc)", ha="center", va="bottom", fontsize=9, fontweight="bold")

plt.tight_layout(rect=[0, 0, 1, 0.94])
fig.savefig(CHART_DIR / "08_docling_performance.png")
plt.close(fig)
print("Saved 08_docling_performance.png")
