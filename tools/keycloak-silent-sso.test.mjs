import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { workspaceKeycloak } from "./keycloak-silent-sso.mjs";

const root = new URL("../", import.meta.url);
const adapter = "node_modules/keycloak-js/lib/keycloak.js";
const original = await readFile(new URL(adapter, root), "utf8");
const prepared = workspaceKeycloak(original);
const origin = "https://workspace.example";
const redirectUri = origin + "/silent-sso-return.html";
const marker = "cedar-silent-sso-return";

test("staging adapts only the reviewed client, including when repeated", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "workspace-sso-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const path of [adapter, "tools/stage-workspace.mjs", "tools/keycloak-silent-sso.mjs"]) {
    await cp(new URL(path, root), join(dir, path));
  }
  await mkdir(join(dir, ".workspace-build/keycloak"), { recursive: true });
  await writeFile(join(dir, ".workspace-build/index.html"), "<!doctype html>");
  await writeFile(join(dir, ".workspace-build/keycloak/keycloak.js"), original);
  for (let i = 0; i < 2; i++) {
    execFileSync(process.execPath, [join(dir, "tools/stage-workspace.mjs")]);
    assert.equal(await readFile(join(dir, "app/workspace-build/keycloak/keycloak.js"), "utf8"), prepared);
    assert.equal(await readFile(join(dir, adapter), "utf8"), original);
  }
  assert.throws(() => workspaceKeycloak(original + "// updated"), /Review/);
  const html = await readFile(new URL("app/silent-sso-return.html", root), "utf8");
  assert.match(html, /<meta charset="utf-8">/);
  assert.match(html, /default-src 'none'/);
  assert.ok(html.includes(`<body id="${marker}">`));
  assert.doesNotMatch(html, /<script\b/i);
});

// Exercise the actual staged method with just the Keycloak request and validation
// boundaries stubbed. The child cannot run scripts or send a message to the page.
function setup({ href = redirectUri + "#code=abc", id = marker, oauth = { valid: true, redirectUri }, load = true } = {}) {
  const frame = {
    setAttribute(name, value) { this[name] = value; },
    contentWindow: { location: { href } },
    contentDocument: { body: { id } },
    remove() { this.removed = true; },
  };
  const document = {
    createElement: () => frame,
    body: { appendChild: () => { if (load) frame.onload(); } },
  };
  const method = prepared.slice(prepared.indexOf("  async #checkSsoSilently ()"), prepared.indexOf("\n  #parseCallback (url)"));
  const client = vm.runInNewContext(`new class {
    ${method}
    silentCheckSsoRedirectUri = location.origin + '/silent-check-sso.html'
    messageReceiveTimeout = 20
    check() { return this.#checkSsoSilently() }
    createLoginUrl(options) { this.request = options; return 'https://auth.example/' }
    #parseCallback(url) { this.callback = url; return oauth }
    #processCallback(value) { this.processed = value }
  }`, { URL, document, location: { origin }, oauth, setTimeout, clearTimeout });
  return { frame, client };
}

test("silent sign-in reads the passive return and hands the validated response back to Keycloak", async () => {
  const { client, frame } = setup();
  await client.check();
  assert.equal(frame.sandbox, "allow-same-origin");
  assert.equal(client.request.prompt, "none");
  assert.equal(client.request.redirectUri, redirectUri);
  assert.equal(client.callback, redirectUri + "#code=abc");
  assert.equal(client.processed.valid, true);
  assert.equal(frame.removed, true);
});

test("silent sign-in rejects unexpected pages, invalid state, and timeouts and always removes the frame", async () => {
  for (const options of [
    { href: "https://other.example/silent-sso-return.html" },
    { href: origin + "/dashboard" },
    { id: "error-page" },
    { oauth: { valid: false, redirectUri } },
    { oauth: { valid: true, redirectUri: origin + "/" } },
    { load: false },
  ]) {
    const { client, frame } = setup(options);
    await assert.rejects(client.check(), /Unexpected|Invalid|timed out/);
    assert.equal(client.processed, undefined);
    assert.equal(frame.removed, true);
  }
});
