import { cpSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { SECRET_GIVE_WORDS } from "../../src/shared/secretGive";
import { cardBody } from "./frames";
import { heroShot, regionShot, themed } from "./pictures";
import { asker, homeWithAsker } from "./secretGiveHome";
import { launchSecrets } from "./secretsHarness";
import { shownCard } from "./stack";

const OUT = join(process.cwd(), "test-results", "give-pictures");
const TASK = { id: "pictures-task", title: "Search for bakery suppliers" };
test("pictures", async () => {
  test.setTimeout(300_000);
  for (const one of [
    { id: "search", secret: "Brave Search key", to: { place: "web-search", name: "brave" }, name: "Brave Search", reason: "The supplier search needs it" },
    { id: "discord", secret: "Bakery bot token", to: { place: "discord" }, name: "Discord", reason: "Order alerts go to the bakery's server" },
    { id: "google", secret: "Google client secret", to: { place: "google-client", with: { client: "123456789012-bakery.apps.googleusercontent.com" } }, name: "Google", reason: "The calendar sign-in uses your own client" },
  ]) {
    const app = await launchSecrets({
      userDataDir: homeWithAsker(TASK),
      env: { INFINITARY_BRAVE_SEARCH_URL: "https://api.search.brave.com/res/v1/web/search" },
    });
    try {
      const h = await asker(app, TASK, { label: one.secret, value: "invented_picture_value" });
      console.log(JSON.stringify(await h.give(one.to as never, one.reason, one.id)));
      const card = shownCard(app.page, SECRET_GIVE_WORDS.title(one.secret, one.name));
      await expect(card).toBeVisible();
      console.log(await cardBody(app.page, SECRET_GIVE_WORDS.title(one.secret, one.name)).locator("body").innerText());
      for (const theme of ["dark", "light"] as const) {
        await themed(app.app, app.page, theme);
        await regionShot(card, join(OUT, `card-${one.id}-${theme}.png`));
      }
      await themed(app.app, app.page);
      if (one.id === "search")
        await heroShot(app.app, app.page, { region: card, name: "give-a-secret-to-a-key-field" });
    } finally {
      await app.close();
    }
  }
  cpSync(join(process.cwd(), "release-notes", "pictures"), join(OUT, "hero"), {
    recursive: true,
    filter: (from) => !/\.[a-z]+$/.test(from) || from.includes("give-a-secret-to-a-key-field"),
  });
  throw new Error("Taken: this throwaway run fails so its pictures are kept.");
});
