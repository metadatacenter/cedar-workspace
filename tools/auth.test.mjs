import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { test } from "node:test";
import assert from "node:assert/strict";
const module = await readFile(
  new URL("../app/scripts/handlers/KeycloakUserHandler.js", import.meta.url),
  "utf8",
);
// The handler imports the adapter the Angular build copies from keycloak-js. Each test supplies a
// stand-in for that import, so the handler runs as a script with Keycloak already in scope.
const adapterImport = 'import Keycloak from "/workspace-build/keycloak/keycloak.js";\n';
const source = module.replace(adapterImport, "");
function setup(window = {
  cedarAuthUrl: "https://auth.example/",
  location: { origin: "https://workspace.example" },
}) {
  const calls = { errors: [] };
  const keycloak = {
    init: async (options) => {
      calls.init = options;
      return true;
    },
    logout: async (options) => {
      calls.logout = options;
    },
    updateToken: async (seconds) => {
      calls.seconds = seconds;
      return true;
    },
    token: "test-token",
    tokenParsed: { sub: "test" },
  };
  const context = {
    console: { error: (...args) => calls.errors.push(args) },
    window,
    Keycloak: function (options) {
      if (!new.target) throw new TypeError("keycloak-js 26 is a class");
      calls.options = options;
      return keycloak;
    },
  };
  vm.runInNewContext(source, context);
  return { handler: new context.window.KeycloakUserHandler(), calls, keycloak };
}
test("the handler imports keycloak-js from where the Angular build puts it", async () => {
  assert.ok(module.includes(adapterImport));
  const angular = JSON.parse(
    await readFile(new URL("../angular.json", import.meta.url), "utf8"),
  );
  const assets = Object.values(angular.projects)[0].architect.build.options.assets;
  const adapter = assets.find((asset) => asset.input === "node_modules/keycloak-js/lib");
  assert.equal(adapter.output, "keycloak");
  assert.match(adapter.glob, /\bkeycloak\b/);
  assert.equal(angular.projects[Object.keys(angular.projects)[0]].architect.build.options.deployUrl,
    "/workspace-build/");
});
test("auth URL trims the slash and silent SSO stays on the Workspace origin", async () => {
  const { handler, calls } = setup();
  let authenticated;
  await handler.initUserHandler(
    (value) => (authenticated = value),
    () => assert.fail(),
  );
  assert.equal(authenticated, true);
  assert.equal(calls.options.url, "https://auth.example");
  assert.equal(
    calls.init.silentCheckSsoRedirectUri,
    "https://workspace.example/silent-check-sso.html",
  );
  assert.equal(calls.init.pkceMethod, "S256");
});
test("without a configured address the sign-in host replaces the application's own", () => {
  const signIn = (address) => {
    const { protocol, hostname, port, origin } = new URL(address);
    const { calls } = setup({ location: { protocol, hostname, port, origin } });
    return calls.options.url;
  };
  assert.equal(signIn("https://cedar.metadatacenter.orgx"), "https://auth.metadatacenter.orgx");
  assert.equal(signIn("https://workspace.metadatacenter.org"), "https://auth.metadatacenter.org");
  assert.equal(signIn("https://workspace-next.staging.metadatacenter.org"), "https://auth.staging.metadatacenter.org");
  assert.equal(signIn("http://localhost:4201"), "http://localhost:4201");
  assert.equal(signIn("http://127.0.0.1:4201"), "http://127.0.0.1:4201");
});
test("refresh failure reaches the host instead of silently continuing", async () => {
  const { handler, keycloak } = setup();
  keycloak.updateToken = async () => {
    throw new Error("expired");
  };
  let failed = false;
  await handler.refreshToken(
    30,
    () => assert.fail(),
    () => (failed = true),
  );
  assert.equal(failed, true);
});
test("logout returns the identity provider promise to the Angular host", async () => {
  const { handler, keycloak } = setup();
  keycloak.logout = async () => {
    throw new Error("unavailable");
  };
  await assert.rejects(
    handler.doLogout({ redirectUri: "https://workspace.example/" }),
    /unavailable/,
  );
});

test("initialization retains the original adapter failure in diagnostics and the callback", async () => {
  const { handler, keycloak, calls } = setup();
  const error = new Error("Timeout when waiting for 3rd party check iframe message.");
  keycloak.init = async () => { throw error; };
  let received;
  await handler.initUserHandler(() => assert.fail(), value => { received = value; });
  assert.equal(received, error);
  assert.deepEqual(calls.errors, [["CEDAR authentication initialization failed", error]]);
  assert.equal(JSON.stringify(calls.errors).includes(keycloak.token), false);
});
test("uses a configured Keycloak client ID when supplied and defaults to cedar-angular-app", () => {
  assert.equal(setup().calls.options.clientId, "cedar-angular-app");
  assert.equal(
    setup({
      cedarAuthUrl: "https://auth.example/",
      location: { origin: "https://workspace.example" },
      cedarKeycloakClientId: "cedar-workspace",
    }).calls.options.clientId,
    "cedar-workspace",
  );
});
