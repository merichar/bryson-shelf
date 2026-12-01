import json, re, sys, bisect
S = sys.argv[1]
idx = json.load(open(f"{S}/index.json"))
pages = {}
for chunk in open(f"{S}/main.txt", encoding="utf-8").read().split("=== PDF PAGE ")[1:]:
    n, _, body = chunk.partition(" ===")
    pages[int(n)] = re.sub(r"\s+", " ", body)
pairs = []
for term, pp in idx.items():
    if len(pp) != 1 or len(term) < 6 or "(" in term: continue
    t = re.compile(r"\b" + re.escape(term) + r"\b")
    hits = [n for n, b in pages.items() if t.search(b)]
    if len(hits) == 1: pairs.append((hits[0], pp[0]))
pairs.sort()
# Keep pairs consistent with a monotone trend: filter by median ratio in windows.
good = []
for i, (a, b) in enumerate(pairs):
    win = [q for p, q in pairs[max(0, i-6):i+7]]
    win.sort(); med = win[len(win)//2]
    if abs(b - med) <= 6: good.append((a, b))
json.dump(good, open(f"{S}/anchors.json", "w"))
print(len(pairs), len(good), good[:5], good[-5:])
