"""Write data/words.json as a CSV for spreadsheets.

Usage: python3 scripts/export-csv.py [output.csv]
"""
import csv, json, sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
words = json.loads((root / "data/words.json").read_text(encoding="utf-8"))
titles = {c["number"]: c["title"] for c in json.loads((root / "data/chapters.json").read_text(encoding="utf-8"))}
source = {"stated": "Stated", "era": "Era of passage", "": ""}
out = Path(sys.argv[1]) if len(sys.argv) > 1 else root / "made-in-america-words.csv"
with out.open("w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["Word or Phrase", "When", "Date Source", "Chapter", "Chapter Title", "PDF Page", "Print Page", "Summary"])
    for r in words:
        w.writerow([r["term"], r["when"], source[r["date_source"]], r["chapter"], titles[r["chapter"]],
                    r["pdf_page"], r["print_page"] or "", r["summary"]])
print(f"{out}: {len(words)} rows")
