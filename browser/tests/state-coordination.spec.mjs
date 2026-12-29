import { test, expect, resource } from "./fixtures.mjs";

for (const failure of [false, true]) {
  test(`a late description ${failure ? "failure" : "response"} cannot overwrite the selected item`, async ({ page, api }) => {
    const items = ["first", "second"].map(id => ({ ...resource, "@id": id, resourceType: "element", "schema:name": id, "schema:description": id + " description" }));
    let release, started;
    const gate = new Promise(resolve => { release = resolve; });
    const requested = new Promise(resolve => { started = resolve; });
    await page.route("**/api/resource/folders/home/contents?**", route => route.fulfill({ json: { resources: items, totalCount: 2, pathInfo: [] } }));
    await page.route("**/api/resource/template-elements/**", async route => {
      const path = new URL(route.request().url()).pathname;
      const item = items.find(item => path.includes("/" + item["@id"])) ?? items[0];
      if (path.endsWith("/first")) { started(); await gate; }
      // The page ends the obsolete read, so this answer may find no request to fulfil.
      await route.fulfill(path.endsWith("/first") && failure
        ? { status: 503, json: { message: "obsolete description failure" } }
        : { json: item, headers: { ETag: '"' + item["@id"] + '"' } }).catch(() => {});
    });
    await page.goto("/dashboard");
    await page.locator('.explorer-item[data-resource-id="first"]').click();
    await requested;
    const obsoleteRead = page.waitForEvent("requestfailed", request => new URL(request.url()).pathname.endsWith("/first"));
    await page.locator('.explorer-item[data-resource-id="second"]').click();
    await obsoleteRead;
    const description = page.locator("#resource-description");
    await expect(description).toHaveValue("second description");
    release();
    await expect(description).toBeEnabled();
    await description.fill("second edited");
    await expect(description).toHaveValue("second edited");
    await expect(page.getByText("obsolete description failure")).toHaveCount(0);
    expect(api.requests.filter(request => request.method !== "GET")).toEqual([]);
  });
}

for (const bad of [{ resources: null, totalCount: 0 }, { resources: [resource, resource], totalCount: 2 }]) {
  test(`a malformed listing cannot become selectable and a refresh recovers: ${JSON.stringify(bad)}`, async ({ page, api }) => {
    await page.route("**/api/resource/folders/home/contents?**", route => route.fulfill({ json: bad }));
    await page.goto("/dashboard");
    await expect(page.getByRole("alert")).toContainText("incomplete resource list");
    await expect(page.locator("tbody tr")).toHaveCount(0);
    await page.unroute("**/api/resource/folders/home/contents?**");
    await page.getByRole("button", { name: "Refresh workspace" }).click();
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(api.requests.filter(request => request.method !== "GET")).toEqual([]);
  });
}

for (const depth of [1, 3, 8]) for (const severity of ["errors", "warnings"]) {
  test(`server ${severity} at nesting depth ${depth} stay attached to the submitted draft`, async ({ page, api }) => {
    const path = Array.from({length: depth}, (_, i) => `Child${i}`).concat('Link');
    let template = {properties: {Link: {_ui: {inputType: 'link'}, 'schema:name': 'Link'}}};
    for (let i = depth - 1; i >= 0; i--) template = {properties: {[path[i]]: {type: 'array', items: template}}};
    template['@id'] = 'template'; template['schema:name'] = 'Study';
    await page.route('**/api/resource/templates/template', route => route.fulfill({json: template}));
    let writes = 0;
    await page.route('**/api/resource/template-instances/instance', route => {
      if (route.request().method() === 'GET') return route.fallback();
      writes++;
      return writes === 1
        ? route.fulfill({status: 400, json: {message: 'Server validation failed', objects: {validationReport: {[severity]: [{message: 'Review nested value', location: '/' + path.join('/1/') + '/@id'}]}}}})
        : route.fulfill({json: {'@id': 'instance'}, headers: {ETag: '"next"'}});
    });
    await page.goto('/instances/edit/instance');
    const name = page.getByLabel('Instance name', {exact:true});
    await name.fill('Unsaved');
    const save = page.getByRole('button', {name:'Save',exact:true});
    await save.click();
    const region = page.getByLabel(severity === 'errors' ? 'Metadata errors' : 'Metadata warnings', {exact:true});
    await expect(region).toContainText('Review nested value');
    await region.locator('summary').click();
    await region.getByRole('button', {name:/Review nested value/}).click();
    await expect.poll(() => page.evaluate(() => window.__ceeReveals?.at(-1))).toMatchObject({path, occurrences: Array(depth).fill(1)});
    if (severity === 'errors') await expect(save).toBeDisabled(); else await expect(save).toBeEnabled();
    await name.fill('Corrected');
    await expect(region).toHaveCount(0); await expect(save).toBeEnabled();
    await save.click(); await expect(page.locator('.metadata-save-status')).toHaveText('Saved');
    expect(writes).toBe(2);
  });
}

