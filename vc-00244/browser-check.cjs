'use strict';
// 可选验收。在已配有 Chrome 和 Playwright 的环境运行 node browser-check.cjs <空目录>。
// 只通过网页控件操作，预期表来自题面和 CSV。脚本不调用网页内部的匹配、撤销或导出函数。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {createHash} = require('node:crypto');
const {chromium} = require('playwright');

const app = path.join(__dirname, 'statement-pair.html');
const url = pathToFileURL(app).href;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const matrix = [
  [1440, 960, 'keyboard'], [1280, 800, 'mouse'], [900, 800, 'mouse'],
  [768, 1024, 'keyboard'], [390, 844, 'touch'], [320, 640, 'touch']
];
const report = {
  passed: false, browser: '', playwright: require('playwright/package.json').version,
  htmlSha256: hash(fs.readFileSync(app)),
  isolation: 'file URL, fresh offline context per viewport, service workers blocked',
  input: {
    keyboard: 'Tab + Enter/Space on buttons, Tab + selectOption on date select',
    mouse: 'click, selectOption on date select',
    touch: 'Chrome touch emulation, tap, selectOption on date select'
  },
  countOrder: ['auto','fixed','later','open','loose'],
  recordCount: 0, downloadCount: 0, runs: [], screenshots: [], issues: []
};

// 单位均为分。按人工预期给出每笔账簿的处理方式与候选，独立列出未占用的右侧行号。
const amounts = [0, 4000,6000,3000,7000,8000,12000,9000,11000,6500,11500,7500,10500,8520,-900,1000];
const bank = n => 'R' + String(n).padStart(3, '0');
const A = 'R001+R002', B = 'R003+R004';
const ambiguous = ['L001',10000,'later',A,B];
const waiting = ['L001',10000,'later',A];
const empty = ['L001',10000,'open'];
const rest = [
  ['L002',20000,'later','R005+R006','R007+R008'],
  ['L003',18000,'later','R009+R010','R011+R012'],
  ['L004',8520,'exact','R013'], ['L005',-900,'exact','R014']
];
const table = {
  initial: [[ambiguous], [1,2,3,4]],
  locked: [[['L001',10000,'fixed',B]], [1,2]],
  unique: [[['L001',10000,'split',A]], []],
  sameDay: [[empty], [1,2]],
  contested: [[waiting,['L011',10000,'later',A]], [1,2]],
  claimed: [[empty,['L011',10000,'fixed',A]], []],
  complete: [[ambiguous,...rest], [1,2,3,4,5,6,7,8,9,10,11,12,15]],
  reviewed: [[['L001',10000,'fixed',A],...rest], [3,4,5,6,7,8,9,10,11,12,15]]
};
const header = 'ledger_id,bank_ids,method,ledger_cents,matched_cents,difference_cents,alternatives';
function expected(name) {
  const [ledgers, free] = table[name];
  const counts = {auto:0,fixed:0,later:0,open:0,loose:free.length};
  const rows = [], lines = [];
  for (const [id, cents, method, ...groups] of ledgers) {
    const chosen = method !== 'later' && method !== 'open';
    counts[method === 'split' || method === 'exact' ? 'auto' : method]++;
    rows.push({
      id, cents, method, bank: groups.flatMap(group => group.split('+')).sort(),
      picks: method === 'later' ? groups : [], releases: method === 'fixed' ? 1 : 0
    });
    lines.push([id, chosen ? groups[0] : '', method, cents,
      chosen ? cents : '', chosen ? 0 : '', groups.length].join(','));
  }
  for (const n of free) lines.push(['',bank(n),'free','',amounts[n],'',''].join(','));
  const freeCents = free.reduce((sum,n) => sum + amounts[n],0);
  return {counts:Object.values(counts), rows, free:free.map(bank), freeCents, lines:lines.sort()};
}
const article = id => '#matches article[data-id="' + id + '"]';
const choose = (id, ids) => article(id) + ' [data-pick="' + ids + '"]';
const scene = i => '[data-scene="' + i + '"]';

async function tabTo(page, selector) {
  // 不用 focus() 绕过 Tab 顺序。到达页面最后一项后，允许浏览器从页首重新开始。
  const limit = 2 + await page.locator('a,button,select,input,summary,textarea,[tabindex]').count();
  for (let i = 0; i <= limit; i++) {
    if (await page.evaluate(s => document.activeElement.matches(s), selector)) {
      const visibleFocus = await page.evaluate(() => {
        const el = document.activeElement, style = getComputedStyle(el);
        return el.matches(':focus-visible') && ((style.outlineStyle !== 'none' &&
          parseFloat(style.outlineWidth) > 0) || style.boxShadow !== 'none');
      });
      assert.equal(visibleFocus,true,selector + ' 缺少可见的焦点样式');
      return i;
    }
    await page.keyboard.press('Tab');
  }
  throw Error('Tab 无法到达 ' + selector);
}

