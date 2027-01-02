import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, cp, readFile, rm, mkdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { devNull, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
const root = fileURLToPath(new URL("../", import.meta.url));
test("deployment configuration completes writes and preserves explicit split origins", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cedar-workspace-config-"));
  try {
    await mkdir(join(dir, "tools"));
    await cp(
      join(root, "tools/workspace.mjs"),
      join(dir, "tools/workspace.mjs"),
    );
    await cp(join(root, "app/config/src"), join(dir, "app/config/src"), {
      recursive: true,
    });
    const env = {
      ...process.env,
      CEDAR_FRONTEND_BEHAVIOR: "server",
      CEDAR_FRONTEND_TARGET: "fixture",
      CEDAR_FRONTEND_fixture_UI_HOST: "ui.example",
      CEDAR_FRONTEND_fixture_REST_HOST: "api.example",
      CEDAR_VERSION: "1.2.3-test",
      CEDAR_VERSION_MODIFIER: "",
      CEDAR_GA4_TRACKING_ID: "",
      CEDAR_SOURCE_COMMIT: "1".repeat(40),
      CEDAR_WORKSPACE_FRONTEND_URL: "https://workspace.example",
      CEDAR_TEMPLATE_DESIGNER_FRONTEND_URL: "https://designer.example",
      CEDAR_AUTH_URL: "https://auth.example",
    };
    execFileSync(
      process.execPath,
      [join(dir, "tools/workspace.mjs"), "configure"],
      { env, stdio: "pipe", timeout: 20000 },
    );
    const config = JSON.parse(
      await readFile(join(dir, "app/config/url-service.conf.json"), "utf8"),
    );
    assert.equal(config.workspaceFrontend, "https://workspace.example");
    assert.equal(config.templateDesignerFrontend, "https://designer.example");
    assert.equal(config.resourceRestAPI, "https://resource.api.example");
    assert.equal("messagingRestAPI" in config, false);
    const cee = JSON.parse(
      await readFile(
        join(dir, "app/config/embeddable-editor-config.json"),
        "utf8",
      ),
    );
    assert.equal(cee.terminologyBaseUrl, "https://terminology.api.example/");
    const context = { window: {} };
    vm.runInNewContext(
      await readFile(join(dir, "app/config/version.js"), "utf8"),
      context,
    );
    assert.equal(context.window.cedarCeeHostFonts, false);
    assert.equal(context.window.cedarSourceCommit, "1".repeat(40));
    assert.equal(context.window.cedarAuthUrl, "https://auth.example");
    assert.equal(context.window.cedarDevelopmentMode, false);
    const { configure, copyCee } = await import("./workspace.mjs");
    const installed = join(dir, "node_modules/cedar-embeddable-editor");
    await mkdir(installed, { recursive: true });
    await writeFile(
      join(installed, "cedar-embeddable-editor.js"),
      "standalone",
    );
    const hosted = "cedar-embeddable-editor.host-fonts.js";
    await writeFile(join(installed, hosted), "host fonts");
    await configure(dir, env);
    await copyCee(dir);
    vm.runInNewContext(
      await readFile(join(dir, "app/config/version.js"), "utf8"),
      context,
    );
    assert.equal(context.window.cedarCeeHostFonts, true);
    const stagedDir = join(
      dir,
      "app/third_party_components/cedar-embeddable-editor",
    );
    const staged = join(stagedDir, hosted);
    const stagedStandalone = join(stagedDir, "cedar-embeddable-editor.js");
    assert.equal(await readFile(staged, "utf8"), "host fonts");
    await assert.rejects(readFile(stagedStandalone), { code: "ENOENT" });
    await rm(join(installed, hosted));
    await configure(dir, env);
    await copyCee(dir);
    vm.runInNewContext(
      await readFile(join(dir, "app/config/version.js"), "utf8"),
      context,
    );
    assert.equal(context.window.cedarCeeHostFonts, false);
    assert.equal(await readFile(stagedStandalone, "utf8"), "standalone");
    await assert.rejects(readFile(staged), { code: "ENOENT" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("server configuration leaves a clean checkout clean", async () => {
  // The native server build refuses a dirty checkout. The reactor tests a copy
  // without .git, so the checkout is rebuilt here from the ignore rules.
  const { configure } = await import("./workspace.mjs");
  const dir = await mkdtemp(join(tmpdir(), "workspace-clean-"));
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: "1" },
    });
  try {
    await cp(join(root, ".gitignore"), join(dir, ".gitignore"));
    await cp(join(root, "app/config"), join(dir, "app/config"), {
      recursive: true,
    });
    git("init", "-q");
    git("add", "-A");
    const before = git("status", "--porcelain", "--untracked-files=normal");
    await configure(dir, {
      CEDAR_FRONTEND_BEHAVIOR: "server",
      CEDAR_FRONTEND_TARGET: "fixture",
      CEDAR_FRONTEND_fixture_UI_HOST: "ui.example",
      CEDAR_FRONTEND_fixture_REST_HOST: "api.example",
      CEDAR_VERSION: "1.2.3-test",
      CEDAR_VERSION_MODIFIER: "",
      CEDAR_GA4_TRACKING_ID: "",
      CEDAR_SOURCE_COMMIT: "3".repeat(40),
    });
    const cee = JSON.parse(
      await readFile(
        join(dir, "app/config/embeddable-editor-config.json"),
        "utf8",
      ),
    );
    assert.equal(cee.bridgeBaseUrl, "https://bridge.api.example/");
    assert.equal(
      git("status", "--porcelain", "--untracked-files=normal"),
      before,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("staging preserves the served entry when a build lacks its entry document", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cedar-workspace-stage-"));
  try {
    await mkdir(join(dir, "tools"));
    await cp(
      join(root, "tools/stage-workspace.mjs"),
      join(dir, "tools/stage-workspace.mjs"),
    );
    await mkdir(join(dir, ".workspace-build"));
    await mkdir(join(dir, "app/workspace-build"), { recursive: true });
    await writeFile(
      join(dir, "app/workspace-build/index.html"),
      "previous working entry",
    );
    await writeFile(join(dir, ".workspace-build/main-new.js"), "new asset");
    assert.throws(() =>
      execFileSync(process.execPath, [join(dir, "tools/stage-workspace.mjs")], {
        stdio: "pipe",
      }),
    );
    assert.equal(
      await readFile(join(dir, "app/workspace-build/index.html"), "utf8"),
      "previous working entry",
    );
    await assert.rejects(readFile(join(dir, "app/index.html")), { code: "ENOENT" });
    await writeFile(
      join(dir, ".workspace-build/index.html"),
      '<script src="main-new.js"></script>',
    );
    execFileSync(process.execPath, [join(dir, "tools/stage-workspace.mjs")]);
    // Every route is served the entry document itself.
    assert.equal(
      await readFile(join(dir, "app/index.html"), "utf8"),
      '<script src="main-new.js"></script>',
    );
    assert.equal(
      await readFile(join(dir, "app/workspace-build/main-new.js"), "utf8"),
      "new asset",
    );
    assert.match(
      await readFile(join(dir, "app/workspace-build/index.html"), "utf8"),
      /main-new.js/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("staging serves the build without its module graph, which stays beside the build", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cedar-workspace-stage-"));
  try {
    await mkdir(join(dir, "tools"));
    await cp(
      join(root, "tools/stage-workspace.mjs"),
      join(dir, "tools/stage-workspace.mjs"),
    );
    await mkdir(join(dir, ".workspace-build"));
    await mkdir(join(dir, "app/workspace-build"), { recursive: true });
    // An earlier staging published the graph.
    await writeFile(join(dir, "app/workspace-build/browser-stats.json"), "{}");
    await writeFile(join(dir, ".workspace-build/browser-stats.json"), "{}");
    await writeFile(join(dir, ".workspace-build/main-new.js"), "new asset");
    await writeFile(
      join(dir, ".workspace-build/index.html"),
      '<script src="main-new.js"></script>',
    );
    execFileSync(process.execPath, [join(dir, "tools/stage-workspace.mjs")]);
    assert.equal(
      await readFile(join(dir, "app/workspace-build/main-new.js"), "utf8"),
      "new asset",
    );
    await assert.rejects(
      readFile(join(dir, "app/workspace-build/browser-stats.json")),
      { code: "ENOENT" },
    );
    assert.equal(
      await readFile(join(dir, ".workspace-build/browser-stats.json"), "utf8"),
      "{}",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
// Stage one build from a fresh .workspace-build holding the given files, as Angular writes it.
async function stageBuild(dir, build) {
  await rm(join(dir, ".workspace-build"), { recursive: true, force: true });
  for (const [path, body] of Object.entries(build)) {
    await mkdir(join(dir, ".workspace-build", path, ".."), { recursive: true });
    await writeFile(join(dir, ".workspace-build", path), body);
  }
  execFileSync(process.execPath, [join(dir, "tools/stage-workspace.mjs")]);
}
async function servedBuild(dir) {
  const { readdir } = await import("node:fs/promises");
  const served = await readdir(join(dir, "app/workspace-build"), { recursive: true, withFileTypes: true });
  return served
    .filter((entry) => !entry.isDirectory())
    .map((entry) => join(entry.parentPath, entry.name).slice(join(dir, "app/workspace-build/").length))
    .sort();
}
const build = (name) => ({
  "index.html": `<script src="main-${name}.js"></script>`,
  [`main-${name}.js`]: `import("./chunk-${name}.js")`,
  [`chunk-${name}.js`]: name,
  [`media/font-${name}.woff2`]: name,
  "keycloak/silent-check-sso.html": "same in every build",
});
test("staging keeps the build it replaces and removes every older one", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cedar-workspace-stage-"));
  try {
    await mkdir(join(dir, "tools"));
    await cp(join(root, "tools/stage-workspace.mjs"), join(dir, "tools/stage-workspace.mjs"));
    for (const name of ["a", "b", "c"]) await stageBuild(dir, build(name));
    assert.deepEqual(await servedBuild(dir), [
      "chunk-b.js",
      "chunk-c.js",
      "index.html",
      "keycloak/silent-check-sso.html",
      "main-b.js",
      "main-c.js",
      "media/font-b.woff2",
      "media/font-c.woff2",
      "staged-files.json",
    ]);
    assert.match(await readFile(join(dir, "app/workspace-build/index.html"), "utf8"), /main-c/);
    // A directory that only older builds used goes with them.
    await stageBuild(dir, { "index.html": "d", "main-d.js": "d" });
    await stageBuild(dir, { "index.html": "e", "main-e.js": "e" });
    assert.deepEqual(await servedBuild(dir), ["index.html", "main-d.js", "main-e.js", "staged-files.json"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("a first staging removes nothing, and staging one build twice serves that build alone", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cedar-workspace-stage-"));
  try {
    await mkdir(join(dir, "tools"));
    await cp(join(root, "tools/stage-workspace.mjs"), join(dir, "tools/stage-workspace.mjs"));
    // Assets of builds staged before staging kept a record of its files.
    await mkdir(join(dir, "app/workspace-build"), { recursive: true });
    await writeFile(join(dir, "app/workspace-build/main-old.js"), "old");
    await stageBuild(dir, build("a"));
    assert.ok((await servedBuild(dir)).includes("main-old.js"));
    await stageBuild(dir, build("a"));
    const once = await servedBuild(dir);
    assert.deepEqual(once, [
      "chunk-a.js",
      "index.html",
      "keycloak/silent-check-sso.html",
      "main-a.js",
      "media/font-a.woff2",
      "staged-files.json",
    ]);
    // A host whose history differs serves the same tree once it has staged the build twice.
    await stageBuild(dir, build("b"));
    await stageBuild(dir, build("a"));
    await stageBuild(dir, build("a"));
    assert.deepEqual(await servedBuild(dir), once);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("installed lock and packed source contain no retired runtime or vendor tree", async () => {
  const lock = JSON.parse(
    await readFile(join(root, "package-lock.json"), "utf8"),
  );
  for (const name of [
    "angular",
    "angular-route",
    "angular-mocks",
    "jquery",
    "requirejs",
    "karma",
    "gulp",
    "gulp-connect",
    "gulp-replace",
    "websocket-driver",
  ])
    assert.equal(
      Object.keys(lock.packages).some(
        (path) =>
          path.endsWith("/node_modules/" + name) ||
          path === "node_modules/" + name,
      ),
      false,
      name,
    );
  const output = execFileSync(
    "npm",
    ["pack", "--dry-run", "--json", "--ignore-scripts"],
    {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 30000,
    },
  );
  const files = JSON.parse(output)[0].files.map((file) => file.path);
  const retired =
    /^(app\/(bower_components|less|fonts|media|resources)\/|app\/(legacy\.html|require-config\.js|test-require-config\.js)$|karma\.conf\.js$|bower\.json$)/;
  assert.deepEqual(
    files.filter((file) => retired.test(file)),
    [],
  );
  assert.deepEqual(
    files.filter(
      (file) =>
        file.startsWith("app/scripts/") &&
        !/^app\/scripts\/handlers\/KeycloakUserHandler\.js$/.test(
          file,
        ),
    ),
    [],
  );
  // The image configures itself from the template; a packed output would carry one environment's hosts.
  assert.deepEqual(
    files.filter((file) => /^app\/config\/[^/]+$/.test(file)),
    [],
  );
  // Staging publishes the entry document; a package carries none of its own.
  assert.ok(!files.includes("app/index.html"));
  for (const required of [
    "src/main.ts",
    "src/index.html",
    "angular.json",
    "tools/workspace.mjs",
    "app/config/src/embeddable-editor-config.json",
    "app/scripts/handlers/KeycloakUserHandler.js",
    "tools/keycloak-silent-sso.mjs",
    "app/silent-sso-return.html",
    "app/silent-check-sso.html",
    "app/silent-check-sso.js",
    "app/img/cedar-logo-main.png",
  ])
    assert.ok(files.includes(required), required);
});

test("static server supports routes and HEAD without exposing missing assets or symlinks", async () => {
  const { staticServer } = await import("./workspace.mjs");
  const { symlink } = await import("node:fs/promises");
  const dir = await mkdtemp(join(tmpdir(), "workspace-http-"));
  await mkdir(join(dir, "app"));
  await writeFile(
    join(dir, "app/index.html"),
    "<cedar-workspace></cedar-workspace>",
  );
  await writeFile(join(dir, "app/main.js"), 'console.log("ok")');
  await writeFile(join(dir, "secret.txt"), "private");
  await symlink(join(dir, "secret.txt"), join(dir, "app/leak.txt"));
  const server = staticServer(join(dir, "app"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.match(
      await (await fetch(origin + "/instances/edit/example")).text(),
      /cedar-workspace/,
    );
    const asset = await fetch(origin + "/main.js", { method: "HEAD" });
    assert.equal(asset.headers.get("content-type"), "text/javascript");
    assert.equal(asset.headers.get("cache-control"), "no-store");
    assert.equal(await asset.text(), "");
    assert.equal((await fetch(origin + "/missing.js")).status, 404);
    assert.equal((await fetch(origin + "/leak.txt")).status, 403);
    assert.equal((await fetch(origin + "/.git/config")).status, 403);
    assert.equal((await fetch(origin + "/", { method: "POST" })).status, 405);
    assert.equal((await fetch(origin + "/%zz")).status, 400);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});

test("configuration rejects missing deployment identity and safely quotes values", async () => {
  const { configure } = await import("./workspace.mjs");
  const dir = await mkdtemp(join(tmpdir(), "workspace-config-"));
  try {
    await cp(join(root, "app/config/src"), join(dir, "app/config/src"), {
      recursive: true,
    });
    const env = {
      CEDAR_FRONTEND_BEHAVIOR: "server",
      CEDAR_FRONTEND_TARGET: "fixture",
      CEDAR_FRONTEND_fixture_UI_HOST: "ui.example",
      CEDAR_FRONTEND_fixture_REST_HOST: "api.example",
    };
    await assert.rejects(configure(dir, env), /source commit/);
    Object.assign(env, {
      CEDAR_SOURCE_COMMIT: "2".repeat(40),
      CEDAR_VERSION: 'quoted"\\\nversion',
      CEDAR_VERSION_MODIFIER: "",
      CEDAR_GA4_TRACKING_ID: "",
    });
    await configure(dir, env);
    const context = { window: {} };
    vm.runInNewContext(
      await readFile(join(dir, "app/config/version.js"), "utf8"),
      context,
    );
    assert.equal(context.window.cedarVersion, env.CEDAR_VERSION);
    await assert.rejects(
      configure(dir, { ...env, CEDAR_FRONTEND_BEHAVIOR: "invalid" }),
      /Invalid/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a development start records the commit, dirty state and served tree it serves", async () => {
  const { writeBuildInfo } = await import("./workspace.mjs");
  const { createHash } = await import("node:crypto");
  const dir = await mkdtemp(join(tmpdir(), "workspace-build-info-"));
  const git = (...args) =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      {
        cwd: dir,
        encoding: "utf8",
      },
    ).trim();
  const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
  try {
    assert.equal(await writeBuildInfo(dir, {}), null);
    await mkdir(join(dir, "app/config"), { recursive: true });
    await writeFile(join(dir, "package.json"), '{"version":"9.9.9"}');
    await writeFile(join(dir, "app/index.html"), "<html></html>");
    await writeFile(join(dir, "app/a b.js"), "a");
    await writeFile(join(dir, "app/config/build-info.json"), '{"stale":true}');
    git("init", "-q");
    git("add", "package.json", "app/index.html", "app/a b.js");
    git("commit", "-q", "-m", "fixture");
    const info = await writeBuildInfo(dir, { CEDAR_VERSION_MODIFIER: "-x" });
    const manifest =
      `${digest("a")}  app/a b.js\n` +
      `${digest("<html></html>")}  app/index.html\n`;
    assert.deepEqual(info, {
      application: "cedar-workspace",
      version: "9.9.9",
      versionModifier: "-x",
      sourceCommit: git("rev-parse", "HEAD"),
      sourceDirty: false,
      bundleSha256: digest(manifest),
    });
    assert.deepEqual(
      JSON.parse(
        await readFile(join(dir, "app/config/build-info.json"), "utf8"),
      ),
      info,
    );
    await writeFile(join(dir, "app/index.html"), "<html>edited</html>");
    assert.equal((await writeBuildInfo(dir, {})).sourceDirty, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("configure rejects malformed, insecure or credential-bearing deployment origins", async () => {
  const { configure } = await import("./workspace.mjs");
  const dir = await mkdtemp(join(tmpdir(), "workspace-bad-url-"));
  try {
    await cp(join(root, "app/config/src"), join(dir, "app/config/src"), {
      recursive: true,
    });
    const base = {
      CEDAR_FRONTEND_BEHAVIOR: "server",
      CEDAR_FRONTEND_TARGET: "prod",
      CEDAR_FRONTEND_prod_UI_HOST: "ui.example",
      CEDAR_FRONTEND_prod_REST_HOST: "api.example",
      CEDAR_VERSION: "1.2.3-test",
      CEDAR_VERSION_MODIFIER: "",
      CEDAR_GA4_TRACKING_ID: "",
      CEDAR_SOURCE_COMMIT: "1".repeat(40),
    };
    await assert.rejects(
      configure(dir, { ...base, CEDAR_WORKSPACE_FRONTEND_URL: "http://workspace.example" }),
      /Invalid CEDAR_WORKSPACE_FRONTEND_URL protocol/,
    );
    await assert.rejects(
      configure(dir, { ...base, CEDAR_WORKSPACE_FRONTEND_URL: "https://u:p@workspace.example" }),
      /Invalid CEDAR_WORKSPACE_FRONTEND_URL/,
    );
    await assert.rejects(
      configure(dir, { ...base, CEDAR_AUTH_URL: "not-a-url" }),
      /Invalid CEDAR_AUTH_URL/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("clean staging prunes even the replaced build for deterministic deployment payloads", async () => {
  const dir = await mkdtemp(join(tmpdir(), "workspace-stage-clean-"));
  try {
    await mkdir(join(dir, "tools"), { recursive: true });
    await cp(join(root, "tools/stage-workspace.mjs"), join(dir, "tools/stage-workspace.mjs"));
    const build = async (chunk) => {
      await rm(join(dir, ".workspace-build"), { recursive: true, force: true });
      await mkdir(join(dir, ".workspace-build"), { recursive: true });
      await writeFile(join(dir, ".workspace-build/index.html"), `<script src="${chunk}"></script>`);
      await writeFile(join(dir, ".workspace-build", chunk), chunk);
    };
    await build("chunk-old.js");
    execFileSync(process.execPath, [join(dir, "tools/stage-workspace.mjs")]);
    await build("chunk-new.js");
    execFileSync(process.execPath, [join(dir, "tools/stage-workspace.mjs"), "--clean"]);
    assert.equal(await readFile(join(dir, "app/workspace-build/chunk-new.js"), "utf8"), "chunk-new.js");
    await assert.rejects(readFile(join(dir, "app/workspace-build/chunk-old.js")), { code: "ENOENT" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
