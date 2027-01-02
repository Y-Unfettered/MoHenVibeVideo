"""Check the director sidecar only. Run with Python 3.10+ and jsonschema 4.18+."""

import json
import sys
from pathlib import Path

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parent


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def validate(plan, folder=None):
    schema = read(ROOT / "skills/mohen-director/director.schema.json")
    Draft202012Validator.check_schema(schema)
    Draft202012Validator(schema).validate(plan)
    shots = plan["shots"]
    ids = [shot["id"] for shot in shots]
    if len(set(ids)) != len(ids):
        raise ValueError("duplicate shot id")
    for i, shot in enumerate(shots):
        previous = shots[i - 1] if i else None
        following = shots[i + 1] if i + 1 < len(shots) else None
        checks = {
            "timing": shot["start"] == (previous["end"] if previous else 0)
            and shot["start"] < shot["end"]
            and (following is not None or shot["end"] == plan["duration"]),
            "previous": shot["previous"] == (previous["id"] if previous else None),
            "next": shot["next"] == (following["id"] if following else None),
            "handoff": previous is None or previous["transitionOut"] == shot["transitionIn"],
            "assets": set(shot["assets"]).issubset(plan["assets"]),
        }
        for name, valid in checks.items():
            if not valid:
                raise ValueError(f"{shot['id']}: {name}")
    if folder:
        paths = {s["src"] for s in shots} | {a["path"] for a in plan["assets"].values()}
        for path in sorted(paths):
            file = (folder / path).resolve()
            if not file.is_relative_to(folder.resolve()) or not file.is_file():
                raise ValueError(f"missing or external file: {path}")


if __name__ == "__main__":
    source = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "parallax/director.json"
    validate(read(source), source.parent)
    print(f"OK {source.name}")
