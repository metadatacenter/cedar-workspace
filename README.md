# cedar-workspace

[![CI](https://github.com/metadatacenter/cedar-workspace/actions/workflows/ci.yml/badge.svg?branch=develop)](https://github.com/metadatacenter/cedar-workspace/actions/workflows/ci.yml)

CEDAR's split Workspace frontend. `/` and `/dashboard` run a standalone Angular
22 application with Angular routing, signals, forms and shared CEDAR design tokens.
Workspace provides list and compact grid views, search, folder navigation, collapsible
side panels, Details/Version tabs, Type and Last modified filters, version filtering,
and resource action dialogs.

Template, element and field authoring opens the configured CED/CEFD Designer host;
metadata creation/editing opens the standalone Angular CEE host at
`/instances/create/:templateId` and `/instances/edit/:id`.

The four account routes are also Angular: Profile provides account details and masked
API-key management; Settings shows the CEDAR and CEE versions; Groups manages
details and membership with separate revision tokens. Its Delete group tab reviews
saved details and confirms deletion; Manage and Create keep group deletion out of
their editing controls. Privacy retains the existing
policy wording. No AngularJS runtime or styles load on any of these routes.
Messaging has been removed; its old URL returns to Workspace.
Logout also runs in Angular and does not depend on the profile service.
All routes now use the Angular application. The AngularJS shell, Bower vendors, old
icon fonts, RequireJS and obsolete build/test packages are removed. Angular signs in
through a small plain-JavaScript handler, `app/scripts/handlers/KeycloakUserHandler.js`. The
handler imports the Keycloak adapter, keycloak-js from npm, which the Angular build copies to
`/workspace-build/keycloak/`.
The combined `cedar-template-editor` application is unchanged.

## Listing filters

`ResourceFilters` is a standalone, router-independent toolbar; its `value` input and
`change` output use `ListingFilters`. `FilterChip` provides the reusable selected
chip and clear action. Both use the shared design tokens and icon registry.
Type accepts any combination of Folder, Element, Template, Field and Instance.
Each popover edits a draft until Apply; Cancel, Escape and clicking outside discard it.

Workspace stores applied filters in URL query parameters and resets the page when
filters change. The date presets count local calendar days (Last 7 days includes
today and the preceding six days). Custom After and Before dates are inclusive;
either may be blank. The range controls use native date inputs and do not load CEE.

`listing-filters.ts` translates dates to `modified_after` (inclusive) and
`modified_before` (exclusive) bounds. Each bound is the ISO-8601 instant of a local
midnight, such as `2026-03-08T08:00:00.000Z`. The Resource Server applies them together
with `resource_types` before counting and paginating folder, shared, community and
indexed search results. It refuses a bound in epoch milliseconds.

The sort menu above the row actions offers Name, Last modified and Date created,
with ascending/descending order and optional folders on top. Its state is shared
with the column headers and stored in the URL; changing it resets pagination.
Choosing Name begins at A, and choosing a date begins with the newest.
Folders remain mixed by default. Folder grouping uses the server's compound
`sort=foldersFirst,<field>` order before pagination, including search and shared
views, and requires the corresponding microservice-library support.

A search lists its best matches first. The request then names no field in `sort`, and the
Resource Server ranks the results. The sort menu offers Best match, Name and the dates for
a search. An order chosen for a search is kept in `search_sort`, apart from the `sort` that
folders keep, and is not written to the profile. The address of a search made from a folder
other than Home also names that folder in `from`. Emptying the search opens it again.

The type, last-modified and version filters, the sort, folder grouping and the view are
listing preferences. Every link inside the Workspace carries them, so opening a folder, a
breadcrumb, a sidebar destination or a search keeps them. Location, search and paging do
not travel. Each choice a person makes is also written to the `uiPreferences.workspace`
object of their user profile, and an address that names none of the preferences, such as
the way back from an account page, opens with the saved ones. Every address the Workspace
writes names its sort, even the default one, so the way back from an editor returns to the
listing it left rather than to the saved preferences. The write runs in the background. When it fails, the choice still holds for the rest of the visit, and only the
next visit starts without it. The legacy Workbench keeps its own preferences in other
profile fields, so the two applications do not share these choices.

The results of a search for plain text offer a link that looks for the same text among the
answers that value constraints and fields list. `answer-search.ts` writes that search as
`[pv]"text"`, the Resource Server's syntax for it, and gives none for a search that already
uses the query syntax. The link leaves the type filter behind, because only value constraints
and fields list answers. It does not change the saved preferences.

## Grid selection and moves

The result toolbar switches between the existing list and 106px-high grid cards.
Both views use the same server-sorted, filtered page and keep selection when switching.
Click selects; Shift-click and Shift+arrows extend a range; Cmd/Ctrl-click toggles;
Cmd/Ctrl+A selects the current page. Cmd/Ctrl with an arrow key moves focus without
changing the selection, and Space then adds or removes the focused row. Escape clears
the selection. Dragging blank space selects a rectangle.
Grid cards select on click and open on double-click or Enter, including when the
double-click lands on the icon, version, date or blank card space. Embedded action
buttons retain their own behavior. List links retain single-click navigation and
row Enter retains selection.

Drag selected items onto a folder or breadcrumb, use Move to choose a destination,
or Cut and Paste (also Cmd/Ctrl+X and Cmd/Ctrl+V). Move beside Delete, and Move in the
menu of a selected item, take the whole selection. Cut items stay dimmed until they
are pasted, and Escape cancels a cut. The keyboard pastes only into a folder listing,
from anywhere on the page. A paste made before the folder has arrived waits for it.
Moves recheck server permissions and obtain each resource's ETag before writing. The server remains authoritative.
Group moves are individual conditional requests: partial failures are named, successful
items are refreshed, and failed items can be explicitly retried. Selected descendants
travel with selected ancestors; cycles are rejected. Selection clears when the listing
changes, so operations cannot accidentally include a hidden page. An item that was just
created, copied, renamed or pasted is the exception. The listing selects it, turning to
the page that shows it.

A page past the end of its listing, as a deletion can leave, gives way to the last page
that has items. A description typed in the Info panel and not saved is lost with the item
it describes, so whatever takes the item out of the panel asks first.

Angular CDK is MIT licensed. CDK provides dragging, and Workspace draws the
selection marquee itself. No commercial file-manager dependency is used.
The isolated `experiments/` prototype is not part of the production build.

## Languages

Workspace is available in English and Hungarian. It shows the first language in
the browser's `navigator.languages` whose primary subtag is `en` or `hu`, and
English otherwise; English is also the fallback for any missing string. Every
user-visible string lives in `src/assets/i18n/en.json` and `hu.json`, which
`@ngx-translate/core` reads from the bundle, so no language map is fetched at run
time. The metadata editor passes the active language to CEE as its
`defaultLanguage`, with English as `fallbackLanguage`. Dates use `hu-HU` in
Hungarian; in English each date keeps the locale it used before localization.

`npm test` enforces this. `translations.spec.ts` checks that both maps declare the
same keys and parameters, that keys are ASCII, and that no Hungarian value repeats
the English unless it is listed as legitimately identical.
`tools/i18n-guard.test.mjs` fails when a template or a user-facing TypeScript call
states literal text instead of a translation key; its deliberate exceptions, each
with a reason, are in `tools/i18n-allowlist.json`.

## Local development

Use Node 26.15.1 (see the
[CEDAR frontend runbook](https://github.com/metadatacenter/cedar-development/blob/develop/ops/FRONTEND-RUNBOOK.md)).
Start the managed app with `cedarcli native start frontend workspace`.
For direct npm commands, export `CEDAR_HOME` and `CEDAR_PROFILE=develop`, then source
`cedar-development/bin/templates/cedar-profile-native.sh`:

```sh
cd "$CEDAR_HOME/cedar-workspace"
npm ci
npm run build
npm test
npm run lint
```

`npm start` runs `tools/workspace.mjs`, which writes the configuration, stages CEE and
builds Angular, then serves Workspace on port 4201. `npm run build:deployment` runs the same
steps for a server payload and serves nothing. After editing `src/`, run `npm run build`
and reload. Assets are built outside the served tree, copied first, and the generated index is replaced last; a failed
build preserves the last working app. Shared Keycloak/configuration files remain at
their existing URLs. The root entry loads Angular for every route. Unknown and retired routes return to
`/dashboard`; no RequireJS or AngularJS bootstrap remains.

The metadata host loads the staged CEE bundle on demand, configures permissions
before rendering, and keeps the same editor mounted across create/update saves.
Content ETags protect updates; conflicts and deleted resources retain local edits.
When the repository assigns element IDs, the host reads back the acknowledged revision and
adopts those IDs through CEE's save snapshot. Reordering or typing during the save retains
the right occurrence identities and unsaved values. Unavailable or changed readback blocks
another save while keeping the draft, so a repeated save cannot mint replacement element IDs.
Validation remains advisory. Dirty tracking recognizes exact reverts, guards
navigation and includes changes made while a save is pending. Return links are
restricted to the same-origin workspace. The former AngularJS controllers, services, dialogs, filters and templates are removed.

`npm test` covers the modern Angular components, navigation, permission decisions,
REST authentication and conditional writes, plus the plain-JavaScript Keycloak
handler. Node checks also verify generated deployment configuration, atomic asset
staging and the npm package contents. `npm run lint` checks every component template,
inline ones included, against angular-eslint's recommended and accessibility rules, and
CI runs it too. With the native stack running and profile sourced, run
`npm run smoke:workspace:modern:full` in `cedar-development/ops/e2e` for the modern
Workspace journey, CED host conflict/versioning scenarios, all four account pages,
and logout/retired-route checks.
Run account journeys separately with `npm run smoke:account:all`, or one page with
`npm run smoke:account -- profile` (also `settings`, `groups`, `privacy`). The existing
AngularJS `npm run smoke` remains unchanged for `cedar.metadatacenter.*`.

Resource reports supply lifecycle actions missing from listing summaries. Template
reports are fetched in bounded batches; other reports are fetched when their menus
or information panels open. Rename, move, delete, open-state and permission updates
use read-time ETags and preserve the dialog input on conflict. The New menu offers
Folder, Field, Element and Template; Workspace does not provide an import flow.

## Publication and native server deployment

The package is published to the CEDAR Nexus npm repository through the explicit cedarcli command:

```sh
cedarcli deploy split-frontends --dry-run
cedarcli deploy split-frontends
```

Because npm package versions are immutable, the command stages a unique version derived from the
commit timestamp and ID (for example `2.9.2-dev.20260822003012.gabcdef123456`) without changing this
working tree. Publication is not runtime deployment. A native staging or production host checks out the approved
Git commit and generates both environment-configured static trees with:

```sh
cedarcli build split-frontends --server-payload
```

That command requires `CEDAR_FRONTEND_BEHAVIOR=server` and exact
`CEDAR_WORKSPACE_FRONTEND_URL`/`CEDAR_TEMPLATE_DESIGNER_FRONTEND_URL` values. It runs `npm ci` and
`npm run build:deployment`, records `/config/build-info.json`, and exits; host nginx serves
this repository's `app` directory directly. Docker is not required on staging or production.

## Docker deployment

Docker construction is deliberately outside this application repository. `cedar-docker-build`
owns the image recipe, nginx configuration, and entrypoint; it consumes one exact immutable npm
version from Nexus. `cedar-docker-deploy` owns the service, network, health check, and runtime
environment. This repository contains no Docker-specific files.

Both native server payloads and Docker images expose `/config/build-info.json` with the source
commit and a SHA-256 over the exact environment-specific tree served. Docker payloads additionally
record the immutable npm version and tarball digest. The file is served with `Cache-Control:
no-store`; deployment acceptance must record it and reject provenance-unknown payloads.

## CEE release consumption

Workspace is a required consumer of every CEE release. `package.json` and `package-lock.json` pin one
exact `cedar-embeddable-editor` version, and `tools/workspace.mjs` copies its bundle into
`app/third_party_components/cedar-embeddable-editor/`. CEE propagation is managed with the shared
seven-consumer gate, which also covers the production monolith and the existing auxiliary/demo hosts:

```sh
node "$CEDAR_HOME/cedar-development/ops/release/propagate-cee-release.mjs" --check <CEE_VERSION>
```

A manifest or lockfile update alone does not update a served Workspace. Regenerate the native server
payload (or publish a new immutable npm artifact and rebuild its image), then verify the served CEE sha256 and rerun the split
deployment and authenticated smokes before accepting the release in an environment.

## Migration constraints

- Do not route production traffic here until preview and staging gates pass.
- CEE owns metadata field rendering; the Angular host owns persistence, permissions
  and navigation. Do not reimplement CEE widgets in the host.
- Cross-application navigation follows
  [`docs/CROSS_APP_NAVIGATION.md`](docs/CROSS_APP_NAVIGATION.md).
- New workspace development belongs in `src/`; do not add AngularJS UI.

## Confirmations and success feedback

Use `WorkspaceReturn` for the Workspace back control on instance, Groups,
Categories and account pages. It owns the localized label, arrow, typography and spacing; editors
use its guarded button mode to retain unsaved-change confirmation and disable it
while saving. Instance save status uses an outlined yellow circle for Saved and a
filled circle for Modified, with localized text as well as the visual indicator.

Workspace overlay spacing is owned by `src/_overlay-spacing.scss`. Action,
deletion and confirmation dialogs use its `.dialog-stack` layout: 12px between
sections (`--cedar-space-3`), 4px within a
destination picker (`--cedar-space-1`), and no vertical margins on direct children.
Use nested stacks for forms and scrollable bodies; do not add paragraph, label or
footer margins on top. Vertical outer padding is 16px (`--cedar-space-4`), with
the shared 24px horizontal padding. Picker breadcrumbs use 24px navigation targets
without form-button padding; form controls and table rows keep their normal sizes.
All dismissible dialog headings use `.dialog-heading` and `.dialog-close` from
the same recipe. The close icon aligns with the title's vertical center and the
content's right edge; its square hit target extends into the outer padding.
Do not position close buttons independently or give them text-button padding.
Form label text uses `.field-label` and the shared medium-weight label recipe;
keep it separate from the input so entered values retain regular weight.
The reusable destination folder list sizes its date column to its content, leaving
the remaining width for folder names rather than reserving a percentage at the right.
Action dialogs keep native modality and a loading status while preparing their
initial data, then reveal the complete form and focus its first control after render.
The shared `.is-preparing` presentation rule prevents intermediate disabled forms
and partial folder lists from flashing onscreen. Escape can cancel this initial read;
saving still blocks dismissal, and later folder browsing retains the visible dialog.
Artifact previews use the same presentation rule until CEE/CEF signals readiness:
the viewer lays out while unpainted, then its content and the resource title appear
together. The loading status retains a close control and Escape cancellation.
Permissions, Preview and filter popovers consume dedicated recipes from that same
file; their compact divided sections do not need form-dialog spacing. Tooltips and
toasts share its feedback recipe. Menus and suggestion rows use the design-token
package's menu sizing. Component styles own positioning, scrolling and responsive
structure, not independent section padding or paragraph margins.

The browser surface suite checks every registered dialog and menu at desktop and
narrow widths: padding, actual gaps, accumulated margins, close-button alignment,
label weight and menu-row sizing. A
new dialog must choose a tested spacing recipe. Copy also has a total-height budget
for an empty destination, and deliberately injected overrides prove the guards
fail. Tooltip, toast and suggestion-list tests cover their spacing too. These
checks supplement the shared surface contract, which checks color and radius.

Permission reads and writes use `RevisionCoordinator`: it owns pending operations,
invalidates old confirmations, and exposes a state report. Permission payloads and
directories are validated before controls become available. Conflicts, lost access,
missing revisions and uncertain writes require an explicit reload; a reload cannot
overlap a write. Resource rebinding discards the previous ACL, revision and pending
results. ACL responses must acknowledge the submitted identities and roles, and
ownership responses must name the requested owner. Multi-step unit and browser
matrices cover rejection and recovery.

`/categories` is Angular as well. It shows the category tree, and for the selected
category its details, a field that adds a category beneath it, and who has a role on
it, directly or from a category above. A role from above is read-only, since it is
changed on the category that gives it. What the page offers follows the capabilities
`GET /categories/tree` states.
The address names the selected category, so Back, a refresh and a shared link keep it.
A change asked for during a read waits for it, and the page asks before it discards
anything typed.
`category-refusal.ts` words the server's refusals in the page's language, by their error
code. A refusal it does not know keeps the server's English.

Groups uses the same coordinator for directory loads, selection, membership, details,
creation and deletion. Group and membership ETags remain independent. Incoming rosters
require unique identifiers and boolean membership roles; the last administrator stays
protected. Confirmation decisions expire across reads, writes, tabs and destruction.
Leaving and returning to a tab does not revive a confirmation. An uncertain creation
requires a directory reload before another attempt. Membership responses must match
the submitted roster. Recovering a group revision preserves edited fields while
untouched fields adopt the current server values, and refreshed membership controls
whether the draft can be saved.

Action dialogs require explicit recovery after conflicts, lost access or uncertain
writes. Conditional actions reload the current revision and permissions while keeping
the draft; create, copy, draft and publish actions mint a client identity when the
deployment base is known so **Retry** can look up and settle an uncertain outcome
in place without creating a duplicate, and fall back to closing the dialog and
inspecting Workspace when no identity can be minted. Settings ignores an initialization or CEE version
result that arrives after the page has closed.
Failed backend initialization can be retried explicitly; concurrent callers still share
one pending attempt and successful authentication is reused.

API-key management also uses `RevisionCoordinator`. It validates incoming key lists,
rechecks the selected key and last-active-key rule after confirmation, and requires a
profile reload after an uncertain mutation. A successful response must acknowledge
the requested creation, rotation or deletion. Refreshes reset secret visibility and
keep an unfinished creation description.

Recursive and selection deletion validate each inventory against its root, topology,
counts and blockers, including absolute Workspace depths and redacted descendants. Responses must account for the
confirmed inventory before reporting completion or partial progress. The coordinator
consumes each confirmation once, stops after uncertainty, and retains confirmed
deletions across explicit inventory refreshes.

Use the shared `Confirmation` service for in-app confirmation, awaiting its result
before writing and rechecking the target and permissions afterward. The root outlet
provides a styled, labelled modal with Cancel focused, Escape cancellation, focus
containment and focus restoration; it supports a confirmation above an existing dialog.
Do not add browser `confirm()` or `alert()` calls. The native `beforeunload` warning
is retained for browser navigation and tab closing, where custom dialogs are unavailable.

Use `Toast` for successful modifications and copy feedback. It announces politely,
can be dismissed, expires after six seconds and pauses on hover or focus. Render it
inside the owning dialog when one is open, so it remains accessible in the modal's
layer. Errors, stale-write conflicts and actionable recovery messages stay inline.
Keep the toast in the page while it has no message, rather than inside an `@if` on the
message. Its status region must be present before a message arrives, or a screen reader
may not announce it. A loading status uses `<cedar-status [text]>` the same way: the region
stays in the page, drawn as nothing, outside every element marked `aria-busy`, and holds the
status text only while the status lasts. A screen reader holds back what a busy element says
until it is no longer busy, and by then the status is gone.

Workspace report reads share ownership by resource across background enrichment,
selection and menus. A newer request or saved description supersedes older reports,
including their permissions; report identity and consumed fields are validated
before publication. Move completion belongs to the listing and component that
started it and cannot refresh a replacement view.

Metadata recovery recreates CEE because its artifact/configuration inputs are set
once. Normal saves retain the component. The new component receives the recovered
contents and current permissions before establishing a clean baseline. Description
recovery instead retains the local draft while replacing its revision. Network
failures, unusable success responses, timeouts and server errors are uncertain write
outcomes: another conditional write requires recovery. An uncertain metadata create
with a minted identity settles through **Check save status** before allowing another
save; without a minted identity, inspect Workspace for the resulting record.
Discard confirmations expire after changes to their draft, operation or component.

Metadata pages do not retain unsaved changes across page reloads or sign-in redirects.
In-session save status checks, access rechecks, and reload guards remain in memory while
the page stays open.

`workspace-lifecycle-matrix.spec.ts` crosses report scopes, arrival order, component
recreation, permission changes and version changes. `metadata-lifecycle-matrix.spec.ts`
crosses reload/leave confirmations with write uncertainty, permissions, ETags, later
edits, intervening writes and recreation. `dialog-confirmation-matrix.spec.ts` covers
accepted/cancelled dismissal decisions across reads, writes, edits and destruction.
The browser state-coordination suite checks these host contracts in Chromium and
WebKit using a CEE fixture that enforces set-once inputs; CEE's own rendering and
controller suites remain in its repository.

Metadata saves use the revision read when the record was opened. A stale-save refusal
keeps the working form intact and blocks further writes. The editor provides no version
comparison or merge. **Reload metadata** opens the latest saved record only after
confirmation to discard unsaved edits; cancelling keeps the draft and the save guard.
Browser coverage is `metadata-conflict.spec.mjs`.

The production build fails when the initial bundle passes 1.05 MB and warns from 900 kB.
These limits do not cover the metadata editor, which loads only when it opens. Each
component's styles warn from 12 kB and fail at 16 kB.
