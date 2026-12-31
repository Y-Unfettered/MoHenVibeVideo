import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const demoNames = ["mohen-demo", "mohen-v10-visual-reference"];

function installerFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "mohen-setup-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  // Execute the actual installer against a disposable tree. Stub only the
  // install/build process so the filesystem behavior is independent of network.
  const bun = join(bin, "bun");
  writeFileSync(bun, '#!/bin/sh\nprintf "%s\\n" "$*" >> "$MOHEN_TEST_INSTALL_LOG"\n');
  chmodSync(bun, 0o755);
  writeFileSync(
    join(bin, "bun.cmd"),
    '@echo off\r\necho %*>>"%MOHEN_TEST_INSTALL_LOG%"\r\nexit /b 0\r\n',
  );
  for (const script of ["setup-mohen.sh", "setup-mohen.ps1"]) {
    copyFileSync(join(root, script), join(dir, script));
  }
  for (const name of demoNames) {
    const fixtureDir = join(dir, "mohen-demos", name);
    mkdirSync(fixtureDir, { recursive: true });
    writeFileSync(join(fixtureDir, "index.html"), name);
  }
  const gsapDir = join(dir, "packages/studio/node_modules/gsap/dist");
  mkdirSync(gsapDir, { recursive: true });
  writeFileSync(join(gsapDir, "gsap.min.js"), "fixture gsap");
  const projects = join(dir, "packages/studio/data/projects");
  const log = join(dir, "bun.log");
  return {
    dir,
    projects,
    log,
    env: { ...process.env, PATH: bin + delimiter + process.env.PATH, MOHEN_TEST_INSTALL_LOG: log },
  };
}

const shellCommand = (cmd) => !spawnSync(cmd, ["--version"], { stdio: "ignore" }).error;
const pwsh = ["pwsh", "powershell.exe"].find(
  (cmd) => !spawnSync(cmd, ["-NoProfile", "-Command", "exit 0"], { stdio: "ignore" }).error,
);

for (const [label, executable, scriptArgs, optIn] of [
  ["Bash", shellCommand("bash") ? "bash" : null, ["setup-mohen.sh"], "--with-demos"],
  [
    "PowerShell",
    pwsh,
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "setup-mohen.ps1"],
    "-WithDemos",
  ],
]) {
  function run(f, args = []) {
    const result = spawnSync(executable, [...scriptArgs, ...args], {
      cwd: f.dir,
      env: f.env,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    assert.match(readFileSync(f.log, "utf8"), /install --frozen-lockfile/);
    assert.match(readFileSync(f.log, "utf8"), /run build/);
  }

  test(`${label}: a clean default install starts with no projects`, { skip: !executable }, (t) => {
    const f = installerFixture(t);
    run(f);
    assert.deepEqual(readdirSync(f.projects), []);
  });

  test(
    `${label}: default reinstall preserves projects and does not restore removed demos`,
    { skip: !executable },
    (t) => {
      const f = installerFixture(t);
      const names = ["first-real-video", demoNames[0]];
      for (const name of names) {
        const dir = join(f.projects, name);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "index.html"), "user-edited");
        writeFileSync(join(dir, "mohen-workspace.json"), "private conversation");
      }
      run(f);
      assert.deepEqual(readdirSync(f.projects).sort(), names.sort());
      for (const name of names) {
        const dir = join(f.projects, name);
        assert.equal(readFileSync(join(dir, "index.html"), "utf8"), "user-edited");
        assert.equal(
          readFileSync(join(dir, "mohen-workspace.json"), "utf8"),
          "private conversation",
        );
        assert.equal(existsSync(join(dir, "vendor")), false);
      }
    },
  );

  test(
    `${label}: explicit demo installation creates only missing projects`,
    { skip: !executable },
    (t) => {
      const f = installerFixture(t);
      const existing = join(f.projects, demoNames[0]);
      mkdirSync(existing, { recursive: true });
      writeFileSync(join(existing, "index.html"), "user-edited");
      run(f, [optIn]);
      assert.equal(readFileSync(join(existing, "index.html"), "utf8"), "user-edited");
      assert.equal(existsSync(join(existing, "vendor")), false);
      const imported = join(f.projects, demoNames[1]);
      assert.equal(readFileSync(join(imported, "index.html"), "utf8"), demoNames[1]);
      assert.equal(readFileSync(join(imported, "vendor/gsap.min.js"), "utf8"), "fixture gsap");
    },
  );
}
