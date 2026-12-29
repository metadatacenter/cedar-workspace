import { comparePixels } from "./browser-tags.mjs";
import { readFile } from 'node:fs/promises';
import { test, expect, resource } from './fixtures.mjs';
const documents = JSON.parse(await readFile(new URL('../fixtures/preview.json', import.meta.url), 'utf8'));
// The first preview on a page loads and starts the real CEE bundle, which can take longer than the
// default 5 s on a loaded machine. A wait that includes that start-up allows 15 s.
const ceeStartup = {timeout: 15000};
async function setup(page, kind, options = {}) {
  const requests = [];
  // Exercise the actual installed CEE/CEF bundle, including its read-only controls.
  await page.route('**/third_party_components/**', route => route.fulfill({
    path: new URL('../../node_modules/cedar-embeddable-editor/cedar-embeddable-editor.js', import.meta.url).pathname,
    contentType:'text/javascript',
  }));
  const artifact = options.artifact ?? documents[kind];
  const item = {...resource, '@id':'preview-item',resourceType:kind,'schema:name':artifact['schema:name']};
  await page.route('**/api/resource/**', async route => {
    const req = route.request(), path = decodeURIComponent(new URL(req.url()).pathname);
    requests.push({path,method:req.method()});
    if (path.endsWith('/contents')) return route.fulfill({json:{resources:[item,{...resource,'@id':'folder',resourceType:'folder','schema:name':'Folder'}],totalCount:2,pathInfo:[]}});
    if (path.endsWith('/preview-item')) {
      if (options.delay) await options.delay;
      return route.fulfill(options.fail ? {status:403,json:{message:'Forbidden'}} : {json:artifact});
    }
    if (path.includes('/templates/') && kind === 'instance')
      return route.fulfill(options.templateStatus ? {status:options.templateStatus,json:{message:'You do not have the required capability on the artifact'}} : {json:options.template ?? documents.template});
    if (path.includes('/preview-item/')) return route.fulfill({json:item});
    return route.fallback();
  });
  await page.goto('/dashboard');
  await page.getByRole('button',{name:'Grid view',exact:true}).click();
  await expect(page.locator('.explorer-item')).toHaveCount(2);
  await expect(page.getByRole('button',{name:/^Preview /})).toHaveCount(1);
  return {button:page.getByRole('button',{name:'Preview '+item['schema:name'],exact:true}),requests};
}
for (const kind of ['template','element','field','instance']) {
  test(`full-size read-only ${kind} preview uses real CEE/CEF and returns focus`, async ({page,api}) => {
    const {button,requests} = await setup(page,kind);
    const before = page.url();
    await button.hover();
    await expect(page.getByRole('tooltip')).toHaveText('Preview');
    // No schema fetch until explicit activation.
    expect(requests.some(r => r.path.endsWith('/preview-item'))).toBe(false);
    await button.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[aria-busy]')).toHaveAttribute('aria-busy','false',{timeout:20000});
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    const viewer = dialog.locator(kind==='field'?'cedar-embeddable-field':'cedar-embeddable-editor');
    await expect(viewer).toBeVisible();
    await expect(dialog.getByRole('heading', {level: 2})).toHaveText(documents[kind]['schema:name']);
    // As on the tile behind it, the kind icon opens a line of facts and the name follows beneath.
    const listed = await page.locator(`.resource-icon[data-type="${kind}"] [data-cedar-icon]`).first().getAttribute('data-cedar-icon');
    await expect(dialog.locator('header .preview-facts .preview-kind [data-cedar-icon]')).toHaveAttribute('data-cedar-icon', listed);
    const type = {template:'Template', element:'Element', field:'Field', instance:'Instance'}[kind];
    await expect(dialog.locator('header .preview-facts')).toHaveText(
      kind === 'instance' ? `${type} · 1 day ago` : `${type} · 1.0.0 · Draft · 1 day ago`);
    const facts = await dialog.locator('header .preview-facts').boundingBox();
    const name = await dialog.locator('header h2').boundingBox();
    expect(facts.y + facts.height).toBeLessThanOrEqual(name.y);
    expect(Math.abs(name.x - facts.x)).toBeLessThanOrEqual(0.5);
    if (kind === 'field') await expect(viewer.locator('app-cedar-component-header')).toHaveCount(0);
    await expect(viewer.locator('.logo-block')).toHaveCount(0);
    if (kind !== 'field') {
      expect(await viewer.locator('.template-content').evaluate(el => getComputedStyle(el).padding)).toBe('0px');
    }
    if (kind === 'element') {
      await expect(viewer.locator('mat-expansion-panel')).toHaveCount(0);
      const heading = await dialog.locator('header h2').boundingBox();
      const body = await dialog.locator('section').boundingBox();
      expect(heading.y + heading.height).toBeLessThanOrEqual(body.y);
    }
    if (kind==='instance') {
      const text = viewer.getByRole('textbox',{name:'Specimen name',exact:true});
      await expect(text).toHaveJSProperty('readOnly',true);
      await expect(text).toHaveValue('Collected specimen');
      await text.press('x');
      await expect(text).toHaveValue('Collected specimen');
    } else await expect(viewer.locator('.cee-spec-box')).toContainText('80');
    await expect(viewer.locator('input:not([type=hidden]):not([readonly]):not(:disabled),textarea:not([readonly]):not(:disabled),select:not(:disabled),[contenteditable=true]')).toHaveCount(0);
    const metrics = await viewer.evaluate(el => ({transform:getComputedStyle(el).transform, font:getComputedStyle(el.shadowRoot.querySelector('input, textarea, .cee-spec-box')).fontSize}));
    expect(metrics.transform).toBe('none');
    expect(parseFloat(metrics.font)).toBeGreaterThanOrEqual(14);
    expect((await dialog.boundingBox()).width).toBeCloseTo(page.viewportSize().width * 0.6, 0);
    expect((await dialog.boundingBox()).height).toBeLessThan(500);
    expect(page.url()).toBe(before);
    expect(requests.every(r=>r.method==='GET')).toBe(true);
    if (await page.getByRole('tooltip').count()) await page.keyboard.press('Escape');
    if (['instance','element'].includes(kind) && comparePixels()) await expect(dialog).toHaveScreenshot(`${kind}-preview.png`);
    await dialog.getByRole('button',{name:'Close preview'}).focus();
    if (await page.getByRole('tooltip').count()) {
      await page.keyboard.press('Escape');
      await expect(dialog).toBeVisible();
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(button).toBeFocused();
    await expect(page.locator('.explorer-item.selected')).toHaveCount(0);
    await button.click();
    await expect(page.getByRole('dialog').locator('[aria-busy]')).toHaveAttribute('aria-busy','false');
    await page.getByRole('button',{name:'Close preview'}).click();
    await expect(button).toBeFocused();
  });
}
test('a denied preview can be closed and does not offer editing',async ({page,api}) => {
  const {button} = await setup(page,'template',{fail:true});
  await button.click();
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  await page.getByRole('button',{name:'Close preview'}).click();
  await expect(button).toBeFocused();
});
// An instance can be shared with someone its template is not. Trying again cannot help, so the
// preview says why, rather than that it could not be loaded.
test('an instance preview whose template is not readable says so',async ({page,api}) => {
  const {button} = await setup(page,'instance',{templateStatus:403});
  await button.click();
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(
    "You do not have access to this instance's template, so it cannot be shown.");
});
test('an instance preview whose template fails otherwise asks to try again',async ({page,api}) => {
  const {button} = await setup(page,'instance',{templateStatus:500});
  await button.click();
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(
    'This preview could not be loaded. Close it and try again.');
});
test('closing during a pending preview never mounts the late result',async ({page,api}) => {
  let release;
  const delay = new Promise(resolve=>{release=resolve;});
  const {button} = await setup(page,'template',{delay});
  await button.click();
  const dialog = page.locator('dialog.artifact-preview');
  await expect(dialog).toHaveClass(/is-preparing/);
  await expect(dialog.locator('header')).toBeHidden();
  await expect(dialog.locator('.dialog-preparing-status')).toHaveText('Loading…');
  // The status region stays exposed while the rest of the dialog is hidden, and says the same.
  await expect(dialog.getByRole('status')).toHaveText('Loading…');
  await page.getByRole('button',{name:'Close preview'}).click();
  release();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('cedar-embeddable-editor')).toHaveCount(0);
  await expect(button).toBeFocused();
});

