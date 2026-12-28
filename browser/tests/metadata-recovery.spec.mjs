import {test,expect} from './fixtures.mjs';
for(const outcome of ['saved','unchanged','conflict','read failed','permission lost','missing revision'])
  test(`metadata save-status check: ${outcome}`,async({page,api})=>{
    const opened={'@id':'instance','schema:name':'Study record','schema:isBasedOn':'template'};
    let submitted,checking=false,writes=0,lastTag;
    await page.route('**/api/resource/template-instances/instance',async route=>{
      if(route.request().method()==='PUT'){
        writes++;lastTag=route.request().headers()['if-match'];submitted=route.request().postDataJSON();
        if(writes===1)return route.abort('failed');
        return route.fulfill({json:{'@id':'instance'},headers:{ETag:'"next"'}});
      }
      if(checking&&outcome==='read failed')return route.abort('failed');
      const data=!checking||outcome==='unchanged'?opened:{...submitted,...(outcome==='conflict'?{'schema:name':'Other author'}:{})};
      return route.fulfill({json:data,headers:checking&&outcome==='missing revision'?{}:{ETag:!checking||outcome==='unchanged'?'"opened"':'"confirmed"'}});
    });
    await page.goto('/instances/edit/instance');
    const name=page.getByLabel('Instance name',{exact:true}),save=page.getByRole('button',{name:'Save',exact:true});
    await name.fill('Submitted');await save.click();
    const check=page.getByRole('button',{name:'Check save status',exact:true});await expect(check).toBeVisible();
    // Check save status can unblock Save without a reload, so the toolbar does not ask for one.
    await expect(page.locator('.metadata-save-status')).toHaveText('Saving blocked');
    checking=true;
    if(outcome==='permission lost')await page.route('**/api/resource/template-instances/instance/report',route=>route.fulfill({json:{currentUserPermissions:{capabilities:[]}}}));
    await name.fill('Newer input');
    const component=await page.locator('cedar-embeddable-editor').elementHandle();
    await check.click();
    const resolved=['saved','unchanged'].includes(outcome);
    if(resolved){await expect(check).toHaveCount(0);await expect(save).toBeEnabled();}
    else {await expect(page.getByRole('alert')).not.toContainText('Checking save status');await expect(save).toBeDisabled();await expect(check).toBeEnabled();}
    await expect(name).toHaveValue('Newer input');expect(await component.evaluate(el=>el.isConnected)).toBe(true);expect(writes).toBe(1);
    if(resolved){await save.click();await expect(page.locator('.metadata-save-status')).toHaveText('Saved');expect(lastTag).toBe(outcome==='saved'?'"confirmed"':'"opened"');expect(submitted['schema:name']).toBe('Newer input');}
  });

test('restored metadata access saves the refused draft without reload',async({page,api})=>{
  let refused=true,writes=0;
  const saves=[];
  await page.route('**/api/resource/template-instances/instance',route=>{
    if(route.request().method()==='GET')return route.fallback();
    writes++;saves.push({body:route.request().postDataJSON(),etag:route.request().headers()['if-match']});
    return route.fulfill(refused?{status:403,json:{message:'Access refused'}}:{json:{'@id':'instance'},headers:{ETag:'"saved"'}});
  });
  await page.goto('/instances/edit/instance');
  const name=page.getByLabel('Instance name',{exact:true}),save=page.getByRole('button',{name:'Save',exact:true});
  await name.fill('Refused name');
  await page.evaluate(()=>{
    const cee=document.querySelector('cedar-embeddable-editor');
    cee.currentMetadata={...cee.currentMetadata,Title:{'@value':'Refused title'}};
    cee.dispatchEvent(new CustomEvent('change'));
  });
  await save.click();
  const check=page.getByRole('button',{name:'Recheck access',exact:true});await expect(check).toBeVisible();
  await expect(page.getByRole('button',{name:'Check save status',exact:true})).toHaveCount(0);
  await expect(page.locator('.metadata-save-status')).toHaveText('Saving blocked');
  refused=false;await name.fill('Newer name');await check.click();
  await expect(check).toHaveCount(0);await expect(save).toBeEnabled();await expect(name).toHaveValue('Newer name');
  expect(writes).toBe(1);await save.click();await expect(page.locator('.metadata-save-status')).toHaveText('Saved');expect(writes).toBe(2);
  // The save after the recheck writes the newest name and the refused draft's content, against the revision the recheck read.
  expect(saves[1].etag).toBe('"fixture-revision"');
  expect(saves[1].body['schema:name']).toBe('Newer name');
  expect(saves[1].body.Title).toEqual({'@value':'Refused title'});
});

