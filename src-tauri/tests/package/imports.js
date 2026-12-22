export async function measureImports({ directory, cases }) {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const query = selector => document.querySelector(selector);
  const count = () => Number(query('[data-testid="workspace-table"]')?.dataset.totalCount ?? rows().length);
  const rows = () => document.querySelectorAll('[data-testid="workspace-file"]');
  async function until(predicate, label) {
    const start = performance.now();
    while (!predicate()) {
      if (performance.now() - start > 30000) throw Error("Timeout " + label);
      await wait(25);
    }
  }
  await until(() => query(".goal-card"), "objectives");
  query(".goal-card").click();
  await until(() => query(".drop-zone"), "drop zone");

  const results = [];
  for (const item of cases) {
    const { name, count: amount, budgetMs } = item;
    for (const pass of amount === 1 ? ["first", "repeat"] : ["batch"]) {
      // Wait for the previous removal transition, outside the measurement.
      await wait(200);

      const expected = count() + amount;
      const startedAt = Date.now();
      const start = performance.now();
      let previous = start, feedbackMs, stallMs = 0;
      const tick = () => {
        const now = performance.now();
        stallMs = Math.max(stallMs, now - previous);
        previous = now;
        return now - start;
      };
      const heartbeat = setInterval(tick, 16);
      try {
        const sent = window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
          event: "tauri://drag-drop", payload: { paths: [directory + "/" + name] },
        });
        let error;
        sent.catch(reason => { error = String(reason); });
        while (true) {
          await wait(16);
          const elapsed = tick();
          if (error || elapsed > Math.max(15000, budgetMs * 2)) {
            throw Error(name + " failed, count " + count() + "/" + expected + " " + (error || "timeout"));
          }
          const analyzing = query(".import-toast.is-analyzing");
          const visible = count() === expected && rows().length > 0;
          if (analyzing || visible) feedbackMs ??= elapsed;
          if (!visible || analyzing) continue;
          const row = rows()[0];
          if (amount === 1 && row.querySelector(".workspace-identity strong")?.title !== name) continue;
          if (!query(".workspace-actions button.primary-button:not(:disabled)")) continue;
          await sent;
          const readyMs = tick();
          results.push({ name, pass, startedAt, feedbackMs: Math.round(feedbackMs),
            readyMs: Math.ceil(readyMs), stallMs: Math.ceil(stallMs), count: amount, size: item.size });
          break;
        }
      } finally {
        clearInterval(heartbeat);
      }
      if (amount === 1) {
        query(".workspace-remove button:last-child").click();
        await until(() => count() === 0 && !rows().length, "remove " + name);
      }
    }
  }
  return results;
}
