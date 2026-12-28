'use strict';
// 可选的离线追溯复验。Node.js 22+、Playwright、Chrome，运行 node trace-check.cjs <空目录>。
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const app = path.join(__dirname,'statement-pair.html');
const url = pathToFileURL(app).href;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const clean = msg => String(msg).replaceAll(url,'statement-pair.html').replaceAll(__dirname,'[package]').slice(0,400);
const report = {
  passed:false, htmlSha256:hash(fs.readFileSync(app)), playwright:require('playwright/package.json').version,
  recordCount:0, downloadCount:0, runs:[], issues:[], screenshot:'desktop-trace.png'
};
const source = '#unclaimed [data-id="R002"] button[data-trace="L011"]';
const back = '.candidate.traced [data-back]';
const row = id => '#matches article[data-id="' + id + '"]';

async function replay(browser, output, width, height, touch) {
  const run = {width,height,input:touch ? 'Chrome touch emulation' : 'Tab + Enter/Space',records:[],csv:{}};
  report.runs.push(run);
  const context = await browser.newContext({
    viewport:{width,height},isMobile:touch,hasTouch:touch,deviceScaleFactor:1,
    offline:true,serviceWorkers:'block',locale:'zh-CN',timezoneId:'Asia/Shanghai',
    reducedMotion:'reduce',acceptDownloads:true
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const issue = (type,msg) => report.issues.push({width,type,detail:clean(msg)});
  context.on('request', req => {
    const protocol = new URL(req.url()).protocol;
    if (!['file:','blob:','data:'].includes(protocol)) issue('external',protocol);
  });
  page.on('websocket',() => issue('external','WebSocket'));
  page.on('pageerror',e => issue('pageerror',e.message));
  page.on('console',m => { if (['warning','error'].includes(m.type())) issue('console',m.text()); });

  async function press(selector) {
    const el = page.locator(selector);
    assert.equal(await el.count(),1,selector);
    assert.ok(await el.isVisible() && await el.isEnabled(),selector + ' 应可用');
    if (touch) return el.tap();
    const limit = 2 + await page.locator('button,a,select,[tabindex],input').count();
    for (let i=0; i<=limit; i++) {
      if (await el.evaluate(n => n === document.activeElement)) {
        return page.keyboard.press(selector === back ? 'Space' : 'Enter');
      }
      await page.keyboard.press('Tab');
    }
    throw Error('Tab 无法到达 ' + selector);
  }

  // 读取浏览器实际下载的字节，分别比较进入追溯前、定位中及返回后的文件。
  async function csv(label, reference) {
    const [download] = await Promise.all([page.waitForEvent('download'),press('#export')]);
    const bytes = [];
    for await (const chunk of await download.createReadStream()) bytes.push(chunk);
    const content = Buffer.concat(bytes);
    run.csv[label] = hash(content);
    if (reference) assert.equal(run.csv[label],run.csv[reference],label + ' 改变了导出结果');
    report.downloadCount++;
    return content.toString('utf8').replace(/^\uFEFF/,'').trimEnd().split(/\r?\n/).slice(1);
  }

  async function check(step, target = null) {
    const state = await page.evaluate(() => {
      const $ = s => document.querySelector(s), count = s => document.querySelectorAll(s).length;
      const block = $('.candidate.traced');
      const selection = block && [
        block.closest('article').dataset.id, block.querySelector('.part.highlight')?.dataset.id,
        block.querySelector('[data-pick]')?.dataset.pick
      ];
      return {
        selection, markers:[count('.candidate.traced'),count('.part.highlight'),count('[data-back]')],
        traceButtons:count('#unclaimed [data-trace]'), waiting:Number($('#later').textContent),
        locked:Number($('#fixed').textContent), free:Number($('#loose').textContent),
        overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth)
      };
    });
    assert.deepEqual(state.selection,target,step);
    assert.deepEqual(state.markers,target ? [1,1,1] : [0,0,0],step + ' 标记数量');
    assert.equal(state.overflow,0,step + ' 页面横向溢出');
    run.records.push({step,...state});
    report.recordCount++;
    return state;
  }

  try {
    await page.goto(url);
    assert.equal(await page.evaluate(() => navigator.onLine),false);
    await press('[data-scene="2"]');
    const original = await check('contested');
    assert.equal(original.traceButtons,4);
    assert.match(await page.locator(row('L001')+' .impact').innerText(),/L011/);
    assert.match(await page.locator(row('L011')+' .impact').innerText(),/L001/);
    assert.deepEqual(await csv('before'),[
      'L001,,later,10000,,,1','L011,,later,10000,,,1',',R001,free,,4000,,',',R002,free,,6000,,'
    ]);
    const marked = ['L011','R002','R001+R002'];
    await press(source);
    await check('trace',marked);
    if (!touch) {
      await page.waitForFunction(() => !document.querySelector('#msg').textContent);
      await page.screenshot({path:path.join(output,report.screenshot),fullPage:true,animations:'disabled'});
    }
    await csv('during','before');
    await press(back);
    assert.ok(await page.locator(source).evaluate(n => n === document.activeElement),'应返回原入账按钮');
    assert.deepEqual(await check('back'),original);
    await csv('after','before');

    await press(source);
    await press('[data-scene="3"]');
    await check('switch');
    assert.ok(await page.locator('#unclaimed [data-id="R015"]').isVisible());
    assert.equal(await page.locator('#unclaimed [data-id="R015"] button').count(),0);
    await press('#undo');
    assert.deepEqual(await check('undo-switch'),original);
    await press(source);
    await press(row('L011') + ' [data-pick="R001+R002"]');
    const lock = await check('lock');
    assert.deepEqual([lock.traceButtons,lock.locked,lock.free,lock.waiting],[0,1,0,0]);
    await press('#undo');
    assert.deepEqual(await check('undo-lock'),original);
    await press(source);
    await press('#undo');
    await check('undo-while-tracing');
    assert.equal(await page.locator(row('L011')).count(),0,'定位不应占用撤销步骤');

    // 10 笔各 1 分，共 45 对候选。每页 6 组，R001 + R010 在第 9 组。
    await press('[data-dialog="importer"]');
    await press('#empty');
    const right = Array.from({length:10},(_,i) => 'R' + String(i+1).padStart(3,'0') + ',,2026-11-02,1,sale');
    for (const [side,rows] of [['L',['L100,,2026-11-02,2,sale']],['R',right]]) {
      const buffer = Buffer.from(['id,reference,day,cents,type',...rows].join('\n'));
      await page.locator('#file'+side).setInputFiles({name:side+'.csv',mimeType:'text/csv',buffer});
      await page.waitForFunction(n => document.querySelector('#fileStatus').innerText.includes('新增 '+n+' 行'),rows.length);
    }
    await press('#importer .primary[data-close]');
    const other = '#unclaimed [data-id="R010"] button[data-trace="L100"]';
    const first = await check('first-page');
    assert.equal(first.traceButtons,10);
    assert.equal(await page.locator('#matches .part[data-id="R010"]').count(),0);
    assert.equal((await csv('page1'))[0],'L100,,later,2,,,45');
    await press(other);
    await check('second-page',['L100','R010','R001+R010']);
    assert.match(await page.locator('.pagination').innerText(),/7\s*[–-]\s*12\s*\/\s*45/);
    await csv('page2','page1');
    await press(back);
    assert.ok(await page.locator(other).evaluate(n => n === document.activeElement));
    await check('back-from-page2');
  } catch (error) {
    issue('assertion',error.message);
  } finally {
    await context.close();
  }
}

async function main() {
  if (!process.argv[2]) throw Error('请指定空输出目录');
  const output = path.resolve(process.argv[2]);
  fs.mkdirSync(output,{recursive:true});
  assert.equal(fs.readdirSync(output).length,0,'请保留既有输出，另选空目录');
  const browser = await chromium.launch({channel:'chrome',headless:true});
  report.browser = 'Chrome ' + browser.version();
  try {
    for (const spec of [[1440,960,false],[390,844,true],[320,640,true]]) await replay(browser,output,...spec);
  } finally {
    await browser.close();
  }
  report.passed = report.issues.length === 0 && report.recordCount === 33 && report.downloadCount === 15;
  fs.writeFileSync(path.join(output,'trace.json'),JSON.stringify(report,null,2)+'\n');
  console.log(report.browser, report.recordCount+' 组追溯状态，'+report.downloadCount+' 次下载核对。');
  if (report.passed) console.log('PASS');
  else { console.error(report.issues); process.exitCode=1; }
}
main().catch(error => {console.error(clean(error.message)); process.exitCode=1;});