for (const kind of ['template', 'element', 'field', 'instance']) {
  test(`${kind} preview reveals its heading and rendered viewer together`, async ({page,api}) => {
    let release;
    const delay = new Promise(resolve => {release = resolve;});
    const {button} = await setup(page, kind, {delay});
    await button.click();
    const dialog = page.locator('dialog.artifact-preview');
    await expect(dialog).toHaveClass(/is-preparing/);
    await expect(dialog.locator('header')).toBeHidden();
    await expect(dialog.locator('.dialog-preparing-status')).toHaveText('Loading…');
    await expect(dialog.getByRole('status')).toHaveText('Loading…');
    await expect(dialog.getByRole('button', {name:'Close preview', exact:true})).toBeVisible();
    expect(await dialog.evaluate(el => el.matches(':modal'))).toBe(true);
    await page.evaluate(() => {
      window.previewFrames = [];
      const sample = () => {
        const el = document.querySelector('dialog.artifact-preview');
        if (el && getComputedStyle(el).visibility === 'visible') {
          const viewer = el.querySelector('cedar-embeddable-editor, cedar-embeddable-field');
          const field = viewer?.shadowRoot?.querySelector('input, textarea, .cee-spec-box');
          window.previewFrames.push({height:el.getBoundingClientRect().height,
            viewerHeight:viewer?.getBoundingClientRect().height ?? 0,
            fieldHeight:field?.getBoundingClientRect().height ?? 0});
        }
        window.previewFrameId = requestAnimationFrame(sample);
      };
      sample();
    });
    release();
    await expect(dialog.locator('section')).toHaveAttribute('aria-busy', 'false', ceeStartup);
    await expect(dialog.getByRole('heading', {level:2})).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.previewFrames.length)).toBeGreaterThan(2);
    const frames = await page.evaluate(() => {
      cancelAnimationFrame(window.previewFrameId);
      return window.previewFrames;
    });
    expect(frames.every(frame => frame.viewerHeight > 0 && frame.fieldHeight > 0)).toBe(true);
    expect(new Set(frames.map(frame => frame.height)).size).toBe(1);
    await expect(dialog.getByRole('button', {name:'Close preview', exact:true})).toBeFocused();
  });
}