// The error and warning summaries say what to review before saving, which a reader cannot do.
test('read-only metadata shows no error or warning summary', async ({page, api}) => {
  await page.route('**/api/resource/template-instances/instance/report', route =>
    route.fulfill({json: {currentUserPermissions: {capabilities: []}}}));
  await page.goto('/instances/edit/instance');
  await expect(page.getByLabel('Instance name')).toHaveValue('Study record');
  await expect(page.locator('p').getByText('You have read-only access to this metadata.', {exact: true})).toBeVisible();
  await page.evaluate(() => {
    const editor = document.querySelector('cedar-embeddable-editor');
    editor.dataQualityReport = {
      isValid: false,
      problems: [
        {path: ['Title'], code: 'required', message: 'Required'},
        {path: ['Email'], code: 'email', message: 'Invalid email'},
      ],
    };
    editor.dispatchEvent(new CustomEvent('change'));
  });
  await expect(page.locator('.metadata-quality')).toHaveCount(0);
});

// New metadata is read-only when its folder refuses creation. Saying so, rather than that the
// metadata is read-only, tells the author what can change it, and Recheck access stays available.
test('new metadata in a folder that refuses creation explains the folder', async ({page, api}) => {
  await page.route('**/api/resource/folders/home', route =>
    route.fulfill({json: {'@id': 'home', 'schema:name': 'Home', currentUserPermissions: {capabilities: ['readResource']}}}));
  await page.goto('/instances/create/template');
  await expect(page.locator('.metadata-save-status')).toHaveText('Read only');
  const notice = "You can't create metadata in this folder. Choose another folder, or ask its owner for permission and then use Recheck access.";
  await expect(page.locator('p').getByText(notice, {exact: true})).toBeVisible();
  await expect(page.getByRole('status').filter({hasText: notice})).toHaveCount(1);
  await expect(page.getByText('You have read-only access to this metadata.')).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Recheck access', exact: true})).toBeVisible();
  expect(api.requests.filter(request => request.method !== 'GET')).toEqual([]);
});

// Metadata can be shared independently from its template. Explain which access is missing,
// then let an explicit access check open the form after the template grant changes.
test('metadata with a refused template offers access recovery without writing', async ({page, api}) => {
  const matcher='**/api/resource/templates/template';
  await page.route(matcher, route =>
    route.fulfill({status: 403, json: {message: 'You do not have the required capability on the artifact'}}));
  await page.goto('/instances/edit/instance');
  const alert=page.getByRole('alert');
  await expect(alert).toContainText("You do not have access to this instance's template, so it cannot be shown.");
  await expect(page.getByRole('button', {name: 'Retry', exact: true})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Sign in again', exact: true})).toBeVisible();
  const recheck=page.getByRole('button', {name: 'Recheck access', exact: true});
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/templates/template') && response.status() === 403),
    recheck.click(),
  ]);
  await expect(recheck).toBeVisible();
  await expect(alert).toContainText("You do not have access to this instance's template");
  await page.unroute(matcher);
  await recheck.click();
  await expect(page.getByLabel('Instance name', {exact:true})).toHaveValue('Study record');
  await expect(alert).toHaveCount(0);
  expect(api.requests.filter(request => request.method !== 'GET')).toEqual([]);
});

