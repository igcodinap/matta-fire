#!/usr/bin/env python3
"""Copy a generated research page into the site under /research/<slug>/.

The page is published unchanged except for a link back to /research/ added at
the start of its <nav> (or right after <body> when it has no nav), so readers
who land on it directly can find the monitor.

Usage:
    python3 scripts/publish_research.py <source.html> <slug>

Example:
    python3 scripts/publish_research.py ../../udit/langs-for-ai/conaf-presentation.html eda-inicial

Then list the page in frontend/public/research/index.html if it is new.
"""

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RESEARCH_DIR = ROOT / "frontend" / "public" / "research"
BACK_LINK = (
    '<a href="/research/" class="research-back" '
    'style="color:#e4572e;font-weight:600;text-decoration:none">'
    "&larr; Investigación</a>"
)


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__.strip(), file=sys.stderr)
        return 2
    source = Path(sys.argv[1]).expanduser()
    slug = sys.argv[2]
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug):
        print(f"slug must be lowercase words joined by dashes: {slug!r}", file=sys.stderr)
        return 2

    page = source.read_text(encoding="utf-8")
    if "research-back" not in page:
        page, count = re.subn(r"<nav\b[^>]*>", lambda m: m.group(0) + BACK_LINK, page, count=1)
        if count == 0:
            page, count = re.subn(r"<body\b[^>]*>", lambda m: m.group(0) + BACK_LINK, page, count=1)
        if count == 0:
            print("no <nav> or <body> tag found; is this a full HTML page?", file=sys.stderr)
            return 1

    target = RESEARCH_DIR / slug / "index.html"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(page, encoding="utf-8")
    print(f"published {source} -> /research/{slug}/ ({target.stat().st_size / 1e6:.1f} MB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
