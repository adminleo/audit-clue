"""
Persistent local HTTP sidecar for tiered Audit Clue document extraction using IBM Docling.

Architecture (grounded in Practice dataset benchmarks: 19 PDFs + 34 HTMLs on CPU):
  - Keeps Docling DocumentConverter pipelines warm in memory (avoids ~5.4s import + ~1.6GB reload per call).
  - Routes by content type & native PDF text layer:
      * text/csv         -> instant native CSV + Audit Clue metadata header parser (<1 ms)
      * text/html        -> fast BeautifulSoup/lxml (~8 ms) or Docling HTML->Markdown (~37 ms)
      * application/pdf  -> checks native text layer with pypdfium2 (~3 ms):
          - "raw"          -> pypdfium2 text only (~3 ms/PDF)
          - "docling_fast" -> Docling with do_ocr=False, do_table_structure=True (~4.4 s/PDF, 4x faster, 100% fidelity)
          - "docling_ocr"  -> Docling with do_ocr=True for scanned PDFs (~14.6 s/PDF)
          - "auto"         -> docling_fast when PDF has native text (>=40 chars), else docling_ocr
      * image/*          -> Docling with do_ocr=True for JPEG/PNG receipts

Security:
  - Binds to 127.0.0.1 only by default.
  - Enforces path containment within DOCLING_ALLOWED_ROOT (defaults to repository root).
  - Enforces request body size limit (1 MiB).
"""

from __future__ import annotations

import csv
import io
import json
import os
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

# Guard against stale HF_HOME / cache env vars pointing to unmounted drives (e.g. D:\ on Windows).
for _env_key in ("HF_HOME", "HUGGINGFACE_HUB_CACHE", "TORCH_HOME"):
    _val = os.environ.get(_env_key, "")
    if _val:
        _drive = Path(_val).drive
        if _drive and not Path(_drive + "\\").exists():
            os.environ.pop(_env_key, None)
os.environ.setdefault("HF_HOME", str(Path.home() / ".cache" / "huggingface"))
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

from bs4 import BeautifulSoup
import pypdfium2 as pdfium

REPO_ROOT = Path(__file__).resolve().parents[2]
ALLOWED_ROOT = Path(os.environ.get("DOCLING_ALLOWED_ROOT", str(REPO_ROOT))).resolve()
MAX_BODY_BYTES = 1024 * 1024

PERSON_RE = re.compile(r"\bp-\d{5}\b")
ACCOUNT_RE = re.compile(r"\bACCT-\d+\b")
TX_RE = re.compile(r"\bGJ-\d{4}-\d{7}\b")

_CONVERTER_LOCK = threading.Lock()
_CONVERTERS: dict[str, Any] = {}


def _get_converter(with_ocr: bool) -> Any:
    key = "ocr" if with_ocr else "fast"
    with _CONVERTER_LOCK:
        if key not in _CONVERTERS:
            from docling.datamodel.base_models import InputFormat
            from docling.datamodel.pipeline_options import PdfPipelineOptions
            from docling.document_converter import DocumentConverter, PdfFormatOption

            if with_ocr:
                _CONVERTERS[key] = DocumentConverter()
            else:
                opts = PdfPipelineOptions()
                opts.do_ocr = False
                opts.do_table_structure = True
                _CONVERTERS[key] = DocumentConverter(
                    format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=opts)}
                )
        return _CONVERTERS[key]


def resolve_safe_path(raw_path: str, allowed_root: Path | None = None) -> Path:
    """Resolve a path and verify it stays strictly within allowed_root."""
    root = (allowed_root or ALLOWED_ROOT).resolve()
    candidate = Path(raw_path)
    if not candidate.is_absolute():
        candidate = root / candidate
    resolved = candidate.resolve()
    if resolved != root and not resolved.is_relative_to(root):
        raise PermissionError("path escapes allowed root directory")
    if not resolved.is_file():
        raise FileNotFoundError(f"file not found: {resolved.name}")
    return resolved


