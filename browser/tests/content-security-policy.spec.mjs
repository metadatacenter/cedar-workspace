import { test, expect, dashboard } from "./fixtures.mjs";

// The entry document carries a Content Security Policy. Nothing Workspace loads may be refused by
// it, and markup that reaches the page cannot run script of its own.
async function recordViolations(page) {
  await page.addInitScript(() => {
    window.__violations = [];
    document.addEventListener("securitypolicyviolation", (event) =>
      window.__violations.push(`${event.effectiveDirective} ${event.blockedURI}`),
    );
  });
}

test("the dashboard and the metadata editor load under the policy", async ({ page, api }) => {
  await recordViolations(page);
  await dashboard(page);
  expect(await page.evaluate(() => window.__violations)).toEqual([]);
  await page.goto("/instances/edit/instance");
  await expect(page.getByLabel("Instance name")).toHaveValue("Study record");
  expect(await page.evaluate(() => window.__violations)).toEqual([]);
});

test("markup that reaches the page runs no script", async ({ page, api }) => {
  await recordViolations(page);
  await dashboard(page);
  await page.evaluate(() => {
    const holder = document.createElement("div");
    holder.innerHTML = '<img src="/missing.png" onerror="window.__ran = true">';
    document.body.append(holder);
  });
  await expect.poll(() => page.evaluate(() => window.__violations.length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__ran)).toBeUndefined();
});

test("a worker started from a blob: address is refused", async ({ page, api }) => {
  await recordViolations(page);
  await dashboard(page);
  // An engine refuses the worker by throwing or by reporting an error on it.
  const answer = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const source = URL.createObjectURL(new Blob(["postMessage('ready')"], { type: "text/javascript" }));
        try {
          const worker = new Worker(source);
          worker.onmessage = (event) => resolve(event.data);
          worker.onerror = () => resolve("refused");
        } catch {
          resolve("refused");
        }
      }),
  );
  expect(answer).toBe("refused");
  await expect.poll(() => page.evaluate(() => window.__violations)).toEqual(["worker-src blob"]);
});
