// Publish assets before their entry document. A failed build leaves the served app intact.
import {cp, mkdir, readdir, rename, copyFile, rm} from 'node:fs/promises';
const source=new URL('../.workspace-build/',import.meta.url);
const destination=new URL('../app/workspace-build/',import.meta.url);
// The build's module graph stays beside the build, where the payload check reads it, and is never
// served. A copy an earlier staging published is taken away.
const statistics='browser-stats.json';
await mkdir(destination,{recursive:true});
for(const entry of await readdir(source)){
  if(entry==='index.html'||entry===statistics)continue;
  await cp(new URL(entry,source),new URL(entry,destination),{recursive:true});
}
await rm(new URL(statistics,destination),{force:true});
await copyFile(new URL('index.html',source),new URL('index.next.html',destination));
await rename(new URL('index.next.html',destination),new URL('index.html',destination));
