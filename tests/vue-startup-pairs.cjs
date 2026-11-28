'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');
const {dataset} = require('./vue-performance.cjs');
const {start} = require('./helpers/pwa-server');

async function firstVisibleRows(browser, site, records, width) {
  const mobile = width === 390;
  const context = await browser.newContext({viewport:{width,height:900},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});
  try {
    const page = await context.newPage();
    const session = await context.newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', {rate:mobile ? 4 : 1});
    await page.goto(site.server.mainURL);
    await page.evaluate(({version,data}) => {
      localStorage.setItem(version.storage_names.book, JSON.stringify(data));
      localStorage.setItem(version.presentation_key, 'seen');
    }, {version:site.version, data:records});
    // Time the first recipe rows in the document, independently of driver polling.
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        if (!document.querySelector('#library-list [data-open="risotto"]')) return;
        observer.disconnect();
        requestAnimationFrame(() => requestAnimationFrame(() => { window.firstRowsMs = performance.now(); }));
      });
      observer.observe(document, {childList:true,subtree:true});
    });
    await page.goto(site.server.url+'?mode=business&tool=recipes', {waitUntil:'domcontentloaded'});
    await page.waitForFunction(() => window.firstRowsMs > 0);
    return await page.evaluate(() => Math.round(window.firstRowsMs));
  } finally { await context.close(); }
}

async function main() {
  const [reference, integration, output] = process.argv.slice(2);
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',args:['--no-sandbox']});
  const sites = {}, report = {browser:browser.version(), commits:{}, cells:[]};
  try {
    for (const [name, root] of Object.entries({reference,integration})) {
      const version = JSON.parse(await fs.readFile(path.join(root, 'pwa-version.json'), 'utf8'));
      sites[name] = {version, server:await start([root], {mount:version.manifest_id})};
      report.commits[name] = version.source_commit;
    }
    for (const [width,size] of [[1440,5000],[390,100],[390,600],[1440,10000],[390,10000]]) {
      const samples = {reference:[], integration:[]}, records = dataset(size);
      for (let round=0; round<8; round++) {
        const order = round%2 ? ['integration','reference'] : ['reference','integration'];
        for (const name of order) samples[name].push(await firstVisibleRows(browser,sites[name],records,width));
      }
      const median = values => {
        const ordered = [...values].sort((a,b) => a-b);
        assert.equal(ordered.length,8);
        return (ordered[3]+ordered[4])/2;
      };
      const cell = {width,size,samples,referenceMs:median(samples.reference),integrationMs:median(samples.integration)};
      report.cells.push(cell);
      console.log('Paired cold open', width, size, cell.referenceMs, '→', cell.integrationMs, 'ms');
      await fs.writeFile(output,JSON.stringify(report,null,2)+'\n');
    }
  } finally {
    await browser.close();
    await Promise.all(Object.values(sites).map(site=>site.server.close()));
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
