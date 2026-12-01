import re, json, sys
S = sys.argv[1]
lines = [l.strip() for l in open(f"{S}/index.txt", encoding="utf-8").read().split("\n")[1:]]
# Join wrapped lines: continue a line that ends in a comma, a dash or no page number.
entries, buf = [], ""
pagepat = re.compile(r",\s*((?:\d+(?:[–-]\d+)?n?(?:,\s*)?)+)$")
for l in lines:
    if not l or l.startswith("\f"):
        continue
    buf = (buf + " " + l).strip() if buf else l
    if pagepat.search(buf) or buf.startswith("See ") or " See " in buf:
        entries.append(buf); buf = ""
    elif not buf.endswith((",", "–", "-")) and len(buf) > 60:
        entries.append(buf); buf = ""
idx = {}
for e in entries:
    m = pagepat.search(e)
    if not m: continue
    term = e[:m.start()].strip()
    pages = []
    for p in re.split(r",\s*", m.group(1)):
        p = p.rstrip("n")
        if not p: continue
        a = p.split("–")[0].split("-")[0]
        if a.isdigit(): pages.append(int(a))
    idx.setdefault(term, []).extend(pages)
json.dump(idx, open(f"{S}/index.json", "w"), ensure_ascii=False, indent=0)
print(len(idx))
