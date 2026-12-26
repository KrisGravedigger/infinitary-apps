// Runs each test of this change once against code it should reject; tests/breaks.py restores the code after each.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

test("each break fails the test that guards it", async ({}, testInfo) => {
  test.setTimeout(70 * 60_000);
  const ran = spawnSync("python3", ["tests/breaks.py"], { encoding: "utf8", maxBuffer: 1 << 26 });
  const out = testInfo.outputPath("evidence");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "breaks.log"), `${ran.stdout}\n${ran.stderr}`);
  console.log(ran.stdout, ran.stderr);
  expect(ran.status).toBe(0);
});