async function inspect(page) {
  return page.evaluate(bankCents => {
    const $ = s => document.querySelector(s);
    const list = (node,s) => Array.from(node.querySelectorAll(s));
    function readCents(el) {
      const value = el.innerText.replace(/[¥￥元,\s]/g,'').replace('−','-');
      if (!/^-?\d+\.\d{2}$/.test(value)) throw Error('金额格式或可见性异常 ' + value);
      return Number(value.replace('.',''));
    }
    function ids(el) {
      return list(el,'.part[data-id]').map(n => {
        const id = n.dataset.id;
        if (!n.innerText.includes(id) || readCents(n.querySelector('.value')) !== bankCents[Number(id.slice(1))]) {
          throw Error(id + ' 行号或入账金额回显异常');
        }
        return id;
      }).sort();
    }
    const shown = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
    const boxes = [], zeroes = [], rows = [];
    let edgeCount = 0, maxEndpointError = 0;
    // 将真实 SVG 路径起、终点投影到 CSS 像素，和本行两侧的实际边界核对。
    function checkLines(el, left, right, stacked) {
      const caption = el.querySelector('.connector span').innerText.trim();
      const method = {'人工锁定':'fixed','同号同额':'exact','唯一拆分':'split','暂无匹配':'open'}[caption] ||
        (/待选|争用/.test(caption) ? 'later' : 'unknown');
      const paths = list(el,'.connector svg path');
      const targets = list(el,'.right .candidate').map(n => n.getBoundingClientRect());
      const n = method === 'open' ? 0 : stacked ? 1 : targets.length;
      const strokes = method === 'fixed' ? 2 : 1;
      if (paths.length !== n * strokes) throw Error(el.dataset.id + ' 连线数量异常');
      const from = stacked ? [(left.left+left.right)/2,left.bottom] : [left.right,(left.top+left.bottom)/2];
      for (const [i,line] of paths.entries()) {
        const target = targets[Math.floor(i/strokes)];
        const to = stacked ? [(right.left+right.right)/2,right.top] : [target.left,(target.top+target.bottom)/2];
        const matrix = line.getScreenCTM();
        const at = t => line.getPointAtLength(t).matrixTransform(matrix);
        const diff = (p,[x,y]) => Math.hypot(p.x-x,p.y-y);
        maxEndpointError = Math.max(maxEndpointError,diff(at(0),from),diff(at(line.getTotalLength()),to));
        const dashed = getComputedStyle(line).strokeDasharray !== 'none';
        if (dashed !== (method === 'later')) throw Error(el.dataset.id + ' 待选线型异常');
      }
      edgeCount += n;
      return method;
    }
    for (const el of list(document,'#matches article[data-id]')) {
      const id = el.dataset.id;
      const left = el.querySelector('.left').getBoundingClientRect();
      const right = el.querySelector('.right').getBoundingClientRect();
      const order = left.right <= right.left + 1 ? 'columns' : left.bottom <= right.top + 1 ? 'stack' : 'overlap';
      if (left.width <= 0 || right.width <= 0 || left.left < -1 || right.right > innerWidth + 1) {
        throw Error(id + ' 核对区超出视口或不可见');
      }
      boxes.push(order);
      const isActionable = e => shown(e) && !e.disabled && e.getAttribute('aria-disabled') !== 'true';
      rows.push({
        id, cents: readCents(el.querySelector('.left .amount')),
        method:checkLines(el,left,right,order === 'stack'), bank:ids(el.querySelector('.right')),
        picks: list(el,'[data-pick]').filter(isActionable).map(n => n.dataset.pick).sort(),
        releases: list(el,'[data-release]').filter(isActionable).length
      });
      const text = el.innerText.replace(/\s+/g,'');
      if (/差额[^\d−-]{0,10}0\.00/.test(text)) zeroes.push(id);
    }
    const count = id => {
      const s = $('#' + id).textContent.trim();
      if (!/^\d+$/.test(s)) throw Error(id + ' 的计数无效');
      return Number(s);
    };
    return {
      counts:['auto','fixed','later','open','loose'].map(count),
      days:$('#days').value, undo:!$('#undo').disabled, redo:!$('#redo').disabled,
      rows, free:ids($('#unclaimed')), freeCents:readCents($('#freeTotal')), zeroes, layout:[...new Set(boxes)],
      edgeCount, maxEndpointErrorPx:Math.ceil(maxEndpointError*1000)/1000,
      width:innerWidth, overflow:Math.max(0,document.documentElement.scrollWidth - innerWidth),
      offline:!navigator.onLine,
      conflict:shown($('#msg')) && $('#msg').innerText.includes('冲突')
    };
  }, amounts);
}

