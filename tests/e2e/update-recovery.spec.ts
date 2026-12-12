import { expect, test } from "@playwright/test";

const key = "multi-converter-update-installation";

for (const mode of [
  "completed",
  "interrupted",
  "timeout",
  "different release",
] as const) {
  test("updater recovery / " + mode, async ({ page }) => {
    if (mode === "different release") {
      await page.route("https://api.github.com/**", (route) => route.abort());
    }
    await page.addInitScript(
      ({ key, mode }) => {
        localStorage.setItem("multi-converter-language", "en");
        const calls: string[] = [];
        Object.assign(window, {
          updaterTestCalls: calls,
          __TAURI_INTERNALS__: {
            metadata: {
              currentWindow: { label: "main" },
              currentWebview: { label: "main" },
            },
            transformCallback: () => 1,
            unregisterCallback: () => {},
            invoke: async (name: string) => {
              if (name === "plugin:app|version") return "1.0.7";
              if (name.startsWith("plugin:updater|")) calls.push(name);
              if (name === "plugin:updater|check") {
                await new Promise((resolve) => setTimeout(resolve, 120));
                if (mode === "different release") {
                  return {
                    rid: 10,
                    version: "1.0.9",
                    currentVersion: "1.0.7",
                    body: null,
                  };
                }
                if (mode === "timeout") throw new Error("update-check-timeout");
              }
              return null;
            },
          },
        });
        localStorage.setItem(
          key,
          JSON.stringify({
            version: mode === "completed" ? "1.0.7" : "1.0.8",
            progress: 66,
          }),
        );
      },
      { key, mode },
    );
    await page.goto("/");
    const calls = () =>
      page.evaluate(() => Reflect.get(window, "updaterTestCalls") as string[]);
    if (mode !== "completed")
      await expect.poll(calls).toContain("plugin:updater|check");
    await expect
      .poll(() => page.evaluate((k) => localStorage.getItem(k), key), {
        timeout: 10000,
      })
      .toBeNull();
    if (mode === "different release") {
      await expect(page.getByRole("dialog")).toContainText("1.0.9");
    }
    if (mode === "timeout") {
      await expect(page.getByText(/update check timed out/i)).toBeVisible();
      await expect(
        page.getByText(/Multi-Converter is up to date/i),
      ).toHaveCount(0);
    }
    expect(
      (await calls()).every((name) => name === "plugin:updater|check"),
    ).toBe(true);
  });
}