test('preview fits a narrow screen without scaling its fonts', async ({page,api}) => {
  await page.setViewportSize({width:375,height:800});
  const {button} = await setup(page,'instance');
  await button.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('[aria-busy]')).toHaveAttribute('aria-busy','false',ceeStartup);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  expect(await dialog.locator('section').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  await expect(dialog.getByRole('textbox',{name:'Specimen name'})).toHaveCSS('font-size','14px');
  expect((await dialog.boundingBox()).height).toBeLessThan(500);
  if (await page.getByRole('tooltip').count()) await page.keyboard.press('Escape');
  if (comparePixels()) await expect(dialog).toHaveScreenshot('instance-preview-mobile.png');
  await page.getByRole('button',{name:'Close preview'}).click();
  await expect(button).toBeFocused();
});

// Try out leaves the name's line only on a phone, and only when the name needs that line to itself.
for (const [width, name, beneath] of [
  [375, 'Specimen record', false],
  [320, 'Specimen record', false],
  [375, 'Tide gauge readings from every station on the northern coast, collected by hand each morning', true],
  [320, 'Tide gauge readings from every station on the northern coast, collected by hand each morning', true],
  [768, 'Tide gauge readings from every station on the northern coast, collected by hand each morning', false],
]) test(`the preview at ${width} puts Try out ${beneath ? 'beneath' : 'beside'} the name "${name.slice(0, 15)}"`, async ({page, api}) => {
  await page.setViewportSize({width, height: 800});
  const {button} = await setup(page, 'instance', {artifact: {...structuredClone(documents.instance), 'schema:name': name}});
  await button.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('[aria-busy]')).toHaveAttribute('aria-busy', 'false', ceeStartup);
  const title = dialog.getByRole('heading', {level: 2});
  await expect(title).toHaveText(name);
  const heading = await title.boundingBox();
  const action = await dialog.getByRole('button', {name: 'Try out', exact: true}).boundingBox();
  const close = await dialog.getByRole('button', {name: 'Close preview', exact: true}).boundingBox();
  const middle = (box) => box.y + box.height / 2;
  expect(await dialog.locator('header').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(action.x + action.width).toBeLessThanOrEqual(close.x);
  if (!beneath) {
    expect(Math.abs(middle(action) - middle(heading))).toBeLessThanOrEqual(1);
    expect(action.x).toBeGreaterThanOrEqual(heading.x + heading.width);
    return;
  }
  expect(action.y).toBeGreaterThanOrEqual(heading.y + heading.height);
  // The name has the whole line up to Close, which stays beside the name's first line.
  expect(heading.x + heading.width).toBeGreaterThanOrEqual(action.x + action.width - 1);
  const line = await title.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const first = range.getClientRects()[0];
    return first.y + first.height / 2;
  });
  expect(Math.abs(middle(close) - line)).toBeLessThanOrEqual(2);
});