async function replay(browser, output, width, height, mode) {
  const run = {width,height,mode,tabPresses:0,actions:0,records:[]};
  report.runs.push(run);
  const context = await browser.newContext({
    viewport:{width,height}, deviceScaleFactor:1,
    offline:true, serviceWorkers:'block', acceptDownloads:true,
    hasTouch:mode === 'touch', isMobile:mode === 'touch',
    locale:'zh-CN', timezoneId:'Asia/Shanghai', reducedMotion:'reduce'
  });
  let step = 'startup';
  const issue = (type, detail) => report.issues.push({width,step,type,detail:clean(detail)});
  context.on('request', req => {
    const kind = new URL(req.url()).protocol;
    if (!['file:','blob:','data:'].includes(kind)) issue('external',kind + ' ' + req.resourceType());
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => issue('pageerror',error.message));
  page.on('console', msg => {
    if (['error','warning'].includes(msg.type())) issue('console.' + msg.type(), msg.text());
  });
  page.on('websocket', () => issue('external','WebSocket'));
  async function activate(selector, key='Enter') {
    const target = page.locator(selector);
    assert.equal(await target.count(),1,selector + ' 控件数量');
    assert.ok(await target.isVisible() && await target.isEnabled(),selector + ' 应可用');
    if (mode === 'keyboard') {
      run.tabPresses += await tabTo(page,selector);
      await page.keyboard.press(key);
    } else if (mode === 'touch') await target.tap();
    else await target.click();
    run.actions++;
  }
  async function sameDay() {
    if (mode === 'keyboard') {
      run.tabPresses += await tabTo(page,'#days');
    }
    // 日期选择是独立测试。无头模式下系统弹出的选项菜单由 selectOption 驱动。
    await page.locator('#days').selectOption('0');
    run.actions++;
  }
  async function downloadCsv(target) {
    const [download] = await Promise.all([page.waitForEvent('download'),activate('#export')]);
    assert.match(download.suggestedFilename(),/\.csv$/i);
    const stream = await download.createReadStream();
    const parts = [];
    for await (const chunk of stream) parts.push(chunk);
    const bytes = Buffer.concat(parts);
    const [first,...lines] = bytes.toString('utf8').replace(/^\uFEFF/,'').replace(/\r?\n$/,'').split(/\r?\n/);
    assert.equal(first, header);
    // 整行比对也检查差额留空、负号、候选数、未占用行以及是否夹带额外列。
    const accountLines = lines.slice(0,target.rows.length);
    assert.ok(accountLines.every(s => /^L[0-9]{3},/.test(s)),'账簿行应位于未占用行之前');
    assert.deepEqual(lines.sort(),target.lines,'实际下载内容与题面不符');
    report.downloadCount++;
    return {rowCount:lines.length,accountLines,sha256:hash(bytes)};
  }
  async function check(label, name, options={}) {
    step = label;
    const target = expected(name);
    const state = await inspect(page);
    assert.equal(state.offline,true);
    assert.equal(state.width,width);
    assert.equal(state.overflow,0,'页面出现横向溢出');
    assert.deepEqual(state.layout,[width > 840 ? 'columns' : 'stack'],'核对区的实际几何排列');
    assert.ok(state.maxEndpointErrorPx <= 1,'连接端点误差超过 1 CSS 像素：' + state.maxEndpointErrorPx);
    assert.deepEqual(state.counts,target.counts,'各状态计数');
    assert.deepEqual(state.rows,target.rows,'每条账簿的入账号和可用操作');
    assert.deepEqual(state.free,target.free,'未占用入账号');
    assert.equal(state.freeCents,target.freeCents,'未占用入账净额');
    assert.equal(state.days,name === 'sameDay' ? '0' : '1','日期窗口');
    if (options.conflict) assert.equal(state.conflict,true,'应提示锁定冲突');
    if (options.undo !== undefined) assert.equal(state.undo,options.undo,'撤销可用性');
    if (options.redo !== undefined) assert.equal(state.redo,options.redo,'重做可用性');
    const chosen = table[name][0].filter(row => ['fixed','split','exact'].includes(row[2]));
    for (const [id] of chosen) assert.ok(state.zeroes.includes(id),id + ' 应显示差额 0.00');
    const rec = {step,expected:name,...state};
    run.records.push(rec);
    if (options.shot) {
      const photo = width === 1440 ? 'desktop-' + label : width === 390 && options.phone
        ? 'phone-' + label : width === 320 && label === 'initial' ? 'compact' : '';
      if (photo) {
        // 让常规状态提示自然消失，冲突截图保留明确的错误提示。
        if (!options.conflict) await page.waitForFunction(() => !document.querySelector('#msg').textContent);
        rec.screenshot = photo + '.png';
        await page.screenshot({path:path.join(output,rec.screenshot),fullPage:true,animations:'disabled'});
        report.screenshots.push(rec.screenshot);
      }
    }
    if (options.csv) {
      rec.csv = await downloadCsv(target);
      const after = await inspect(page);
      for (const key of ['counts','free','freeCents','rows','days','undo','redo','zeroes']) {
        assert.deepEqual(after[key],state[key],'导出不应改变 ' + key);
      }
    }
    report.recordCount++;
  }

  try {
    await page.goto(url,{waitUntil:'load'});
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await check('initial','initial',{shot:true,phone:true,csv:true,undo:false,redo:false});
    await activate(choose('L001',B),'Space');
    await check('locked','locked',{shot:true,phone:true,csv:true,undo:true,redo:false});
    await activate(article('L001') + ' [data-release]');
    await check('released','initial',{shot:true,phone:true,csv:true});
    await activate('#undo');
    await check('undo-release','locked',{redo:true});
    await activate('#redo','Space');
    await check('redo-release','initial',{redo:false});
    await activate(scene(0));
    await check('unique','unique',{csv:true});
    await sameDay();
    await check('same-day','sameDay');
    await activate('#undo');
    await check('restore-date','unique',{redo:true});
    await activate(scene(2));
    await check('contested','contested',{shot:true,csv:true,redo:false});
    await activate(choose('L011',A));
    await check('claimed','claimed');
    await sameDay();
    await check('conflict','claimed',{shot:true,csv:true,conflict:true});
    await activate('#undo');
    await check('undo-claim','contested',{csv:true,redo:true});
    await activate(scene(3));
    await check('complete','complete',{shot:true,csv:true});
    await activate(choose('L001',A));
    await check('reviewed','reviewed',{csv:true});
    await activate(scene(1));
    await check('reset','initial');
    await activate('#undo');
    await check('undo-reset','reviewed');
  } catch (error) {
    issue('assertion',error.message);
  } finally {
    await context.close();
  }
}

function clean(value) {
  return String(value).replaceAll(url,'statement-pair.html').replaceAll(__dirname,'[package]')
    .replace(/\x1b\[[0-9;]*m/g,'').slice(0,700);
}
async function main() {
  if (!process.argv[2]) throw Error('用法：node browser-check.cjs <空输出目录>');
  const output = path.resolve(process.argv[2]);
  fs.mkdirSync(output,{recursive:true});
  if (fs.readdirSync(output).length) throw Error('请指定空目录以保留既有记录。');
  const browser = await chromium.launch({channel:'chrome',headless:true});
  report.browser = 'Chrome ' + browser.version();
  try {
    for (const [w,h,mode] of matrix) await replay(browser,output,w,h,mode);
  } finally {
    await browser.close();
  }
  report.externalRequests = report.issues.filter(i => i.type === 'external').length;
  report.consoleIssues = report.issues.filter(i => i.type.startsWith('console.')).length;
  report.pageErrors = report.issues.filter(i => i.type === 'pageerror').length;
  report.passed = report.issues.length === 0 && report.recordCount === 16 * matrix.length &&
    report.downloadCount === 9 * matrix.length && report.screenshots.length === 10;
  fs.writeFileSync(path.join(output,'browser.json'), JSON.stringify(report,null,2) + '\n');
  console.log(report.browser, matrix.length + ' 个窗口，' + report.recordCount + ' 组状态，' +
    report.downloadCount + ' 次 CSV 下载比对，' + report.screenshots.length + ' 张截图。');
  if (!report.passed) {
    console.error(report.issues);
    process.exitCode = 1;
  } else console.log('PASS');
}
main().catch(error => { console.error(clean(error.message)); process.exitCode = 1; });
