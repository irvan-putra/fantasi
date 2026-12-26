#!/usr/bin/env python3
"""Apply fenced blocks from a completed generation result JSON to files."""
import json, re, sys, pathlib
result_path, repo = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
brief_rel, spend_note = sys.argv[3], sys.argv[4]
res = json.loads(result_path.read_text())
text = res["content"]
blocks = re.findall(r"```[\w+-]*\s+(\S+)\n(.*?)```", text, re.DOTALL)
if not blocks:
    blocks = [(m.group(1), m.group(2)) for m in re.finditer(r"```(\w[\w+-]*)\n(.*?)```", text, re.DOTALL)]
    blocks = [("unnamed_%d.%s" % (i, {"python":"py","html":"html","javascript":"js"}.get(l,"txt")), c) for i,(l,c) in enumerate(blocks)]
written = []
for rel, content in blocks:
    p = repo / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(content.rstrip() + "\n")
    written.append(rel)
(repo / "gen").mkdir(exist_ok=True)
(repo / "gen/gen_last.md").write_text(text)
print("WROTE:", written)
print("USD: %.6f" % res.get("cost_usd", 0.0))