for (const width of [1440, 768, 375]) test(`read-only Preview exposes complete field and element labels at ${width}`, async ({page,api}, info) => {
  await page.setViewportSize({width,height:800});
  const fieldName = 'Specimen collection and environmental observation notes from collaborating research institutions';
  const elementName = 'Nested specimen processing measurements from collaborating international research laboratories';
  const nestedName = 'Detailed collection location and environmental conditions recorded at the original sampling site';
  const template = structuredClone(documents.template);
  const element = structuredClone(documents.element);
  template._ui.propertyLabels.name = fieldName;
  element._ui.propertyLabels.name = nestedName;
  element.properties['@context'] = {type:'object',properties:{name:{enum:['https://example.org/name']}},required:['name'],additionalProperties:false};
  template.properties.element = element;
  template.properties['@context'].properties.element = {enum:['https://example.org/element']};
  template._ui.order.push('element');
  template._ui.propertyLabels.element = elementName;
  template.required.push('element');
  const instance = {...structuredClone(documents.instance), element:{'@id':'urn:cedar:preview:nested','@context':{name:'https://example.org/name'},name:{'@value':'Nested observation'}}};
  const {button,requests} = await setup(page,'instance',{artifact:instance,template});
  await button.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('[aria-busy]')).toHaveAttribute('aria-busy','false',ceeStartup);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  const viewer = dialog.locator('cedar-embeddable-editor');
  for (const name of [fieldName,elementName,nestedName]) {
    const label = viewer.locator('.title-label').filter({hasText:name});
    await expect(label).toHaveText(name);
    await label.scrollIntoViewIfNeeded();
    const visible = await label.evaluate(el => {
      const range = document.createRange();range.selectNodeContents(el);
      const box = el.getBoundingClientRect();
      return {whiteSpace:getComputedStyle(el).whiteSpace,
        complete:[...range.getClientRects()].every(r=>r.left>=box.left-1&&r.right<=box.right+1&&r.top>=box.top-1&&r.bottom<=box.bottom+1)};
    });
    expect(visible.whiteSpace).not.toBe('nowrap');
    expect(visible.complete).toBe(true);
  }
  await expect(viewer.getByRole('textbox',{name:fieldName,exact:true})).toHaveValue('Collected specimen');
  await expect(viewer.getByRole('textbox',{name:nestedName,exact:true})).toHaveValue('Nested observation');
  await expect(viewer.locator('input:not([type=hidden]):not([readonly]):not(:disabled),textarea:not([readonly]):not(:disabled)')).toHaveCount(0);
  await dialog.locator('section').evaluate(el=>{el.scrollTop=0;});
  await page.screenshot({path:info.outputPath(`wrapped-preview-${width}.png`)});
  expect(requests.every(r=>r.method==='GET')).toBe(true);
});

test('list rows offer the same preview without selecting or opening the artifact', async ({page,api}) => {
  await setup(page,'template');
  await page.getByRole('button',{name:'List view',exact:true}).click();
  // Wait for the list button; the grid button has the same accessible name.
  const eyes = page.locator('.row-actions').getByRole('button',{name:/^Preview /});
  await expect(eyes).toHaveCount(1);
  await expect(page.locator('.explorer-item').last().getByRole('button',{name:/^Preview /})).toHaveCount(0);
  await eyes.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('[aria-busy]')).toHaveAttribute('aria-busy','false',ceeStartup);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(dialog.locator('cedar-embeddable-editor .cee-spec-box')).toContainText('80');
  await page.getByRole('button',{name:'Close preview'}).click();
  await expect(eyes).toBeFocused();
  await expect(page.locator('.explorer-item.selected')).toHaveCount(0);
});


