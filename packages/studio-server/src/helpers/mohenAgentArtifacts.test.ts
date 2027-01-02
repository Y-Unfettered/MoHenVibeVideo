import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  linkSync,
  symlinkSync,
  utimesSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  listVerifiedAgentArtifacts,
  readVerifiedAgentArtifact,
  validAgentArtifactName,
} from "./mohenAgentArtifacts.js";

const name = "项目_agent_12345678-abcd-abcd-abcd-123456789abc.png";
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
let root: string, projects: string, output: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mohen-artifact-test-"));
  projects = join(root, "projects");
  output = join(root, "output");
  mkdirSync(projects);
  mkdirSync(output);
  mkdirSync(join(projects, "项目"));
  writeFileSync(join(output, name), png);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const run = (overrides: Record<string, unknown> = {}) => ({
  id: "run",
  chatId: "chat",
  state: "completed",
  provider: "workbuddy",
  createdAt: new Date(Date.now() - 5000).toISOString(),
  finishedAt: new Date(Date.now() + 5000).toISOString(),
  output: "完成",
  artifactNames: [name],
  ...overrides,
});
describe("project-scoped Agent artifacts", () => {
  it("only returns actual completed manifest files belonging to this project", () => {
    const other = name.replace("项目", "别的项目");
    writeFileSync(join(output, other), png);
    const records = listVerifiedAgentArtifacts("项目", projects, output, [
      run({ artifactNames: [name, other, "../" + name] }),
      run({ state: "failed" }),
    ]);
    expect(records.map((r) => r.name)).toEqual([name]);
    expect(readVerifiedAgentArtifact(output, records[0]!)).toEqual(new Uint8Array(png));
    expect(validAgentArtifactName("../" + name)).toBe(false);
  });
  it("exposes only verified checkpoint artifacts from a partial WorkBuddy run", () => {
    const good = run({ state: "failed", partialSaved: true });
    expect(listVerifiedAgentArtifacts("项目", projects, output, [good])).toHaveLength(1);
    for (const bad of [
      run({ state: "failed" }),
      run({ state: "cancelled", partialSaved: true }),
      run({ state: "failed", provider: "codex", partialSaved: true }),
      run({
        state: "failed",
        partialSaved: true,
        artifactNames: undefined,
        output: `已保存产物：\`${name}\``,
      }),
    ])
      expect(listVerifiedAgentArtifacts("项目", projects, output, [bad])).toHaveLength(0);
  });
  it("checks legacy footer and the run time rather than arbitrary mentioned paths", () => {
    expect(
      listVerifiedAgentArtifacts("项目", projects, output, [
        run({ artifactNames: undefined, output: `完成\n\n已保存产物：\`${name}\`` }),
      ]),
    ).toHaveLength(1);
    expect(
      listVerifiedAgentArtifacts("项目", projects, output, [
        run({ artifactNames: undefined, output: name }),
      ]),
    ).toHaveLength(0);
    utimesSync(join(output, name), new Date(0), new Date(0));
    expect(
      listVerifiedAgentArtifacts("项目", projects, output, [
        run({ artifactNames: undefined, output: `完成\n\n已保存产物：\`${name}\`` }),
      ]),
    ).toHaveLength(0);
  });
  it("rejects hardlinks, symlinks, mismatched content and missing files", () => {
    const record = listVerifiedAgentArtifacts("项目", projects, output, [run()])[0]!;
    const target = join(root, "external.png");
    writeFileSync(target, png);
    rmSync(join(output, name));
    linkSync(target, join(output, name));
    expect(readVerifiedAgentArtifact(output, record)).toBeNull();
    rmSync(join(output, name));
    symlinkSync(target, join(output, name));
    expect(listVerifiedAgentArtifacts("项目", projects, output, [run()])).toHaveLength(0);
    rmSync(join(output, name));
    writeFileSync(join(output, name), "not a PNG");
    expect(readVerifiedAgentArtifact(output, record)).toBeNull();
    rmSync(join(output, name));
    expect(readVerifiedAgentArtifact(output, record)).toBeNull();
  });
});
