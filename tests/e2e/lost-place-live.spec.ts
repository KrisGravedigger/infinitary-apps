import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import electronPath from "electron";
import { joinHome } from "../../src/core/helper/join";
import { captainTurn, renderWake } from "../../src/core/orchestrator/wakes";
import { FIRSTMATE_PERSONA } from "../../src/core/pi/piResources";
import type { TaskView } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import { trackChildTree } from "../helpers/stopChildTree";
import { seedAccountAuth, seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { waitForFirstmateIdle } from "./crew";
import { crewBlock, crewComposer, crewmateView } from "./crewmateTab";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { MOCK_PROVIDER_ID, mockModelsJson } from "./mockModels";
import { type MockProviderServer, type Scenario, startMockProvider } from "./mockProvider";
import { promptInput } from "./prompt";
import { providerMessages, requestToolNames, served } from "./providerRequest";
import { seedQuotaFixture } from "./quotaFixtures";
import { openRecord, RECORD_CARD_SELECTOR } from "./rails";
import { endRunWork, ME, user } from "./runWork";
import { starterFor } from "./starters";
import { showTabByKeys } from "./taskBrowser";
import { focusOn, pressWindowKey, typeInto } from "./windowKeys";

/**
 * A temporary live check, never merged: the built app as the home and the
 * built app as the other computer's work process, each of the version named,
 * through a place lost to a power cut or to a save that failed.
 */

const CHANGE = process.cwd();
const MAIN = process.env.LOST_PLACE_MAIN_APP ?? "";
const KEEP = process.env.LOST_PLACE_KEEP ?? "";
const HOSTED = process.platform === "linux";
const COMPUTER = "Studio Mac";
const GROK = starterFor("xai", "medium");
const TITLE = "Check the rivets";
const SETTLE_MS = 45_000;

type Version = "change" | "main";
const appOf = (version: Version) => (version === "change" ? CHANGE : MAIN);

const partOf = (n: number) => `Please check part ${n}.`;
const heardOf = (n: number) => `Part ${n} is checked.`;

const fromCrewmate = (body: string) =>
  !body.includes(FIRSTMATE_PERSONA) && requestToolNames(body).includes("report");

/** The part a user message asks for; the brief, which names none, is part 1. */
const partAsked = (text: string) =>
  Number([...text.matchAll(/Please check part (\d+)\./g)].at(-1)?.[1] ?? 1);

/** The crewmate's model: it reports each part it is asked for once, and ends its turn. */
const parts: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (isFirstmate || !wantsStream || !fromCrewmate(body)) return undefined;
    const messages = providerMessages(body);
    if (messages.at(-1)?.role === "tool") return { text: "done" };
    const asked = messages.findLast((message) => message.role === "user")?.text ?? "";
    return { calls: [{ name: "report", args: { text: heardOf(partAsked(asked)) } }] };
  };

type Stage = {
  name: string;
  provider: MockProviderServer;
  userDataDir: string;
  homeDir: string;
  me: ReturnType<typeof user>;
  env: Record<string, string>;
  app?: LaunchedApp;
  work?: { child: ChildProcess; stop: () => Promise<void> };
  task: { id: string; key: string };
  said: string[];
};

let stage: Stage | undefined;
const startedAt = Date.now();

function say(on: Stage, line: string): void {
  const words = `+${((Date.now() - startedAt) / 1000).toFixed(1)}s ${line}`;
  on.said.push(words);
  console.log(`[${on.name}] ${words}`);
}

test.afterEach(async () => {
  const on = stage;
  stage = undefined;
  if (!on) return;
  await on.app?.close().catch(() => {});
  await on.work?.stop();
  await on.provider.close();
  await endRunWork();
  const log = join(on.me.dataDir, "work.log");
  const kept = [
    ...on.said,
    "",
    "the home's own lines about the task's place:",
    ...placeLines(on),
    ...(existsSync(log) && test.info().status !== test.info().expectedStatus
      ? ["", "the other computer's log:", readFileSync(log, "utf8")]
      : []),
  ].join("\n");
  await test.info().attach(on.name, { body: kept, contentType: "text/plain" });
  if (KEEP) {
    mkdirSync(KEEP, { recursive: true });
    writeFileSync(join(KEEP, `${on.name}.txt`), `${kept}\n`);
  }
});