def _extract_entities(text: str) -> dict[str, list[str]]:
    return {
        "person_ids": sorted(set(PERSON_RE.findall(text))),
        "account_ids": sorted(set(ACCOUNT_RE.findall(text))),
        "tx_ids": sorted(set(TX_RE.findall(text))),
    }


def _extract_csv(path: Path) -> dict[str, Any]:
    raw = path.read_text(encoding="utf-8", errors="replace")
    lines = raw.replace("\r\n", "\n").split("\n")
    metadata: dict[str, str] = {}
    blank_idx = next((i for i, ln in enumerate(lines) if ln.strip() == ""), -1)
    if blank_idx > 0:
        for row in csv.reader(io.StringIO("\n".join(lines[:blank_idx]))):
            if len(row) >= 2 and row[0].strip():
                metadata[row[0].strip()] = row[1].strip()
        table_lines = lines[blank_idx + 1 :]
    else:
        table_lines = lines

    rows = [r for r in csv.reader(io.StringIO("\n".join(table_lines))) if any(c.strip() for c in r)]
    md_parts: list[str] = []
    if metadata:
        md_parts.extend(f"- **{k}:** {v}" for k, v in metadata.items())
        md_parts.append("")
    if rows:
        header = rows[0]
        md_parts.append("| " + " | ".join(header) + " |")
        md_parts.append("| " + " | ".join("---" for _ in header) + " |")
        for r in rows[1:]:
            padded = r + [""] * max(0, len(header) - len(r))
            md_parts.append("| " + " | ".join(padded[: len(header)]) + " |")

    markdown = "\n".join(md_parts)
    return {
        "text": raw,
        "markdown": markdown,
        "tables_detected": 1 if rows else 0,
        "pages": 1,
        "engine": "csv_native",
        "metadata": metadata,
        **_extract_entities(raw),
    }


def _extract_html(path: Path, mode: str) -> dict[str, Any]:
    raw = path.read_text(encoding="utf-8", errors="replace")
    soup = BeautifulSoup(raw, "lxml")
    for tag in soup(["style", "script", "svg"]):
        tag.decompose()
    plain_text = soup.get_text("\n", strip=True)

    if mode in ("docling_fast", "docling_ocr"):
        conv = _get_converter(with_ocr=False)
        res = conv.convert(str(path))
        md = res.document.export_to_markdown()
        tables = len(res.document.tables) if hasattr(res.document, "tables") else 0
        return {
            "text": plain_text,
            "markdown": md,
            "tables_detected": tables,
            "pages": 1,
            "engine": "docling_html",
            "metadata": {},
            **_extract_entities(plain_text + "\n" + md),
        }

    return {
        "text": plain_text,
        "markdown": plain_text,
        "tables_detected": len(soup.find_all("table")),
        "pages": 1,
        "engine": "bs4_lxml",
        "metadata": {},
        **_extract_entities(plain_text),
    }


def _extract_pdf_raw(path: Path) -> tuple[str, int]:
    pdf = pdfium.PdfDocument(str(path))
    pages = len(pdf)
    chunks: list[str] = []
    for i in range(pages):
        page = pdf[i]
        tp = page.get_textpage()
        chunks.append(tp.get_text_range())
        tp.close()
        page.close()
    pdf.close()
    return "\n\n".join(chunks).strip(), pages


def _extract_pdf(path: Path, mode: str) -> dict[str, Any]:
    raw_text, pages = _extract_pdf_raw(path)
    is_text_native = len(raw_text.strip()) >= 40

    if mode == "raw" and is_text_native:
        return {
            "text": raw_text,
            "markdown": raw_text,
            "tables_detected": 0,
            "pages": pages,
            "engine": "pypdfium2_raw",
            "metadata": {"text_native": "true"},
            **_extract_entities(raw_text),
        }

    use_ocr = mode == "docling_ocr" or (mode == "auto" and not is_text_native)
    conv = _get_converter(with_ocr=use_ocr)
    res = conv.convert(str(path))
    md = res.document.export_to_markdown()
    tables = len(res.document.tables) if hasattr(res.document, "tables") else 0
    best_text = raw_text if is_text_native else md
    return {
        "text": best_text,
        "markdown": md,
        "tables_detected": tables,
        "pages": pages,
        "engine": "docling_pdf_ocr" if use_ocr else "docling_pdf_fast",
        "metadata": {"text_native": "true" if is_text_native else "false"},
        **_extract_entities(best_text + "\n" + md),
    }


