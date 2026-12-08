#!/usr/bin/env python3
"""مقارنة تشغيلتين أو أكتر: نفس الأمر، فريق مختلف. بترتب الأرقام اللي بنحكم بيها على الجودة."""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def worlds(text):
    """أسماء العوالم المقترحة: اللي بين علامتي تنصيص وبعدها قانون/عالم أو عنوان."""
    cands = set()
    for m in re.finditer(r"«([^»]{2,40})»", text):
        name = m.group(1).strip()
        if any(k in name for k in ("عالم", "أقاليم", "سجل", "سِجِل", "نقش", "مدينة", "أرض")):
            cands.add(name)
    return sorted(cands)


def report(path):
    run = json.loads((path / "run.json").read_text(encoding="utf-8"))
    final = (path / "final.md").read_text(encoding="utf-8") if (path / "final.md").exists() else ""
    steps = run.get("steps", [])
    outputs = "\n".join(s.get("output") or "" for s in steps)
    every = outputs + "\n" + final
    stats = run.get("stats", {})
    return {
        "run": run.get("id"),
        "seconds": run.get("duration_s"),
        "steps": len(steps),
        "teams": stats.get("teams"),
        "agents": stats.get("agents"),
        "send_backs": stats.get("send_backs"),
        "step_failures": stats.get("step_failures"),
        "calls": stats.get("calls"),
        "final_chars": len(final),
        "final_words": stats.get("words"),
        "documents": [(d.get("id"), d.get("figures"), d.get("error")) for d in (run.get("documents") or [])],
        "citations": len(re.findall(r"صفحة\s*\d+|فقرة\s*\d+", every)),
        "unsourced": stats.get("unsourced_notes"),
        "worlds": worlds(every),
        "characters": len(re.findall(r"\|\s*\*\*[^*]{2,40}\*\*[^|]{0,60}\|", every)),
        "productions": len(re.findall(r"إنتاج\s*[١٢٣1-3]\b", every)),
        "has_7_days": bool(re.search(r"(السبت|يوم\s*١|اليوم الأول)", every)),
        "truncated_final": final.rstrip()[-1:] not in "».!:؟)",
        "empty_steps": [s.get("name") for s in steps if len((s.get("output") or "")) < 200],
    }


def main(dirs):
    rows = [report(Path(d) if Path(d).is_absolute() else ROOT / "runs" / d) for d in dirs]
    keys = [k for k in rows[0] if k != "run"]
    width = max(len(k) for k in keys) + 2
    print("".ljust(width) + "".join(str(r["run"]).ljust(26) for r in rows))
    for k in keys:
        print(k.ljust(width) + "".join(str(r[k])[:25].ljust(26) for r in rows))


if __name__ == "__main__":
    main(sys.argv[1:])
