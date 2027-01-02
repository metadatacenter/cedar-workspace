// Publish assets before their entry document. A failed build leaves the served app intact.
// The entry document is published twice: in the build's directory, and as app/index.html, the
// document a server returns for every route. Each is replaced atomically.
// Staging keeps the build it replaces, so a page opened before the swap can still load that build's
// lazy chunks, and removes every older file. Each staging records its own files for the next one.
import {cp, mkdir, readdir, rename, copyFile, rm, readFile, writeFile, stat, rmdir} from 'node:fs/promises';
const source=new URL('../.workspace-build/',import.meta.url);
const destination=new URL('../app/workspace-build/',import.meta.url);
// The build's module graph stays beside the build, where the payload check reads it, and is never
// served. A copy an earlier staging published is taken away.
const statistics='browser-stats.json';
const record='staged-files.json';
async function files(base,prefix=''){
  const found=[];
  for(const entry of await readdir(new URL(prefix,base),{withFileTypes:true})){
    const path=prefix+entry.name;
    if(entry.isDirectory())found.push(...await files(base,path+'/'));
    else found.push(path);
  }
  return found;
}
// Remove what neither build holds, then every directory that removal emptied.
async function prune(kept,prefix=''){
  let empty=true;
  for(const entry of await readdir(new URL(prefix,destination),{withFileTypes:true})){
    const path=prefix+entry.name;
    if(entry.isDirectory()&&await prune(kept,path+'/'))await rmdir(new URL(path,destination));
    else if(!entry.isDirectory()&&!kept.has(path))await rm(new URL(path,destination),{force:true});
    else empty=false;
  }
  return empty;
}
await stat(new URL('index.html',source));
const built=(await files(source)).filter(path=>path!==statistics);
// Stage only a reviewed adapter. A second staging of the same build is idempotent.
const adapter='keycloak/keycloak.js';
if(built.includes(adapter)){
  const {workspaceKeycloak}=await import('./keycloak-silent-sso.mjs');
  const original=await readFile(new URL('../node_modules/keycloak-js/lib/keycloak.js',import.meta.url),'utf8');
  const prepared=workspaceKeycloak(original);
  const asset=new URL(adapter,source);
  const current=await readFile(asset,'utf8');
  if(current===original)await writeFile(asset,prepared);
  else if(current!==prepared)throw new Error('Unexpected keycloak-js asset in Workspace build');
}
// Without a record from the staging before, what the served build holds is unknown and nothing is
// removed. The record this staging writes lets the next one prune.
let previous=null;
try{
  const listed=JSON.parse(await readFile(new URL(record,destination),'utf8'));
  if(Array.isArray(listed)&&listed.every(path=>typeof path==='string'))previous=listed;
}catch{}
await mkdir(destination,{recursive:true});
for(const entry of await readdir(source)){
  if(entry==='index.html'||entry===statistics)continue;
  await cp(new URL(entry,source),new URL(entry,destination),{recursive:true});
}
await rm(new URL(statistics,destination),{force:true});
for(const directory of [destination,new URL('../',destination)]){
  const entry=`index.${process.pid}.next.html`;
  await copyFile(new URL('index.html',source),new URL(entry,directory));
  await rename(new URL(entry,directory),new URL('index.html',directory));
}
const clean=process.argv.includes('--clean');
if(clean)await prune(new Set([...built,record]));
else if(previous)await prune(new Set([...built,...previous,record]));
const listing=`${record}.${process.pid}.next`;
await writeFile(new URL(listing,destination),JSON.stringify(built.sort(),null,1)+'\n');
await rename(new URL(listing,destination),new URL(record,destination));