test('a failed metadata load can retry and a conflict requires an explicit reload', async ({page, api}) => {
  let failLoad = true, conflict = false;
  await page.route('**/api/resource/template-instances/instance', route => {
    if (failLoad) return route.fulfill({status: 503, json: {message:'Temporarily unavailable'}});
    if (conflict && route.request().method() === 'PUT') return route.fulfill({status: 412, json: {message:'Changed elsewhere'}});
    return route.fallback();
  });
  await page.goto('/instances/edit/instance');
  await expect(page.locator('.metadata-save-status')).toHaveText('Unable to load');
  failLoad = false; await page.getByRole('button', {name:'Retry',exact:true}).click();
  const name = page.getByLabel('Instance name', {exact:true}); await expect(name).toHaveValue('Study record');
  await name.fill('Unsaved'); conflict = true;
  const save = page.getByRole('button', {name:'Save',exact:true}); await save.click();
  await expect(save).toBeDisabled(); await expect(name).toHaveValue('Unsaved');
  await page.getByRole('button', {name:'Reload metadata',exact:true}).click();
  await page.locator('.confirmation-dialog').getByRole('button', {name:'Cancel',exact:true}).click();
  await expect(name).toHaveValue('Unsaved');
  await page.getByRole('button', {name:'Reload metadata',exact:true}).click();
  await page.locator('.confirmation-dialog').getByRole('button', {name:'Yes',exact:true}).click();
  await expect(name).toHaveValue('Study record'); await expect(save).toBeEnabled();
});

for (const destination of ['Shared with Me', 'Shared with Everyone', 'Search']) for (const empty of [false, true]) {
  test(`${destination} accepts the server's null breadcrumb, empty=${empty}`, async ({page, api}) => {
    const rows = empty ? [] : [resource];
    await page.route('**/api/resource/search?**', route => route.fulfill({json: {resources: rows, totalCount: rows.length, pathInfo: null}}));
    await page.goto('/dashboard');
    await expect(page.locator('tbody tr')).toHaveCount(1);
    const response = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/search'));
    if(destination === 'Search') {
      await page.getByRole('textbox', {name: 'Search workspace', exact:true}).fill('Study');
      await page.getByRole('button', {name:'Search',exact:true}).click();
    } else await page.getByRole('link', {name: destination, exact:true}).click();
    await response;
    await expect(page.locator('.table-scroll')).toHaveAttribute('aria-busy','false');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.locator('tbody tr')).toHaveCount(rows.length);
    await expect(page.locator('.paging')).toContainText(empty ? 'Displaying 0–0 of 0' : 'Displaying 1–1 of 1');
    expect(api.requests.filter(request => request.method !== 'GET')).toEqual([]);
  });
}