test('phone permission warning keeps the message above all recovery actions',async({page,api})=>{
  await page.setViewportSize({width:375,height:667});
  await page.route('**/api/resource/template-instances/instance',route=>
    route.request().method()==='PUT'?route.fulfill({status:403,json:{message:'Access refused'}}):route.fallback());
  await page.goto('/instances/edit/instance');
  const name=page.getByLabel('Instance name',{exact:true});
  const alert=page.locator('.metadata-content > [role="alert"]');
  await expect(name).toBeEditable();
  await expect(alert).toHaveCount(0);
  await name.fill('Retained edit');
  await expect(alert).toHaveCount(0);
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await page.route('**/api/resource/template-instances/instance/report',route=>
    route.fulfill({json:{currentUserPermissions:{capabilities:[]}}}));
  await alert.getByRole('button',{name:'Recheck access'}).click();
  await expect(alert).toContainText('You do not currently have permission to update this artifact');
  const actions=alert.getByRole('button');
  await expect(actions).toHaveText(['Recheck access','Sign in again','Reload metadata']);
  for(const width of [1440,320,375]){
    await page.setViewportSize({width,height:width===1440?1000:667});
    const message=await alert.locator('span').first().boundingBox();
    for(const action of await actions.all()){
      const box=await action.boundingBox();
      if(width===1440)expect(box.x).toBeGreaterThanOrEqual(message.x+message.width-1);
      else expect(box.y).toBeGreaterThanOrEqual(message.y+message.height);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x+box.width).toBeLessThanOrEqual(width);
      await action.click({trial:true});
    }
  }
  await expect(name).toHaveValue('Retained edit');
});

test('confirmed metadata update without a revision recovers in place and keeps newer edits',async({page,api})=>{
  let stored={'@id':'instance','schema:name':'Study record','schema:isBasedOn':'template'};
  let writes=0,lastTag;
  await page.route('**/api/resource/template-instances/instance',route=>{
    if(route.request().method()==='PUT'){
      writes++;lastTag=route.request().headers()['if-match'];stored=route.request().postDataJSON();
      return route.fulfill({json:{'@id':'instance'},headers:writes===1?{}:{ETag:'"next"'}});
    }
    return route.fulfill({json:stored,headers:{ETag:writes?'"confirmed"':'"opened"'}});
  });
  await page.goto('/instances/edit/instance');
  const name=page.getByLabel('Instance name',{exact:true}),save=page.getByRole('button',{name:'Save',exact:true});
  await name.fill('Submitted');await save.click();
  const check=page.getByRole('button',{name:'Check save status',exact:true});
  await expect(check).toBeVisible();await expect(save).toBeDisabled();
  await expect(page.getByRole('alert')).toContainText('Use Check save status before saving again');
  const component=await page.locator('cedar-embeddable-editor').elementHandle();
  await name.fill('Newer input');await check.click();
  await expect(check).toHaveCount(0);await expect(save).toBeEnabled();await expect(name).toHaveValue('Newer input');
  expect(writes).toBe(1);expect(await component.evaluate(el=>el.isConnected)).toBe(true);
  await save.click();await expect(page.locator('.metadata-save-status')).toHaveText('Saved');
  expect(writes).toBe(2);expect(lastTag).toBe('"confirmed"');
});

test('dirty instance download asks for confirmation before downloading',async({page,api})=>{
  await page.goto('/instances/edit/instance');
  const name=page.getByLabel('Instance name',{exact:true});
  await expect(name).toBeEditable();
  await page.evaluate(()=>{
    const cee=document.querySelector('cedar-embeddable-editor');
    const host=cee.shadowRoot??cee;
    window.__downloads=[];
    const btn=document.createElement('button');
    btn.type='button';
    btn.setAttribute('data-download','instance');
    btn.textContent='Instance JSON-LD';
    btn.addEventListener('click',()=>window.__downloads.push('instance'));
    host.append(btn);
  });
  // Clean form downloads without confirmation.
  await page.locator('cedar-embeddable-editor button[data-download="instance"]').click();
  expect(await page.evaluate(()=>window.__downloads)).toEqual(['instance']);
  await expect(page.locator('dialog.confirmation-dialog')).toHaveCount(0);

  // Dirty form asks first; Cancel blocks, Yes proceeds.
  await name.fill('Unsaved title');
  await page.locator('cedar-embeddable-editor button[data-download="instance"]').click();
  const dialog=page.locator('dialog.confirmation-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Download without saving first?');
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(()=>window.__downloads)).toEqual(['instance']);

  await page.locator('cedar-embeddable-editor button[data-download="instance"]').click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button',{name:'Yes',exact:true}).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(()=>window.__downloads)).toEqual(['instance','instance']);
});

test('returning focus to the tab after a 401 save refusal automatically rechecks access and keeps edits',async({page,api})=>{
  let refused=true,writes=0;
  await page.route('**/api/resource/template-instances/instance',route=>{
    if(route.request().method()==='GET')return route.fallback();
    writes++;
    return route.fulfill(refused?{status:401,json:{message:'Session expired'}}:{json:{'@id':'instance'},headers:{ETag:'"saved"'}});
  });
  await page.goto('/instances/edit/instance');
  const name=page.getByLabel('Instance name',{exact:true}),save=page.getByRole('button',{name:'Save',exact:true});
  await name.fill('Retained across sign-in');
  await save.click();
  const recheck=page.getByRole('button',{name:'Recheck access',exact:true});
  await expect(recheck).toBeVisible();
  await expect(save).toBeDisabled();
  // First save retried once after forced token refresh before failing with 401.
  expect(writes).toBe(2);

  refused=false;
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(recheck).toHaveCount(0);
  await expect(save).toBeEnabled();
  await expect(name).toHaveValue('Retained across sign-in');
  await save.click();
  await expect(page.locator('.metadata-save-status')).toHaveText('Saved');
  expect(writes).toBe(3);
});
