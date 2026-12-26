// Lab only, never committed: photographs Google's row in Live voice for each answer a stand-in Google gives.
import { mkdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { seedGrokSubscription } from "../helpers/liveVoiceHome";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountRegistry } from "./accountFixtures";
import type { LaunchedApp } from "./launch";
import { resizeWindow } from "./layout";
import { heroShot, regionShot } from "./pictures";
import { launchSecrets } from "./secretsHarness";
import { focusOn, pressKey, pressWindowKey } from "./windowKeys";

const TAG = process.env.LAB_TAG ?? "after";
const WIDTH = Number(process.env.LAB_WIDTH ?? 1280);
type Row = { name: string; supportedGenerationMethods: string[] };
const ALL = (
  JSON.parse(readFileSync("src/core/call/fixtures/geminiLiveList.json", "utf8")) as {
    list: { models: Row[] };
  }
).list.models;
const OFFERED = ["models/gemini-3.8-live", "models/gemini-4-live"];
const PLAIN = { name: "models/gemini-3.8-flash", supportedGenerationMethods: ["generateContent"] };
type Answer = { status: number; body: unknown };
const LISTED: Answer = { status: 200, body: { models: ALL } };
const error = (code: number, status: string, message: string): Answer => ({
  status: code,
  body: { error: { code, message, status } },
});
/** A status of 0 drops the connection with no answer. */
const ANSWERS: Record<string, Answer> = {
  region: error(400, "FAILED_PRECONDITION", "User location is not supported for the API use."),
  limited: error(429, "RESOURCE_EXHAUSTED", "Resource has been exhausted (e.g. check quota)."),
  unreachable: { status: 0, body: null },
  "only-3.1": {
    status: 200,
    body: { models: [PLAIN, ...ALL.filter((row) => row.name.includes("gemini-3.1"))] },
  },
  "ten-left-out": {
    status: 200,
    body: { models: ALL.filter((row) => !OFFERED.includes(row.name)) },
  },
  "no-live": { status: 200, body: { models: [PLAIN] } },
  "failed-503": error(503, "UNAVAILABLE", "The service is currently unavailable."),
  "refused-key": {
    status: 400,
    body: {
      error: {
        code: 400,
        message: "API key not valid. Please pass a valid API key.",
        status: "INVALID_ARGUMENT",
        details: [{ reason: "API_KEY_INVALID" }],
      },
    },
  },
  offered: LISTED,
};

let launched: LaunchedApp | undefined;
let server: Server | undefined;
test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
});

for (const [scenario, first] of Object.entries(ANSWERS).filter(([name]) => name === "region"))
  test(`Google's row: ${scenario}`, async ({}, testInfo) => {
    const OUT = process.env.LAB_OUT ?? testInfo.outputPath("evidence");
    mkdirSync(OUT, { recursive: true });
    const asked: string[] = [];
    let answer = first;
    server = createServer((request, response) => {
      asked.push(request.url ?? "");
      if (answer.status === 0) return void request.socket.destroy();
      response.statusCode = request.url?.startsWith("/v1beta/models") ? answer.status : 404;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(answer.body));
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", () => resolve()));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const userDataDir = scratchDir("infinitary-lab-gemini-left-out-");
    seedAccountRegistry(userDataDir, [seedGrokSubscription(userDataDir)]);
    launched = await launchSecrets({
      userDataDir,
      env: { INFINITARY_LIVE_VOICE_GEMINI_URL: url },
    });
    const { app, page } = launched;
    await page.evaluate(() =>
      window.infinitary.settings.setFirstmateModel({ provider: "fm-mock", id: "mock-1" }),
    );
    await resizeWindow(app, page, { width: WIDTH, height: 1200 });
    const openGroup = async () => {
      await pressWindowKey(app, ",", ["meta"]);
      const tab = page.locator('[role="tab"][id$="-tab-subscriptions"]');
      await focusOn(tab);
      await pressKey(tab, "Enter");
    };
    await openGroup();
    const group = page.locator('[data-slot-group="live-voice"]');
    await expect(group).toBeVisible();
    const add = group.locator('[data-live-voice-unlock="gemini"]');
    await focusOn(add);
    await pressKey(add, "Enter");
    const dialog = page.getByRole("dialog", { name: m.settingsLiveVoiceKeyTitle() });
    await dialog.getByLabel(m.settingsLiveVoiceKeyLabel()).fill("lab-stand-in-key");
    const save = dialog.getByRole("button", { name: m.settingsLiveVoiceKeySave() });
    await focusOn(save);
    await pressKey(save, "Enter");
    await expect(dialog).toHaveCount(0, { timeout: 20_000 });
    const row = group.locator('[data-live-voice-source="gemini"]');
    await expect(row).toBeVisible();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await regionShot(row, `${OUT}/${TAG}-${scenario}.png`);
    if (scenario === "only-3.1") await regionShot(group, `${OUT}/${TAG}-group-${scenario}.png`);
    if (scenario === "region" && TAG === "after") {
      // Framed on the whole group: a crop on the row alone cuts the group's heading at its left edge.
      for (const width of [1060, 1100, 1140]) {
        await resizeWindow(app, page, { width, height: 1200 });
        const pair = await heroShot(app, page, {
          region: group,
          name: "live-voice-says-why-no-gemini-voice",
          dir: `${OUT}/hero-${width}`,
        });
        console.log(JSON.stringify(pair));
      }
      await resizeWindow(app, page, { width: WIDTH, height: 1200 });
    }
    const words = await row.innerText();
    if (scenario === "region" || scenario === "offered") {
      const menu = row.locator('[aria-haspopup="menu"]');
      await focusOn(menu);
      await pressKey(menu, "Enter");
      await expect(page.locator('[data-menu-item="remove-key"]')).toBeVisible();
      if (scenario === "region") await regionShot(group, `${OUT}/${TAG}-menu-region.png`);
      await pressWindowKey(app, "Escape", []);
      await expect(page.locator('[data-menu-item="remove-key"]')).toHaveCount(0);
      // Google's answer changes, and Settings is opened again as the row asks.
      answer = scenario === "region" ? LISTED : (ANSWERS.region as Answer);
      await pressWindowKey(app, "Escape", []);
      await expect(group).toHaveCount(0);
      const before = asked.length;
      await openGroup();
      await expect.poll(() => asked.length, { timeout: 20_000 }).toBeGreaterThan(before);
      await expect(row).toContainText("Gemini 4 Live");
      await regionShot(row, `${OUT}/${TAG}-${scenario}-opened-again.png`);
      console.log(JSON.stringify({ tag: TAG, scenario, again: await row.innerText() }, null, 1));
    }
    console.log(JSON.stringify({ tag: TAG, scenario, asked, words }, null, 1));
  });
