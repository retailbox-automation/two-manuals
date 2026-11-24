#!/usr/bin/env python3
"""Cut one section out of a public manual PDF by its bookmark, for the pack builder.

The pack builder never sends a whole manual: TM-L1 (24.11.2026) measured a 776-page owner's
manual timing out in one request, while its 20-page "Child safety" section answered in 4.6 s.

Writes <out>/<id>.pdf (the section pages) and <out>/<id>.json:
  {manual, title, firstPage, lastPage, source, pages: [{page, label, text}]}
`page` is the 1-based PDF page in the ORIGINAL manual; `label` is the printed page label when the
PDF defines one. The JSON feeds ManualSection (content kind "text"); the PDF feeds kind "pdf".

Manual PDFs are publishers' documents: they are not committed to the repo. Generate the
sections before a Hosting deploy (public/manuals/ is git-ignored). Needs pypdf (BSD-3).

Usage:
  python3 -P tools/slice_manual.py --pdf OM08082U.pdf --list
  python3 -P tools/slice_manual.py --pdf OM08082U.pdf --manual car --bookmark "^1-2\\. Child safety" \\
      --id sienna-2026-child-safety --out public/manuals/
  python3 -P tools/slice_manual.py --pdf seat.pdf --manual seat --pages 40-48 --id seat-tether --out public/manuals/
"""
import argparse
import json
import os
import re
import sys

from pypdf import PdfReader, PdfWriter


def outline(reader):
    """Flattened bookmarks: [(level, title, first_page_1_based)]."""
    out = []

    def walk(items, level):
        for it in items:
            if isinstance(it, list):
                walk(it, level + 1)
            else:
                try:
                    out.append((level, str(it.title), reader.get_destination_page_number(it) + 1))
                except Exception:  # bookmark without a page destination
                    continue

    walk(reader.outline, 1)
    return out


def find_bookmark(toc, page_count, pattern):
    """(title, first, last) of the first bookmark matching `pattern`; the section ends right
    before the next bookmark at the same or a higher level."""
    rx = re.compile(pattern, re.I)
    for i, (level, title, page) in enumerate(toc):
        if rx.search(title):
            last = page_count
            for lvl2, _title2, p2 in toc[i + 1:]:
                if lvl2 <= level and p2 > page:
                    last = p2 - 1
                    break
            return title, page, max(page, last)
    return None


def main(argv=None):
    ap = argparse.ArgumentParser(description="Cut one manual section by bookmark.")
    ap.add_argument("--pdf", required=True)
    ap.add_argument("--list", action="store_true", help="print bookmarks and exit")
    ap.add_argument("--manual", choices=["seat", "car"])
    ap.add_argument("--bookmark", help="regex of the bookmark title")
    ap.add_argument("--pages", help="explicit range a-b (1-based PDF pages)")
    ap.add_argument("--id", help="output file name without extension")
    ap.add_argument("--out", default="public/manuals")
    ap.add_argument("--source", default="", help="public URL of the manual, stored in the JSON")
    ap.add_argument("--max-pages", type=int, default=40, help="refuse sections longer than this")
    a = ap.parse_args(argv)

    reader = PdfReader(a.pdf)
    n = len(reader.pages)
    toc = outline(reader)
    if a.list:
        for level, title, page in toc:
            print(f"{'  ' * (level - 1)}{title}  [p.{page}]")
        return 0
    if not (a.manual and a.id and (a.bookmark or a.pages)):
        ap.error("--manual, --id and one of --bookmark/--pages are required")

    if a.bookmark:
        hit = find_bookmark(toc, n, a.bookmark)
        if not hit:
            print(f"no bookmark matches {a.bookmark!r}", file=sys.stderr)
            return 1
        title, first, last = hit
    else:
        m = re.fullmatch(r"(\d+)-(\d+)", a.pages or "")
        if not m:
            ap.error("--pages must look like 40-48")
        first, last = int(m.group(1)), int(m.group(2))
        title = f"pages {first}-{last}"
    if not (1 <= first <= last <= n):
        print(f"bad range {first}-{last} for {n} pages", file=sys.stderr)
        return 1
    if last - first + 1 > a.max_pages:
        print(f"section has {last - first + 1} pages (> {a.max_pages}); pick a narrower bookmark", file=sys.stderr)
        return 1

    os.makedirs(a.out, exist_ok=True)
    writer = PdfWriter()
    for p in range(first - 1, last):
        writer.add_page(reader.pages[p])
    pdf_path = os.path.join(a.out, f"{a.id}.pdf")
    with open(pdf_path, "wb") as f:
        writer.write(f)

    labels = list(reader.page_labels)
    pages = []
    for p in range(first, last + 1):
        label = labels[p - 1] if p - 1 < len(labels) else None
        if label == str(p):  # pypdf falls back to the page number when the PDF defines no labels
            label = label if reader.root_object.get("/PageLabels") else None
        text = (reader.pages[p - 1].extract_text() or "").strip()
        pages.append({"page": p, "label": label, "text": text})
    meta = {"manual": a.manual, "title": title, "firstPage": first, "lastPage": last, "source": a.source, "pages": pages}
    json_path = os.path.join(a.out, f"{a.id}.json")
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)
    print(json.dumps({"pdf": pdf_path, "json": json_path, "title": title, "pages": [first, last],
                      "pdf_bytes": os.path.getsize(pdf_path), "text_chars": sum(len(x["text"]) for x in pages)}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