def _extract_image(path: Path) -> dict[str, Any]:
    conv = _get_converter(with_ocr=True)
    res = conv.convert(str(path))
    md = res.document.export_to_markdown()
    tables = len(res.document.tables) if hasattr(res.document, "tables") else 0
    return {
        "text": md,
        "markdown": md,
        "tables_detected": tables,
        "pages": 1,
        "engine": "docling_image_ocr",
        "metadata": {},
        **_extract_entities(md),
    }


def extract_file(
    raw_path: str,
    content_type: str = "",
    mode: str = "auto",
    allowed_root: Path | None = None,
) -> dict[str, Any]:
    """Tiered document extraction entry point."""
    t0 = time.perf_counter()
    if mode not in ("auto", "docling_fast", "docling_ocr", "raw"):
        raise ValueError(f"unsupported extraction mode: {mode}")

    path = resolve_safe_path(raw_path, allowed_root=allowed_root)
    ctype = (content_type or "").lower()
    ext = path.suffix.lower()

    if "csv" in ctype or ext == ".csv":
        result = _extract_csv(path)
    elif "html" in ctype or ext in (".html", ".htm"):
        result = _extract_html(path, mode=mode)
    elif "pdf" in ctype or ext == ".pdf":
        result = _extract_pdf(path, mode=mode)
    elif "image" in ctype or ext in (".jpg", ".jpeg", ".png", ".webp", ".tiff"):
        result = _extract_image(path)
    else:
        raw = path.read_text(encoding="utf-8", errors="replace")
        result = {
            "text": raw,
            "markdown": raw,
            "tables_detected": 0,
            "pages": 1,
            "engine": "plain_text",
            "metadata": {},
            **_extract_entities(raw),
        }

    result["elapsed_ms"] = int(round((time.perf_counter() - t0) * 1000))
    return result


class DoclingHandler(BaseHTTPRequestHandler):
    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        encoded = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            self._send_json(
                200,
                {
                    "ok": True,
                    "loaded_converters": sorted(_CONVERTERS.keys()),
                    "allowed_root": str(ALLOWED_ROOT),
                    "hf_home": os.environ.get("HF_HOME", ""),
                },
            )
            return
        self._send_json(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/extract":
            self._send_json(404, {"error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_BODY_BYTES:
                self._send_json(400, {"error": "invalid request body size"})
                return
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            raw_path = body.get("path")
            if not isinstance(raw_path, str) or not raw_path.strip():
                self._send_json(400, {"error": "missing required string field: path"})
                return
            content_type = body.get("content_type") or ""
            mode = body.get("mode") or "auto"
            result = extract_file(raw_path, content_type=str(content_type), mode=str(mode))
            self._send_json(200, result)
        except PermissionError as exc:
            self._send_json(403, {"error": str(exc)})
        except FileNotFoundError as exc:
            self._send_json(404, {"error": str(exc)})
        except (ValueError, json.JSONDecodeError) as exc:
            self._send_json(400, {"error": str(exc)})
        except Exception as exc:
            self._send_json(500, {"error": f"extraction failed: {type(exc).__name__}: {exc}"})


def main() -> None:
    host = os.environ.get("DOCLING_HOST", "127.0.0.1")
    port = int(os.environ.get("DOCLING_PORT", "8788"))
    if os.environ.get("DOCLING_PREWARM", "0") == "1":
        _get_converter(with_ocr=False)
    server = ThreadingHTTPServer((host, port), DoclingHandler)
    print(f"Docling sidecar listening on http://{host}:{port} (allowed_root={ALLOWED_ROOT})", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
