import { chromium } from 'playwright';
import path from 'path';
const EXT=path.resolve('ext');
const ctx=await chromium.launchPersistentContext('/tmp/lc-'+Date.now(),{headless:false,channel:'chromium',
  args:[`--disable-extensions-except=${EXT}`,`--load-extension=${EXT}`]});
let sw=ctx.serviceWorkers()[0];
if(!sw){const p=await ctx.newPage();await p.goto('chrome://extensions/');
  sw=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:15000});}
console.log('LOADED OK, sw:',!!sw);
await ctx.close();process.exit(0);