/** What each home app that ran wrote, in order. */
const homeLogs = new WeakMap<Stage, string[]>();
const placeLines = (on: Stage) =>
  (homeLogs.get(on) ?? [])
    .flatMap((dir) =>
      ["main.stdout.log", "main.stderr.log"].flatMap((name) =>
        readFileSync(join(dir, name), "utf8").split("\n"),
      ),
    )
    .filter((line) => line.includes("[placed]"))
    .map((line) => `  ${line.replaceAll(on.userDataDir, "<home>").trim()}`);

function projectWithOrigin(): string {
  const root = scratchDir("infinitary-lost-place-project-");
  const origin = join(root, "origin.git");
  const git = (cwd: string, args: string[]) => execFileSync("git", args, { cwd });
  git(root, ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  const website = join(root, "website");
  git(root, ["clone", "--quiet", origin, website]);
  writeFileSync(join(website, "README.md"), "# website\n");
  git(website, ["add", "-A"]);
  git(website, ["-c", "user.name=E2E", "-c", "user.email=e2e@localhost", "commit", "-qm", "start"]);
  git(website, ["push", "--quiet", "origin", "HEAD:main"]);
  return website;
}

function seedKey(dir: string, id: string, key: string): void {
  seedAccountStore(dir, "xai", id);
  seedAccountAuth(dir, "xai", id, { xai: { type: "api_key", key } });
  seedAccountRegistry(dir, [
    { id, providerId: "xai", kind: "api_key", label: id, enabled: true, createdAt: 1 },
  ]);
}

function grokModels(port: number): string {
  const config = JSON.parse(mockModelsJson(port));
  config.providers.xai = {
    ...config.providers[MOCK_PROVIDER_ID],
    models: [{ id: GROK, name: "Mock Grok", input: ["text", "image"] }],
  };
  return JSON.stringify(config);
}

async function openHome(on: Stage, version: Version): Promise<Page> {
  on.app = await launchApp({
    entry: appOf(version),
    userDataDir: on.userDataDir,
    homeDir: on.homeDir,
    reuseMockProvider: on.provider,
    modelsJson: grokModels,
    env: on.env,
  });
  homeLogs.set(on, [...(homeLogs.get(on) ?? []), on.app.diagnosticsDir]);
  await resizeWindow(on.app.app, on.app.page, { width: 1280, height: 860 });
  say(on, `the home starts, on ${version}`);
  return on.app.page;
}

/** The home quits as a person quits it. */
async function quitHome(on: Stage): Promise<void> {
  const closed = await on.app?.close();
  on.app = undefined;
  say(on, `the home quits (${closed})`);
}

/** The home stops at once, as in a power cut; only on a hosted runner, never on a Mac someone uses. */
async function cutHome(on: Stage): Promise<void> {
  if (!HOSTED) return quitHome(on);
  const child = on.app?.app.process();
  if (!child) throw new Error("No home runs.");
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  child.kill("SIGKILL");
  await exited;
  await on.app?.close().catch(() => {});
  on.app = undefined;
  say(on, "the home's process is killed");
}

/** The other computer's own process: the built app's `work run`. */
function startWork(on: Stage, version: Version): void {
  const cwd = scratchDir("infinitary-lost-place-cwd-");
  const child = spawn(electronPath as unknown as string, [appOf(version), "work", "run"], {
    env: { ...on.me.env, INFINITARY_APP_TOOL_COMMANDS: "none" },
    cwd,
    detached: true,
  });
  const log = join(scratchDir("infinitary-lost-place-work-"), "out.txt");
  child.stdout.on("data", (chunk) => appendFileSync(log, chunk));
  child.stderr.on("data", (chunk) => appendFileSync(log, chunk));
  child.stdin.end();
  on.work = { child, stop: trackChildTree(child, cwd) };
  say(on, `the other computer starts, on ${version}`);
}

async function stopWork(on: Stage): Promise<void> {
  const child = on.work?.child;
  if (!child) return;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  child.kill("SIGTERM");
  await exited;
  await on.work?.stop();
  on.work = undefined;
  say(on, "the other computer's app stops");
}

const inReach = async (page: Page) => {
  await expect
    .poll(
      async () =>
        (await page.evaluate(() => window.infinitary.devices.list())).find(
          (device) => device.name === COMPUTER,
        )?.inReach,
      { timeout: 60_000 },
    )
    .toBe(true);
};

const taskOf = (page: Page): Promise<TaskView | undefined> =>
  page.evaluate(
    (title) =>
      window.infinitary.tasks.board().then((board) => board.tasks.find((t) => t.title === title)),
    TITLE,
  );

const reportsOf = async (on: Stage): Promise<string[]> => {
  const detail = await on.app?.page.evaluate(
    (id) => window.infinitary.tasks.detail(id),
    on.task.id,
  );
  return (detail?.events ?? [])
    .map((event) => event.text)
    .filter((text) => /Part \d+ is checked\./.test(text));
};

/** How many times the crewmate's model was asked to begin `n`. */
const turnsFor = (on: Stage, n: number) =>
  on.provider
    .requestBodies()
    .filter(fromCrewmate)
    .map((body) => providerMessages(body).at(-1))
    .filter((last) => last?.role === "user" && partAsked(last.text) === n).length;

const placeFile = (on: Stage) =>
  join(on.userDataDir, "crewmates", on.task.id, "placed", "state.json");
const place = (on: Stage) =>
  existsSync(placeFile(on)) ? readFileSync(placeFile(on), "utf8").trim() : "no file";

const keptHere = (on: Stage): number =>
  existsSync(placeFile(on)) ? JSON.parse(readFileSync(placeFile(on), "utf8")).kept : 0;

/** What the other computer counts of the task's events, from its own file: the newest, and the newest it has let go of. */
function countedThere(on: Stage): { seq: number; kept: number } {
  const file = join(on.me.dataDir, "tasks", on.task.id, "state.json");
  const { seq, kept } = JSON.parse(readFileSync(file, "utf8"));
  return { seq, kept };
}

/** Waits until neither side moves its count any more: the turn's last events are taken and answered. */
async function countsSettled(on: Stage): Promise<void> {
  const now = () => JSON.stringify([place(on), countedThere(on)]);
  await expect(async () => {
    const was = now();
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(now()).toBe(was);
  }).toPass({ timeout: 30_000 });
}

/** The task's Crewmate tab in the home's window, opened when it is not shown. */
async function crewmateTab(on: Stage) {
  const page = on.app?.page;
  if (!page) throw new Error("No home runs.");
  const tab = crewmateView(page, on.task.id);
  if (!(await tab.isVisible())) {
    const record = page.locator(`${RECORD_CARD_SELECTOR}[data-task-record="${on.task.id}"]`);
    if (!(await record.isVisible())) await openRecord(page, on.task.key, on.task.id);
    await showTabByKeys(page, "crewmate");
  }
  await expect(tab).toBeVisible();
  return { page, tab };
}

async function sendFromWindow(on: Stage, n: number): Promise<void> {
  const { page, tab } = await crewmateTab(on);
  const field = crewComposer(tab);
  await focusOn(field);
  await typeInto(field, partOf(n));
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("");
  say(on, `"${partOf(n)}" is sent from the task's Crewmate tab`);
}

async function heard(on: Stage, n: number): Promise<void> {
  await expect
    .poll(async () => (await reportsOf(on)).some((text) => text.includes(heardOf(n))), {
      timeout: 90_000,
    })
    .toBe(true);
  await expect
    .poll(async () => (on.app ? (await taskOf(on.app.page))?.activity : undefined), {
      timeout: 60_000,
    })
    .toBe("idle");
  say(on, `"${heardOf(n)}" is heard; turns begun for it: ${turnsFor(on, n)}`);
}

async function picture(on: Stage, name: string): Promise<void> {
  if (!on.app) return;
  const path = test.info().outputPath(`${on.name}-${name}.png`);
  await on.app.page.screenshot({ path });
  await test.info().attach(name, { path, contentType: "image/png" });
  if (KEEP) {
    mkdirSync(KEEP, { recursive: true });
    copyFileSync(path, join(KEEP, `${on.name}-${name}.png`));
  }
}

/** The home and the other computer as named, with one task there whose first turn has ended. */
async function begin(name: string, home: Version, other: Version): Promise<Stage> {
  process.env.PI_OFFLINE = "1";
  const provider = await startMockProvider({ scenarios: [parts] });
  const userDataDir = scratchDir("infinitary-lost-place-home-");
  seedKey(userDataDir, "acct_home", "disposable-key-home");
  const quota = join(userDataDir, "quota");
  const generatedAt = new Date().toISOString();
  seedQuotaFixture(
    quota,
    { generatedAt, providers: [] },
    {
      generatedAt,
      models: [{ provider: "grok", id: GROK, label: "Mock Grok", effectivePercentRemaining: 80 }],
    },
  );
  const on: Stage = {
    name,
    provider,
    userDataDir,
    homeDir: scratchDir("infinitary-lost-place-user-"),
    me: user(),
    env: { INFINITARY_QUOTA_FIXTURE_DIR: quota },
    task: { id: "", key: "" },
    said: [],
  };
  stage = on;
  const page = await openHome(on, home);
  const { link } = await page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
  mkdirSync(join(on.me.dataDir, "pi-base"), { recursive: true });
  seedKey(on.me.dataDir, "acct_there", "disposable-key-there");
  writeFileSync(join(on.me.dataDir, "pi-base", "models.json"), grokModels(provider.port));
  const joined = await joinHome({
    text: link,
    dataDir: on.me.dataDir,
    io: { say: () => {}, ask: async () => "yes" },
    // Another user of this computer, as the home asks of work beside it.
    device: { name: COMPUTER, user: { name: "builder", uid: ME.uid + 1 } },
    timeoutMs: 20_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  startWork(on, other);
  await inReach(page);
  const { repo } = await page.evaluate(
    async ({ path, device }) => {
      const result = await window.infinitary.repos.setup({ kind: "adopt", path, name: "website" });
      await window.infinitary.devices.runsOn(result.repo.id, device);
      return result;
    },
    { path: projectWithOrigin(), device: joined.grant.deviceId },
  );

  await waitForFirstmateIdle(page);
  const words = "Check the rivets on the website.";
  const answer = provider.scriptFirstmateTurn(
    served({ kind: "user", origin: "captain", body: renderWake(captainTurn(words, false)) }),
    [
      {
        name: "spawn_crewmate",
        args: {
          title: TITLE,
          goal: "The rivets are checked.",
          user_words: words,
          repo_id: repo.id,
          shape: { skipped_plan_because: "One look" },
        },
      },
    ],
  );
  const input = promptInput(page);
  if (!on.app) throw new Error("No home runs.");
  await pressWindowKey(on.app.app, "l", ["meta"]);
  await expect(input).toBeFocused();
  await typeInto(input, words);
  await input.press("Enter");
  await expect.poll(answer.outcome, { timeout: 30_000 }).toMatchObject({ state: "closed" });
  await expect
    .poll(async () => (await taskOf(page))?.executionDeviceId, { timeout: 90_000 })
    .toBe(joined.grant.deviceId);
  const task = await taskOf(page);
  on.task = { id: task?.id ?? "", key: task?.key ?? "" };
  await heard(on, 1);
  return on;
}

type Loss = "older place" | "no place" | "failed save";

/** A turn whose end the home hears and whose saved place it then has not. */
async function losePlace(on: Stage, loss: Loss, home: Version): Promise<void> {
  const before = `${placeFile(on)}.before`;
  await expect.poll(() => keptHere(on)).toBeGreaterThan(0);
  await countsSettled(on);
  copyFileSync(placeFile(on), before);
  const earlier = keptHere(on);
  say(on, `the home's saved place: ${place(on)}`);
  if (loss === "failed save") {
    chmodSync(placeFile(on), 0o400);
    say(on, "the home's place file refuses writes");
  }
  await sendFromWindow(on, 2);
  await heard(on, 2);
  await countsSettled(on);
  if (loss === "failed save") {
    await expect.poll(() => placeLines(on).join("\n")).toContain("could not keep");
    // Before the change the home says the turn is kept all the same, and the other computer lets go of it.
    if (home === "main") await expect.poll(() => countedThere(on).kept).toBeGreaterThan(earlier);
    else expect(countedThere(on).kept).toBe(earlier);
  } else {
    // The defect needs both: the place saved, and that computer told so, before the power goes.
    await expect.poll(() => keptHere(on)).toBeGreaterThan(earlier);
    await expect.poll(() => countedThere(on).kept).toBe(keptHere(on));
  }
  say(
    on,
    `the home's saved place: ${place(on)}; the other computer has counted ${countedThere(on).seq} events and let go of those up to ${countedThere(on).kept}`,
  );
  if (loss === "failed save") {
    expect(keptHere(on)).toBe(earlier);
    await quitHome(on);
    chmodSync(placeFile(on), 0o600);
    say(on, "the home's place file takes writes again");
  } else {
    const letGo = countedThere(on).kept;
    await cutHome(on);
    if (loss === "no place") rmSync(placeFile(on));
    else copyFileSync(before, placeFile(on));
    expect(letGo).toBeGreaterThan(keptHere(on));
    say(on, `the power cut leaves the home's saved place: ${place(on)}`);
  }
}

/** The home on the change says its place is behind what the other computer has let go of. */
async function catchesUp(on: Stage): Promise<void> {
  await expect
    .poll(() => placeLines(on).join("\n"), { timeout: 60_000 })
    .toMatch(/is behind what .* has let go of/);
  say(on, "the home says its place is behind what the other computer has let go of");
}

async function silent(on: Stage, n: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  expect(turnsFor(on, n)).toBe(0);
  expect((await reportsOf(on)).some((text) => text.includes(heardOf(n)))).toBe(false);
  say(on, `${SETTLE_MS / 1000} seconds later no turn has begun for "${partOf(n)}"`);
}

async function goesOn(on: Stage, n: number): Promise<void> {
  await heard(on, n);
  expect(turnsFor(on, n)).toBe(1);
  const { tab } = await crewmateTab(on);
  await expect(
    crewBlock(tab, "report")
      .filter({ hasText: heardOf(n) })
      .last(),
  ).toBeVisible();
  say(on, `"${heardOf(n)}" shows as a report in the task's Crewmate tab`);
  say(on, `reports in the task's record: ${JSON.stringify(await reportsOf(on))}`);
}

const HEARD: { name: string; loss: Loss; other: Version }[] = [
  { name: "power-cut-older-place", loss: "older place", other: "change" },
  { name: "power-cut-no-place", loss: "no place", other: "change" },
  { name: "failed-save", loss: "failed save", other: "change" },
  { name: "older-other-computer", loss: "failed save", other: "main" },
];

for (const { name, loss, other } of HEARD) {
  test(`with the change, ${name}: the next message is heard`, async () => {
    test.skip(other === "main" && !MAIN, "needs main's build");
    test.setTimeout(600_000);
    const on = await begin(name, "change", other);
    await losePlace(on, loss, "change");
    await inReach(await openHome(on, "change"));
    if (loss !== "failed save") await catchesUp(on);
    await sendFromWindow(on, 3);
    await goesOn(on, 3);
    await picture(on, "heard");
    await sendFromWindow(on, 4);
    await goesOn(on, 4);
  });
}

for (const loss of ["older place", "failed save"] as const) {
  const name = `already-stuck-${loss === "failed save" ? "failed-save" : "power-cut"}`;
  test(`on main, ${name}: the next message is not heard until both sides start on the change`, async () => {
    test.skip(!MAIN, "needs main's build");
    test.setTimeout(600_000);
    const on = await begin(name, "main", "main");
    await losePlace(on, loss, "main");
    await inReach(await openHome(on, "main"));
    await sendFromWindow(on, 3);
    await silent(on, 3);
    await picture(on, "main-silent");

    await quitHome(on);
    await stopWork(on);
    startWork(on, "change");
    await inReach(await openHome(on, "change"));
    await catchesUp(on);
    await goesOn(on, 3);
    await picture(on, "change-heard");
  });
}