test('an empty page after the collection shrinks gives way to the last page that has items',async({page, api})=>{
  await page.route('**/api/resource/search?**',route=>{
    const offset=Number(new URL(route.request().url()).searchParams.get('offset'));
    const resources=Array.from({length:20},(_,i)=>({...resource,'@id':'item-'+i,'schema:name':'Item '+i}));
    return route.fulfill({json:{resources:offset?[]:resources,totalCount:20,pathInfo:null}});
  });
  await page.route('**/api/resource/templates/item-*/report',route=>route.fulfill({json:{...resource,'@id':'item-0','schema:name':'Item 0'}}));
  await page.goto('/dashboard?sharing=shared-with-me&offset=50');
  await expect(page.locator('tbody tr')).toHaveCount(20);
  await expect(page).not.toHaveURL(/offset=/);
  await expect(page.getByRole('button',{name:'Next',exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Previous',exact:true})).toBeDisabled();
  await expect(page.locator('.paging')).toContainText('Displaying 1–20 of 20');
});

for (const outcome of ['lost connection', 'malformed success', 'server error']) {
  test(`an uncertain metadata create (${outcome}) cannot be repeated`, async ({page, api}) => {
    let writes = 0;
    await page.route('**/api/resource/template-instances?**', route => {
      writes++;
      if (outcome === 'lost connection') return route.abort('failed');
      if (outcome === 'malformed success') return route.fulfill({status: 201, contentType: 'application/json', body: '{broken'});
      return route.fulfill({status: 503, json: {message: 'No acknowledgement'}});
    });
    await page.goto('/instances/create/template');
    const name = page.getByLabel('Instance name', {exact: true});
    await name.fill('Draft to retain');
    const save = page.getByRole('button', {name: 'Save', exact: true});
    await save.click();
    await expect(save).toBeDisabled();
    await expect(page.locator('.metadata-save-status')).toHaveText('Saving blocked');
    await expect(page.getByRole('alert')).toContainText('We could not confirm whether your changes were saved.');
    await expect(page.getByRole('button', {name: 'Reload metadata', exact: true})).toHaveCount(0);
    await name.fill('Still my draft');
    await expect(save).toBeDisabled();
    expect(writes).toBe(1);
  });
}

for (const mode of ['create', 'edit']) {
  test(`an expired session during metadata ${mode} keeps the draft without claiming an uncertain create`, async ({page, api}) => {
    await page.goto(`/instances/${mode}/${mode === 'create' ? 'template' : 'instance'}`);
    const name = page.getByLabel('Instance name', {exact: true});
    await name.fill('Draft to retain');
    await page.evaluate(() => {
      window.KeycloakUserHandler.prototype.refreshToken = (_seconds, _ok, fail) => fail();
    });
    const before = api.requests.length;
    await page.getByRole('button', {name: 'Save', exact: true}).click();
    await expect(page.getByRole('alert')).toContainText('session');
    await expect(page.getByRole('alert')).not.toContainText('could not confirm');
    await expect(name).toHaveValue('Draft to retain');
    await expect(page.getByRole('button', {name: 'Reload metadata', exact: true})).toBeVisible();
    expect(api.requests.length).toBe(before);
  });

  test(`a lost metadata ${mode} response accurately reports an unknown outcome`, async ({page, api}) => {
    await page.route('**/api/resource/template-instances**', route =>
      route.request().method() === 'GET' ? route.fallback() : route.abort('failed'));
    await page.goto(`/instances/${mode}/${mode === 'create' ? 'template' : 'instance'}`);
    const name = page.getByLabel('Instance name', {exact: true});
    await name.fill('Draft to retain');
    const save = page.getByRole('button', {name: 'Save', exact: true});
    await save.click();
    await expect(page.getByRole('alert')).toContainText('We could not confirm whether your changes were saved.');
    await expect(save).toBeDisabled();
    await expect(name).toHaveValue('Draft to retain');
  });
}

for (const writable of [true, false]) {
  test(`metadata recovery replaces CEE contents and applies writable=${writable}`, async ({page, api}) => {
    let recovering = false;
    await page.route('**/api/resource/template-instances/instance', route => {
      if (route.request().method() === 'PUT') return route.fulfill({status: 412, json: {message: 'Changed'}});
      return route.fulfill({json: {'@id': 'instance', 'schema:isBasedOn': 'template', 'schema:name': recovering ? 'Server revision' : 'Original', Value: {'@value': recovering ? 'new' : 'old'}}, headers: {ETag: recovering ? '"new"' : '"old"'}});
    });
    await page.route('**/api/resource/template-instances/instance/report', route => route.fulfill({json: {currentUserPermissions: {capabilities: !recovering || writable ? ['updateResource'] : []}}}));
    await page.goto('/instances/edit/instance');
    const name = page.getByLabel('Instance name', {exact: true});
    await name.fill('Draft');
    await page.evaluate(() => { window.previousEditor = document.querySelector('cedar-embeddable-editor'); });
    await page.getByRole('button', {name: 'Save', exact: true}).click();
    await page.getByRole('button', {name: 'Reload metadata', exact: true}).click();
    recovering = true;
    await page.locator('.confirmation-dialog').getByRole('button', {name: 'Yes', exact: true}).click();
    await expect(name).toHaveValue('Server revision');
    expect(await page.evaluate(() => {
      const editor = document.querySelector('cedar-embeddable-editor');
      return {recreated: editor !== window.previousEditor, oldDisconnected: !window.previousEditor.isConnected, value: editor.currentMetadata.Value['@value'], readOnly: editor.config.readOnlyMode};
    })).toEqual({recreated: true, oldDisconnected: true, value: 'new', readOnly: !writable});
    if (writable) await expect(name).toBeEditable(); else await expect(name).not.toBeEditable();
  });
}

test('a description conflict requires Retry and keeps the draft on the new revision', async ({page, api}) => {
  let revision = '"old"', written;
  await page.route('**/api/resource/templates/template', route => route.fulfill({json: {...resource, 'schema:description': revision === '"old"' ? 'Original' : 'Changed elsewhere'}, headers: {ETag: revision}}));
  await page.route('**/api/resource/templates/template', route => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    written = route.request().headers()['if-match'];
    return revision === '"old"' ? route.fulfill({status: 412, json: {message: 'Changed'}}) : route.fulfill({json: resource, headers: {ETag: '"saved"'}});
  });
  await page.goto('/dashboard');
  await page.locator('.explorer-item[data-resource-id="template"]').click();
  const description = page.getByRole('textbox', {name: 'Description', exact: true});
  await description.fill('My draft');
  const save = page.getByRole('button', {name: 'Save', exact: true});
  await save.click();
  await expect(save).toBeDisabled();
  revision = '"new"';
  await page.getByRole('button', {name: 'Retry', exact: true}).click();
  await expect(description).toHaveValue('My draft');
  await expect(save).toBeEnabled();
  await save.click();
  await expect.poll(() => written).toBe('"new"');
});

// Another page of the same folder keeps its breadcrumb while it loads, since the location has not
// changed. Opening another folder clears the breadcrumb until that folder's listing arrives.
test('the folder breadcrumb stays while the next page loads and changes with the folder', async ({page, api}) => {
  const root = {...resource, '@id': 'root', resourceType: 'folder', 'schema:name': '/'};
  const folders = {
    home: {...resource, '@id': 'home', resourceType: 'folder', 'schema:name': 'My workspace'},
    archive: {...resource, '@id': 'archive', resourceType: 'folder', 'schema:name': 'Archive'},
  };
  const rows = Array.from({length: 60}, (_, i) => ({...resource, '@id': `row-${i}`, resourceType: 'instance', 'schema:name': `Row ${i}`}));
  rows[55] = folders.archive;
  await page.route('**/api/resource/folders/archive', route => route.fulfill({json: folders.archive, headers: {ETag: '"fixture-revision"'}}));
  const gates = [];
  await page.route(/\/folders\/(home|archive)\/contents\?/, async route => {
    const url = new URL(route.request().url());
    const id = url.pathname.includes('/archive/') ? 'archive' : 'home';
    const offset = Number(url.searchParams.get('offset') || 0);
    if (offset || id === 'archive') await new Promise(resolve => gates.push(resolve));
    await route.fulfill({json: {resources: id === 'home' ? rows.slice(offset, offset + 50) : [rows[1]], totalCount: id === 'home' ? rows.length : 1, pathInfo: [root, folders[id]]}});
  });
  await page.goto('/dashboard?view=list');
  const crumbs = page.locator('nav.breadcrumbs a');
  await expect(crumbs).toHaveText(['All', 'My workspace']);
  await page.getByRole('button', {name: 'Next', exact: true}).click();
  await expect(page.locator('.table-scroll')).toHaveAttribute('aria-busy', 'true');
  await expect(crumbs).toHaveText(['All', 'My workspace']);
  gates.shift()();
  await expect(page.locator('.paging')).toContainText('Displaying 51–60 of 60');
  await expect(crumbs).toHaveText(['All', 'My workspace']);
  await page.getByRole('link', {name: 'Archive', exact: true}).click();
  await expect(page.locator('.table-scroll')).toHaveAttribute('aria-busy', 'true');
  await expect(crumbs).toHaveCount(0);
  await expect.poll(() => gates.length).toBe(1);
  gates.shift()();
  await expect(crumbs).toHaveText(['All', 'Archive']);
  expect(api.requests.filter(request => request.method !== 'GET')).toEqual([]);
});
