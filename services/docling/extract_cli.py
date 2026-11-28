"""One-shot CLI wrapper around the tiered Docling extractor (no server required)."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from server import extract_file


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract text/markdown/entities from an Audit Clue document.")
    parser.add_argument("path", help="Path to PDF, HTML, CSV, or image file")
    parser.add_argument("--content-type", default="", help="Optional MIME type hint")
    parser.add_argument(
        "--mode",
        default="auto",
        choices=("auto", "docling_fast", "docling_ocr", "raw"),
        help="Extraction mode (default: auto)",
    )
    parser.add_argument("--allowed-root", default="", help="Override allowed root directory")
    args = parser.parse_args()

    target = Path(args.path).resolve()
    root = Path(args.allowed_root).resolve() if args.allowed_root else target.parent
    result = extract_file(str(target), content_type=args.content_type, mode=args.mode, allowed_root=root)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
