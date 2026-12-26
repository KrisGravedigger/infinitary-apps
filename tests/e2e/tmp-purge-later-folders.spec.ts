import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { KnowledgeService } from "../../src/core/knowledge/knowledgeService";
import { appPathsFor } from "../../src/core/paths";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { seedKeptFiles } from "./keptFilesFixtures";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { regionShot, windowShot } from "./pictures";
import { settingRow } from "./settings";
import { pressKey, pressWindowKey } from "./windowKeys";

test("a purge from Settings while the folder of knowledge refuses removal", async () => {
  test.setTimeout(240_000);
  const info = test.info();
  const shot = (name: string) => info.outputPath("evidence", `${name}.png`);
  const userDataDir = scratchDir("infinitary-purge-later-");
  const paths = appPathsFor(userDataDir);
  const knowledge = new KnowledgeService({
    dir: paths.knowledgeDir,
    projects: { list: () => [], get: () => undefined },
  });
  knowledge.directions.change({
    op: "add",
    scope: "everywhere",
    text: "Count rivets by row.",
    reason: "The captain asked",
  });
  knowledge.close();
  mkdirSync(join(paths.panelFilesDir, "rivets"), { recursive: true });
  writeFileSync(join(paths.panelFilesDir, "rivets", "count.csv"), "12,48\n");
  seedKeptFiles(userDataDir, [
    { key: "HUL-1", closedAt: Date.now() - 86_400_000, evidenceBytes: 6000, keptAt: Date.now() },
    { key: "HUL-2", closedAt: Date.now() - 43_200_000, evidenceBytes: 9000, keptAt: Date.now() },
  ]);
  const facts: Record<string, unknown> = {};
  const standing = () => ({
    knowledge: existsSync(paths.knowledgeDir),
    panelFiles: existsSync(join(paths.panelFilesDir, "rivets")),
    keptFiles: ["HUL-1", "HUL-2"].filter((key) => existsSync(join(paths.keptFilesDir, key))),
  });
  try {
    const first = await launchApp({ userDataDir, withMockProvider: true });
    try {
      const { app, page } = first;
      await resizeWindow(app, page, { width: 1280, height: 800 });
      await pressWindowKey(app, ",", ["meta"]);
      const kept = settingRow(page, "kept-working-files");
      await expect(kept).toContainText("2 tasks");
      await regionShot(kept, shot("1-kept-files-at-start"));
      facts.atStart = standing();
      chmodSync(paths.knowledgeDir, 0o500);
      const purge = settingRow(page, "purge-task-data");
      await pressKey(purge.getByRole("button", { name: m.settingsGeneralPurgeButton() }), "Enter");
      await pressKey(purge.getByRole("button", { name: m.settingsGeneralPurgeConfirm() }), "Enter");
      await expect(purge).toContainText("did not complete");
      facts.purgeRow = ((await purge.textContent()) ?? "").replaceAll(userDataDir, "<app data>");
      facts.afterPurge = standing();
      await regionShot(purge, shot("2-purge-row"));
      await regionShot(kept, shot("3-kept-files-after-purge"));
      facts.keptRow = await kept.textContent();
      await windowShot(page, shot("4-window-after-purge"));
      chmodSync(paths.knowledgeDir, 0o700);
      await pressKey(purge.getByRole("button", { name: m.settingsGeneralPurgeButton() }), "Enter");
      await pressKey(purge.getByRole("button", { name: m.settingsGeneralPurgeConfirm() }), "Enter");
      await expect(purge).not.toContainText("did not complete");
      await expect.poll(() => existsSync(join(paths.keptFilesDir, "HUL-1"))).toBe(false);
      facts.onceUnlocked = standing();
      facts.purgeRowOnceUnlocked = await purge.textContent();
      await regionShot(purge, shot("5-purge-row-once-unlocked"));
    } finally {
      await first.close();
    }
  } finally {
    if (existsSync(paths.knowledgeDir)) chmodSync(paths.knowledgeDir, 0o700);
    mkdirSync(info.outputPath("evidence"), { recursive: true });
    writeFileSync(info.outputPath("evidence", "facts.json"), JSON.stringify(facts, null, 2));
  }
});