test('long previews scroll within the viewport while the close button stays visible', async ({page,api}) => {
  const {button} = await setup(page,'template');
  const template = structuredClone(documents.template);
  template._ui.order = [];
  for (let i=0;i<40;i++) {
    const key = 'field'+i;
    template._ui.order.push(key);
    template._ui.propertyLabels[key] = 'Field '+i;
    template.properties[key] = structuredClone(documents.field);
  }
  await page.route('**/api/resource/templates/preview-item', route=>route.fulfill({json:template}));
  await button.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('[aria-busy]')).toHaveAttribute('aria-busy','false',ceeStartup);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  const body = dialog.locator('section');
  expect(await body.evaluate(el=>el.scrollHeight>el.clientHeight)).toBe(true);
  const box = await dialog.boundingBox();
  expect(box.height).toBeLessThan(page.viewportSize().height);
  await body.evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await expect(dialog.getByRole('button',{name:'Close preview'})).toBeInViewport();
  await expect(dialog.locator('cedar-embeddable-editor').getByText('Field 39',{exact:true})).toBeInViewport();
});

for (const [name, type] of [['nihField', 'NIH Grant ID'], ['attributeField', 'Attribute–value pairs']]) {
  test(`CEF owns the complete ${name} preview inside Workspace`, async ({page,api}) => {
    const {button} = await setup(page,'field',{artifact:documents[name]});
    await button.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('[aria-busy]')).toHaveAttribute('aria-busy','false',ceeStartup);
    const field = dialog.locator('cedar-embeddable-field');
    await expect(field.locator('.cee-field-type')).toHaveText(type);
    await expect(field.locator('.cee-field-type [data-field-type-icon]')).toBeVisible();
    await expect(field.locator('.cee-field-spec-description')).toHaveText('A description supplied by the field artifact.');
    await expect(dialog.locator('section > p')).toHaveCount(0);
    if (name === 'nihField') await expect(field.locator('.cee-spec-box')).toBeEmpty();
    expect((await dialog.boundingBox()).height).toBeLessThan(400);
    if (await page.getByRole('tooltip').count()) await page.keyboard.press('Escape');
    if (comparePixels()) await expect(dialog).toHaveScreenshot(`${name}-preview.png`);
  });
}


test('element previews retain separators between fields without a trailing rule', async ({page, api}) => {
  const artifact = structuredClone(documents.element);
  artifact.properties.second = structuredClone(artifact.properties.name);
  artifact._ui.order.push('second');
  artifact._ui.propertyLabels.second = 'Second field';
  const {button} = await setup(page, 'element', {artifact});
  await button.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('[aria-busy]')).toHaveAttribute('aria-busy', 'false', ceeStartup);
  const fields = dialog.locator('.non-iterable-component');
  await expect(fields).toHaveCount(2);
  await expect(fields.first()).toHaveCSS('border-bottom-width', '1px');
  await expect(fields.last()).toHaveCSS('border-bottom-width', '0px');
});

test('moving the preview heading preserves nested element structure', async ({page, api}) => {
  const artifact = structuredClone(documents.element);
  artifact.properties.nested = structuredClone(documents.element);
  artifact._ui.order.push('nested');
  artifact._ui.propertyLabels.nested = 'Nested specimen';
  const {button} = await setup(page, 'element', {artifact});
  await button.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('[aria-busy]')).toHaveAttribute('aria-busy', 'false', ceeStartup);
  await expect(dialog.locator('header h2')).toHaveText(artifact['schema:name']);
  const nested = dialog.locator('mat-expansion-panel');
  await expect(nested).toHaveCount(1);
  await expect(nested.locator('mat-expansion-panel-header')).toContainText('Nested specimen');
  await expect(nested.locator('.cee-spec-box')).toBeVisible();
  await nested.locator('mat-expansion-panel-header').click();
  await expect(nested.locator('.cee-spec-box')).not.toBeVisible();
});

