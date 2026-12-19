#!/usr/bin/env python3
"""Every page in docs/ needs a non-empty <title>. Run: npm run titles"""

import re
import sys
from pathlib import Path

TITLE = re.compile(r"<title>\s*(.*?)\s*</title>", re.DOTALL | re.IGNORECASE)


def missing_titles(site_dir: Path) -> list[str]:
    """Names of the HTML files under site_dir that have no title text."""
    bad: list[str] = []
    for page in sorted(site_dir.rglob("*.html")):
        found = TITLE.search(page.read_text(encoding="utf-8"))
        if not found or not found.group(1):
            bad.append(str(page.relative_to(site_dir)))
    return bad


def main(argv: list[str]) -> int:
    site = Path(argv[0]) if argv else Path(__file__).resolve().parent.parent / "docs"
    bad = missing_titles(site)
    for name in bad:
        print(name + ": no <title>")
    print(str(len(bad)) + " pages without a title")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
