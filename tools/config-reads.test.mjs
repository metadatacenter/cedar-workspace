// Fails when the configuration the Workspace build writes declares a key that nothing reads.
//
// `configure` in workspace.mjs writes three files under app/config. version.js sets globals on
// window, which the application and the scripts beside it read. url-service.conf.json holds the
// service addresses, which Backend loads as its `config`. embeddable-editor-config.json is the
// configuration the Workspace hands to the embeddable editor (CEE), so its keys must be keys CEE
// accepts. CEE declares those as `CeeConfig` in the type declarations it ships, and its own suite
// holds that interface equal to the keys its editor component reads.
//
// A read is found in source text: a property access, a bracketed string key, or a destructuring
// pattern. Comments do not count, and neither do tests, whose stubs would hide an unread key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { configure } from "./workspace.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

// Reads that a search of the source cannot see, each with the reason. A listed key that the
// source does read fails the test, so the list cannot keep entries it no longer needs.
const allowed = {
  globals: {},
  urls: {},
};

/**
 * Removes comments from JavaScript, TypeScript or HTML text, leaving string and template
 * literals intact so that "https://" inside a string is not taken for a comment.
 */
export function stripComments(text) {
  let out = "";
  for (let i = 0; i < text.length;) {
    const c = text[i];
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (text.startsWith("//", i)) {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (text.startsWith("/*", i)) {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (text.startsWith("<!--", i)) {
      const end = text.indexOf("-->", i + 4);
      i = end < 0 ? text.length : end + 3;
    } else out += text[i++];
  }
  return out;
}

const escape = (key) => key.replace(/[$]/g, "\\$&");
// An `=` that assigns, as opposed to `==`, `===` or `=>`.
const assigns = String.raw`\s*=(?![=>])`;

/** Whether the text reads `key` as a property of some object. */
export function readsProperty(text, key) {
  const k = escape(key);
  return [
    new RegExp(String.raw`\??\.\s*${k}\b(?!${assigns})`),
    new RegExp(String.raw`\[\s*(["'\x60])${k}\1\s*\](?!${assigns})`),
    new RegExp(String.raw`\{[^{}]*\b${k}\b[^{}]*\}${assigns}`),
  ].some((pattern) => pattern.test(text));
}

/** Whether the text reads `key` as a global through `window`, `globalThis` or `self`. */
export function readsGlobal(text, key) {
  const k = escape(key);
  return [
    new RegExp(
      String.raw`\b(?:window|globalThis|self)\s*\??\.\s*${k}\b(?!${assigns})`,
    ),
    new RegExp(
      String.raw`\b(?:window|globalThis|self)\s*\[\s*(["'\x60])${k}\1\s*\](?!${assigns})`,
    ),
    new RegExp(
      String.raw`\{[^{}]*\b${k}\b[^{}]*\}${assigns}\s*(?:window|globalThis|self)\b`,
    ),
  ].some((pattern) => pattern.test(text));
}

/** The globals a version.js script assigns, in the order it assigns them. */
export function assignedGlobals(script) {
  return [...script.matchAll(/^window\.([\w$]+)\s*=(?![=>])/gm)].map(
    (match) => match[1],
  );
}

/**
 * The globals a version.js script assigns that neither the reader text nor the script itself
 * reads. The script's own reads count because a later line can derive one global from others.
 */
export function unreadGlobals(script, readers) {
  const text = readers + "\n" + stripComments(script);
  return assignedGlobals(script).filter((key) => !readsGlobal(text, key));
}

/** The keys of a configuration object that the reader text never reads. */
export function unreadKeys(config, readers) {
  return Object.keys(config).filter((key) => !readsProperty(readers, key));
}

/** The member names of an interface in a TypeScript declaration file. */
export function interfaceKeys(declarations, name) {
  const text = stripComments(declarations);
  const match = new RegExp(
    String.raw`\binterface\s+${name}(?:\s+extends\s+([^{]+))?\s*\{`,
  ).exec(text);
  if (!match) throw new Error(`No interface ${name}`);
  const keys = [];
  if (match[1]) {
    for (const parent of match[1].split(",")) {
      const parentName = parent.trim().split(/[\s<]/, 1)[0];
      if (parentName) keys.push(...interfaceKeys(declarations, parentName));
    }
  }
  const start = match.index;
  let depth = 0;
  for (let i = text.indexOf("{", start); i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) break;
    else if (depth === 1) {
      const member = /^\s*(?:readonly\s+)?([\w$]+)\??\s*:/.exec(
        text.slice(i).split(/[;\n]/, 1)[0],
      );
      if (member && (i === 0 || /[{;\n]/.test(text[i - 1])))
        keys.push(member[1]);
    }
  }
  return keys;
}

async function files(directory, accept, found = []) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await files(path, accept, found);
    else if (accept(relative(root, path))) found.push(path);
  }
  return found;
}