for (const kind of ['template', 'element', 'field', 'instance']) {
  test(`trying a ${kind} is editable, disposable and never writes an artifact`, async ({page, api}) => {
    const {button, requests} = await setup(page, kind);
    await button.click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', {name:'Try out', exact:true}).click();
    await expect(dialog.locator('section')).toHaveAttribute('aria-busy', 'false');
    await expect(dialog.locator('.try-out-notice')).toContainText('nothing is saved');
    // The preview's status region says so once the trial has loaded.
    await expect(dialog.getByRole('status')).toContainText('nothing is saved');
    await expect(dialog.locator('.try-out-notice')).toHaveCSS('text-align', 'center');
    const viewer = dialog.locator(kind === 'field' ? 'cedar-embeddable-field' : 'cedar-embeddable-editor');
    const input = viewer.getByRole('textbox', {name:'Specimen name', exact:true});
    await expect(input).toBeEditable();
    await input.fill('Disposable experiment');
    await expect(input).toHaveValue('Disposable experiment');
    await expect(dialog.getByRole('button', {name:/save|download/i})).toHaveCount(0);
    await dialog.getByRole('button', {name:'Back to preview', exact:true}).click();
    await expect(dialog.locator('section')).toHaveAttribute('aria-busy', 'false');
    if (kind === 'instance') await expect(input).toHaveValue('Collected specimen');
    else await expect(viewer.locator('.cee-spec-box')).toContainText('80');
    await dialog.getByRole('button', {name:'Try out', exact:true}).click();
    await expect(input).toBeEditable();
    await expect(input).not.toHaveValue('Disposable experiment');
    await input.fill('Discard on close');
    await dialog.getByRole('button', {name:'Close preview', exact:true}).click();
    await button.click();
    await dialog.getByRole('button', {name:'Try out', exact:true}).click();
    await expect(input).toBeEditable();
    await expect(input).not.toHaveValue('Discard on close');
    expect(requests.every(request => request.method === 'GET')).toBe(true);
  });
}
test('Tab and Shift+Tab go round the preview, through the editor, without leaving it', async ({page, api}) => {
  const {button} = await setup(page, 'template');
  await button.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', {name:'Try out', exact:true}).click();
  await expect(dialog.locator('section')).toHaveAttribute('aria-busy', 'false', ceeStartup);
  const input = dialog.locator('cedar-embeddable-editor').getByRole('textbox', {name:'Specimen name', exact:true});
  await expect(input).toBeEditable();
  await input.evaluate(element => element.setAttribute('data-test-field', ''));
  // Where focus is, looking through the editor's shadow root: whether it is inside the dialog, inside
  // the editor, and on the Specimen name field, with a mark to tell each stop apart.
  const place = () => page.evaluate(() => {
    let element = document.activeElement;
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
    let inside = false;
    for (let node = element; node && !inside; node = node.parentNode ?? node.host) inside = node.localName === 'dialog';
    window.__stop = (window.__stop ?? 0) + 1;
    if (element && !element.hasAttribute('data-test-stop')) element.setAttribute('data-test-stop', String(window.__stop));
    return {
      inside,
      editor: element?.getRootNode() instanceof ShadowRoot,
      field: !!element?.hasAttribute('data-test-field'),
      id: element?.getAttribute('data-test-stop'),
    };
  });
  const back = dialog.getByRole('button', {name:'Back to preview', exact:true});
  await back.focus();
  const start = await place();
  const stops = [];
  for (let i = 0; i < 100; i++) {
    await page.keyboard.press('Tab');
    const stop = await place();
    expect(stop.inside, `Tab ${i + 1} stays in the preview`).toBe(true);
    if (stop.id === start.id) break;
    stops.push(stop);
  }
  expect(stops.length).toBeLessThan(100);
  // Tab reached the editor's field before coming round, and the last stop is inside the editor.
  expect(stops.some(stop => stop.editor && stop.field)).toBe(true);
  expect(stops.at(-1).editor).toBe(true);
  // Shift+Tab from the first stop comes round to that last one.
  await page.keyboard.press('Shift+Tab');
  const last = await place();
  expect(last.inside).toBe(true);
  expect(last.id).toBe(stops.at(-1).id);
  await page.keyboard.press('Tab');
  expect((await place()).id).toBe(start.id);
});

test('artifact preview dialog scrolls header and body together at 400% zoom (360 by 180)', async ({page, api}) => {
  const {button} = await setup(page, 'template');
  await button.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[aria-busy]')).toHaveAttribute('aria-busy', 'false', {timeout: 20000});
  await page.setViewportSize({width: 360, height: 180});
  const metrics = await dialog.evaluate((el) => {
    const body = el.querySelector('section');
    return {
      dialogOverflowY: getComputedStyle(el).overflowY,
      dialogScrollHeight: el.scrollHeight,
      dialogClientHeight: el.clientHeight,
      sectionHeight: Math.round(body.getBoundingClientRect().height),
    };
  });
  expect(['auto', 'scroll']).toContain(metrics.dialogOverflowY);
  expect(metrics.dialogScrollHeight).toBeGreaterThan(metrics.dialogClientHeight);
  expect(metrics.sectionHeight).toBeGreaterThan(100);
});
