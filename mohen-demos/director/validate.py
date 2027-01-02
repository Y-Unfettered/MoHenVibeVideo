"""Check the director sidecar and optional static native files, not runtime aesthetics.
Run with Python 3.10+ and jsonschema 4.18+.
"""

import json
import math
import sys
from html.parser import HTMLParser
from pathlib import Path

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parent


def reject_constant(value):
    raise ValueError(f"non-finite JSON number: {value}")


def read(path):
    return json.loads(path.read_text(encoding="utf-8"), parse_constant=reject_constant)


def finite(value):
    try:
        return math.isfinite(value)
    except (TypeError, OverflowError):
        return False


def same_time(left, right):
    return finite(left) and finite(right) and math.isclose(
        left, right, rel_tol=0, abs_tol=1e-7
    )


class StaticElements(HTMLParser):
    """Only read markup. No scripts, browser execution, or external resources."""

    def __init__(self, file):
        super().__init__()
        self.nodes = []
        self.feed(file.read_text(encoding="utf-8"))

    def handle_starttag(self, tag, attrs):
        self.nodes.append(dict(attrs))


def project_file(folder, path):
    resolved = (folder / path).resolve()
    if not resolved.is_relative_to(folder.resolve()) or not resolved.is_file():
        raise ValueError(f"missing or external file: {path}")
    return resolved


def attr_number(node, name, expected):
    try:
        return same_time(float(node[name]), expected)
    except (KeyError, TypeError, ValueError):
        return False


def validate_static_sources(plan, folder):
    root = StaticElements(project_file(folder, "index.html")).nodes
    root_candidates = [
        node for node in root
        if node.get("data-composition-id") and not node.get("data-composition-src")
        and attr_number(node, "data-duration", plan["duration"])
        and attr_number(node, "data-fps", plan["fps"])
    ]
    if len(root_candidates) != 1:
        raise ValueError("native root: duration or fps mismatch")
    for shot in plan["shots"]:
        sid = shot["id"]
        duration = shot["end"] - shot["start"]
        hosts = [n for n in root if n.get("data-composition-id") == sid
                 and n.get("data-composition-src") == shot["src"]]
        if (len(hosts) != 1 or not attr_number(hosts[0], "data-start", shot["start"])
                or not attr_number(hosts[0], "data-duration", duration)):
            raise ValueError(f"{sid}: native host path/timing mismatch")
        scene = StaticElements(project_file(folder, shot["src"])).nodes
        scene_roots = [n for n in scene if n.get("data-composition-id") == sid
                       and not n.get("data-composition-src")]
        if len(scene_roots) != 1 or not attr_number(scene_roots[0], "data-duration", duration):
            raise ValueError(f"{sid}: native scene duration mismatch")
        ids = {n.get("id") for n in scene}
        if shot["focus"] not in ids:
            raise ValueError(f"{sid}: static focus element missing: {shot['focus']}")
        for motion in shot["motion"]:
            if motion["target"] not in ids:
                raise ValueError(f"{sid}: static motion target missing: {motion['target']}")


def validate(plan, folder=None):
    schema = read(ROOT / "skills/mohen-director/director.schema.json")
    Draft202012Validator.check_schema(schema)
    Draft202012Validator(schema).validate(plan)
    shots = plan["shots"]
    if not finite(plan["duration"]) or not finite(plan["fps"]):
        raise ValueError("non-finite duration or fps")
    ids = [shot["id"] for shot in shots]
    if len(set(ids)) != len(ids):
        raise ValueError("duplicate shot id")
    for i, shot in enumerate(shots):
        previous = shots[i - 1] if i else None
        following = shots[i + 1] if i + 1 < len(shots) else None
        if not finite(shot["start"]) or not finite(shot["end"]):
            raise ValueError(f"{shot['id']}: non-finite shot time")
        if Path(shot["src"]).suffix.lower() not in (".html", ".htm"):
            raise ValueError(f"{shot['id']}: source must be HTML composition")
        checks = {
            "timing": same_time(shot["start"], previous["end"] if previous else 0)
            and shot["start"] < shot["end"]
            and (following is not None or same_time(shot["end"], plan["duration"])),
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
            project_file(folder, path)
        validate_static_sources(plan, folder)


if __name__ == "__main__":
    source = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "parallax/director.json"
    validate(read(source), source.parent)
    print(f"OK {source.name}")