// The text that can read the configuration: the application's sources apart from its tests and
// test fixtures, the top-level HTML pages under app/, and the handwritten scripts under
// app/scripts/handlers/. Compiled and third-party bundles are left out, because a minified
// bundle can match any short name.
async function readerText() {
  const paths = [
    ...(await files(
      join(root, "src"),
      (path) =>
        /\.(ts|html)$/.test(path) &&
        !path.endsWith(".spec.ts") &&
        !path.startsWith("src/testing/") &&
        path !== "src/test-setup.ts",
    )),
    ...(await files(
      join(root, "app"),
      (path) =>
        /^app\/[^/]+\.html$/.test(path) ||
        /^app\/scripts\/handlers\/.*\.js$/.test(path),
    )),
  ];
  const texts = await Promise.all(
    paths.map(async (path) => stripComments(await readFile(path, "utf8"))),
  );
  return texts.join("\n");
}

async function generated() {
  const dir = await mkdtemp(join(tmpdir(), "cedar-workspace-reads-"));
  try {
    await cp(join(root, "app/config/src"), join(dir, "app/config/src"), {
      recursive: true,
    });
    await configure(dir, {
      CEDAR_FRONTEND_BEHAVIOR: "develop",
      CEDAR_FRONTEND_TARGET: "fixture",
      CEDAR_FRONTEND_fixture_UI_HOST: "ui.example",
      CEDAR_FRONTEND_fixture_REST_HOST: "api.example",
      CEDAR_VERSION: "1.2.3-test",
      CEDAR_VERSION_MODIFIER: "",
      CEDAR_GA4_TRACKING_ID: "",
      CEDAR_SOURCE_COMMIT: "4".repeat(40),
    });
    const read = (name) => readFile(join(dir, "app/config", name), "utf8");
    return {
      script: await read("version.js"),
      urls: JSON.parse(await read("url-service.conf.json")),
      cee: JSON.parse(await read("embeddable-editor-config.json")),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const readers = await readerText();
const output = await generated();

function checkAllowList(list, isRead) {
  for (const [key, reason] of Object.entries(list)) {
    assert.ok(reason.trim(), `${key}: an allow-list entry needs a reason`);
    assert.ok(!isRead(key), `${key}: the source reads it, so the entry can go`);
  }
}

test("every global version.js sets is read by the Workspace or its pages", () => {
  checkAllowList(allowed.globals, (key) => readsGlobal(readers, key));
  assert.ok(assignedGlobals(output.script).includes("cedarCacheControl"));
  assert.deepEqual(
    unreadGlobals(output.script, readers).filter(
      (key) => !(key in allowed.globals),
    ),
    [],
  );
});

test("every service address url-service.conf.json holds is read by the Workspace", () => {
  checkAllowList(allowed.urls, (key) => readsProperty(readers, key));
  assert.ok(Object.keys(output.urls).length > 0);
  assert.deepEqual(
    unreadKeys(output.urls, readers).filter((key) => !(key in allowed.urls)),
    [],
  );
});

test("the metadata editor keeps its Download menu", () => {
  assert.equal(output.cee.showDownloadMenu, true);
});

test("every key the Workspace writes for CEE is a key CEE accepts", async () => {
  const accepted = interfaceKeys(
    await readFile(
      join(
        root,
        "node_modules/cedar-embeddable-editor/cedar-embeddable-editor.d.ts",
      ),
      "utf8",
    ),
    "CeeConfig",
  );
  assert.ok(accepted.includes("terminologyBaseUrl"));
  assert.deepEqual(
    Object.keys(output.cee).filter((key) => !accepted.includes(key)),
    [],
  );
});

test("the checks find a key that nothing reads", () => {
  const script = [
    'window.cedarVersion = "1";',
    "window.cedarFlag = true;",
    "window.cedarDerived = window.cedarFlag ? 1 : 2;",
    "window.cedarUnread = 3;",
  ].join("\n");
  const pageReads = [
    "const version = window.cedarVersion;",
    "use(window.cedarDerived);",
    "// window.cedarUnread is mentioned only in a comment.",
    "window.cedarUnread = 4;",
  ].join("\n");
  assert.deepEqual(unreadGlobals(script, stripComments(pageReads)), [
    "cedarUnread",
  ]);
  assert.ok(readsGlobal('x = window["cedarUnread"];', "cedarUnread"));
  assert.ok(readsGlobal("const { cedarUnread } = window;", "cedarUnread"));

  const config = {
    usedAPI: "a",
    bracketAPI: "b",
    destructuredAPI: "c",
    unusedAPI: "d",
  };
  const code = stripComments(
    [
      "fetch(`${this.config.usedAPI}/users`);",
      'open(config["bracketAPI"]);',
      "const { destructuredAPI } = this.config;",
      "interface Config { unusedAPI: string; }",
      'const url = "https://example.org/unusedAPI"; // .unusedAPI',
    ].join("\n"),
  );
  assert.deepEqual(unreadKeys(config, code), ["unusedAPI"]);

  const declarations =
    "export interface CeeConfig {\n  /** Shown. */\n  shown?: boolean;\n  nested?: { inner: string };\n}\n";
  assert.deepEqual(interfaceKeys(declarations, "CeeConfig"), [
    "shown",
    "nested",
  ]);
});
