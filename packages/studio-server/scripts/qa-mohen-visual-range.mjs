/** Run from the repository root with node --import tsx, using only the synthetic native visual QA fixture. */
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { join, resolve, basename } from "node:path";
import { createNativeProjectRunner } from "../src/helpers/mohenNativeProjectCommands.ts";
import { createProjectTools } from "../src/helpers/mohenProjectTools.ts";
const repo = process.cwd();
assert.equal(process.env.MOHEN_QA_DISPOSABLE, "1", "Only use an isolated synthetic workspace");
assert.ok(process.env.MOHEN_QA_PROOF_ROOT);
const proof = resolve(process.env.MOHEN_QA_PROOF_ROOT);
assert.equal(basename(proof), "V22-native-visual-qa-proof");
assert.ok(
  readFileSync(join(proof, "fixed", "compositions", "b.html"), "utf8").includes("RANGE TEST B"),
);
const skill = join(proof, "SKILL.md");
writeFileSync(skill, "SYNTHETIC QA ONLY: real native HyperFrames check.");
const outputDir = join(proof, "agent-artifacts");
mkdirSync(outputDir, { recursive: true });
const runner = createNativeProjectRunner(repo);
const cases = [
  { name: "broken", range: "3.1,5.9", expected: 1 },
  { name: "fixed", range: "3.1,5.9", expected: 0 },
  { name: "outside", project: "broken", range: "0.1,2.9", expected: 0 },
];
const results = [];
for (const c of cases) {
  const ctrl = new AbortController();
  const dir = join(proof, c.project ?? c.name);
  const tool = createProjectTools(dir, skill, () => ctrl.signal.throwIfAborted(), {
    runner,
    signal: ctrl.signal,
    outputDir,
    projectId: "V22-" + c.name,
  });
  try {
    const result = await tool.call("run_hyperframes", { command: "check_range", times: c.range });
    const visual = result.report?.visualQa;
    console.log(
      JSON.stringify(
        {
          case: c.name,
          exitCode: result.exitCode,
          actualNativeExecution: result.actualNativeExecution,
          visual,
          images: result.images,
        },
        null,
        2,
      ),
    );
    assert.equal(result.exitCode, c.expected, c.name);
    assert.equal(result.actualNativeExecution, true);
    assert.ok(visual, c.name + " no visual QA");
    const [start, end] = c.range.split(",").map(Number);
    assert.equal(visual.start, start);
    assert.equal(visual.end, end);
    assert.ok(visual.frames >= 1);
    assert.ok(visual.findings.every((f) => f.time >= start && f.time <= end));
    if (c.expected === 1) {
      assert.equal(visual.errors, 5);
      assert.deepEqual(
        visual.findings.map((f) => f.time),
        [3.256, 3.878, 4.5, 5.122, 5.744],
      );
      assert.ok(
        visual.findings.every(
          (f) =>
            f.rule === "solid-frame" &&
            f.severity === "error" &&
            result.images.includes(f.evidencePath),
        ),
      );
    } else assert.equal(visual.errors, 0);
    results.push({
      name: c.name,
      range: c.range,
      visual,
      images: result.images,
      exitCode: result.exitCode,
    });
    writeFileSync(join(proof, "native-agent-" + c.name + ".json"), JSON.stringify(result, null, 2));
  } finally {
    tool.close();
  }
}
writeFileSync(join(proof, "native-agent-result.json"), JSON.stringify(results, null, 2));
console.log("Real agent tool native QA all 3 cases passed; no chat/model called.");
