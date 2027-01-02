"""Regression cases for the plan contract and the shipped example. No render backend."""

import unittest
from html.parser import HTMLParser

from jsonschema import ValidationError

from validate import ROOT, read, validate

DEMO = ROOT / "parallax"


class Elements(HTMLParser):
    def __init__(self, file):
        super().__init__()
        self.by_id = {}
        self.feed(file.read_text(encoding="utf-8"))

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if "id" in attributes:
            self.by_id[attributes["id"]] = attributes


class PlanTests(unittest.TestCase):
    def setUp(self):
        self.plan = read(DEMO / "director.json")
        self.shots = self.plan["shots"]

    def test_example(self):
        validate(self.plan, DEMO)
        root = Elements(DEMO / "index.html").by_id
        self.assertEqual(float(root["stage"]["data-duration"]), self.plan["duration"])
        self.assertEqual(int(root["stage"]["data-fps"]), self.plan["fps"])
        for shot in self.shots:
            host = root[shot["id"]]
            scene = Elements(DEMO / shot["src"]).by_id
            self.assertEqual(host["data-composition-src"], shot["src"])
            self.assertEqual(float(host["data-start"]), shot["start"])
            for node in (host, scene["root"]):
                self.assertEqual(node["data-composition-id"], shot["id"])
                self.assertEqual(float(node["data-duration"]), shot["end"] - shot["start"])
            self.assertIn(shot["focus"], scene)
            for move in shot["motion"]:
                self.assertIn(move["target"], scene)

    def test_gap(self):
        self.shots[1]["start"] += 1
        with self.assertRaisesRegex(ValueError, "timing"):
            validate(self.plan)

    def test_truncated_end(self):
        self.shots[-1]["end"] -= 1
        with self.assertRaisesRegex(ValueError, "timing"):
            validate(self.plan)

    def test_duplicate(self):
        self.shots[1]["id"] = self.shots[0]["id"]
        with self.assertRaisesRegex(ValueError, "duplicate"):
            validate(self.plan)

    def test_reverse_link(self):
        self.shots[1]["previous"] = None
        with self.assertRaisesRegex(ValueError, "previous"):
            validate(self.plan)

    def test_transition(self):
        self.shots[1]["transitionIn"] = "wrong cue"
        with self.assertRaisesRegex(ValueError, "handoff"):
            validate(self.plan)

    def test_unknown_asset(self):
        self.shots[0]["assets"].append("absent")
        with self.assertRaisesRegex(ValueError, "assets"):
            validate(self.plan)

    def test_unavailable_asset(self):
        self.plan["assets"]["train"]["path"] = "assets/unavailable.svg"
        with self.assertRaisesRegex(ValueError, "missing"):
            validate(self.plan, DEMO)

    def test_external_reference(self):
        self.plan["assets"]["train"]["path"] = "../private.svg"
        with self.assertRaises(ValidationError):
            validate(self.plan)

    def test_empty_evidence(self):
        self.shots[0]["acceptance"] = []
        with self.assertRaises(ValidationError):
            validate(self.plan)


if __name__ == "__main__":
    unittest.main()
