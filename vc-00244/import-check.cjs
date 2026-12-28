'use strict';
// 在浏览器中使用文件选择器与真实导出。生成的额外边界数据只存在于本次测试中。
const {chromium}=require('playwright');
const {pathToFileURL}=require('node:url');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const file=n=>path.resolve(__dirname,n);
const head='id,reference,day,cents,type\n';
const temp=csv=>({name:'simulated.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
const out=process.argv[2];
if(!out)throw Error('请提供新的输出目录');
fs.mkdirSync(out,{recursive:true});
if(fs.readdirSync(out).length)throw Error('请选择空目录');
const report={passed:false,htmlSha256:require('node:crypto').createHash('sha256').update(fs.readFileSync(file('statement-pair.html'))).digest('hex'),runs:[],issues:[]};
async function run(b,width){
 const ctx=await b.newContext({viewport:{width,height:850},offline:true,serviceWorkers:'block',hasTouch:width<=390});
 const page=await ctx.newPage(),states=[];
 const pic=name=>page.screenshot({path:path.join(out,name+'.png')});
 page.setDefaultTimeout(5000);
 page.on('console',m=>{if(m.type()==='error')report.issues.push('console error')});
 page.on('pageerror',e=>report.issues.push(e.name));
 page.on('request',r=>{if(/^https?:/.test(r.url()))report.issues.push('external')});
 await page.goto(pathToFileURL(file('statement-pair.html')).href);
 const get=s=>page.locator(s),click=s=>width<=390?get(s).tap():get(s).click();
 const scene=i=>click('[data-scene="'+i+'"]');
 const show=()=>click('[data-dialog=importer]'),close=()=>click('#importer .primary');
 const csv=async selector=>{
  const [download]=await Promise.all([page.waitForEvent('download'),click(selector)]);
  const data=fs.readFileSync(await download.path(),'utf8').replace(/^\uFEFF/,'').trimEnd().replaceAll('\r','');
  await download.delete();return data;
 };
 async function audit(name,want){
  const view=await page.evaluate(()=>{
   const count=['auto','fixed','later','open','loose'].map(k=>Number(document.getElementById(k).textContent));
   const over=[...document.querySelectorAll('main *,header *,dialog[open] *')].filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+1&&!e.closest('svg')).map(e=>e.tagName+'.'+e.className);
   return {count,over,offline:!navigator.onLine,numbers:document.querySelector('#numbers').innerText};
  });
  assert.deepEqual(view.count,want,name);assert.ok(view.offline);
  assert.deepEqual(view.over,[],name+' '+width);states.push({name,...view});
 }
 async function upload(side,src,pattern){
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),click('[data-file='+side+']')]);
  await picker.setFiles(typeof src==='string'?file(src):src);
  await get('#fileStatus').filter({hasText:pattern}).waitFor();
 }
 const fixture=n=>'fixtures/'+n+'.csv';
 const full=[2,0,3,0,13],unique=[1,0,0,0,0],blank=[0,0,0,0,0];
 const left='statement-pair-input.csv',right='statement-pair-right.csv';
 await scene(3);await show();
 for(const [side,f] of [['L',left],['R',right]]){
  assert.equal(await csv('[data-download='+side+']'),fs.readFileSync(file(f),'utf8').trimEnd());
  for(let k=1;k<=2;k++){
   await upload(side,f,side==='L'?/跳过 5 行/:/跳过 15 行/);
   await audit('F1-'+side+k,full);
  }
 }
 await click('#empty');await audit('清空',blank);await close();await click('#undo');await audit('恢复',full);
 await click('#redo');await audit('重做',blank);await show();await upload('L',left,/新增 5 行/);
 await audit('仅左表',[0,0,0,5,0]);await upload('R',right,/新增 15 行/);await close();await audit('重建完整样本',full);
 await scene(0);await show();await upload('R',fixture('repeat-right'),/新增 1 行，跳过 1 行/);
 await audit('F2-1',[1,0,0,0,1]);await upload('R',fixture('repeat-right'),/新增 0 行，跳过 2 行/);
 await audit('F2-2',[1,0,0,0,1]);await close();
 assert.equal(await get('#unclaimed .part').getAttribute('data-id'),'R003');
 await scene(0);await show();await upload('L',fixture('claim-left'),/新增 1 行/);await close();
 await audit('F3-追加',[0,0,2,0,2]);await click('article[data-id=L011] [data-pick]');
 await audit('F3-锁定',[0,1,0,1,0]);await click('#undo');await audit('F3-撤销',[0,0,2,0,2]);
 await scene(0);const before=await csv('#export');
 for(const [n,f,reason] of [['E1',fixture('conflict-right'),/冲突/],['E2',fixture('bad-header-right'),/列名/],['E3',fixture('bad-amount-right'),/整数分/],['超限',temp('x'.repeat(40001)),/40,000/]]){
  await show();await upload('R',f,reason);await audit(n,unique);
  if(width===1280&&n==='E1')await pic('rejected-import');
  await close();assert.equal(await csv('#export'),before,n);
 }
 await show();await upload('R',fixture('extra-right'),/新增 2 行/);await close();
 await audit('N1-追加',[0,0,1,0,4]);await click('[data-pick="R003+R004"]');await audit('N1-选定',[0,1,0,0,2]);
 assert.equal(await csv('#export'),['ledger_id,bank_ids,method,ledger_cents,matched_cents,difference_cents,alternatives','L001,R003+R004,fixed,10000,10000,0,1',',R001,free,,4000,,',',R002,free,,6000,,'].join('\n'));
 await show();await click('#empty');
 for(const side of ['L','R'])await upload(side,temp(head+side+'555,T100,2024-02-29,-99999999,reversal'),/新增 1 行/);
 await close();await audit('负数与长金额',[1,0,0,0,0]);
 assert.ok((await csv('#export')).includes('L555,R555,exact,-99999999,-99999999,0,1'));
 await show();await click('#empty');await upload('L',temp(head+'L100,,2026-11-03,2,sale'),/新增 1 行/);
 await upload('R',temp(head+Array.from({length:64},(_,i)=>'R'+String(i+1).padStart(3,'0')+',,2026-11-03,1,sale').join('\n')),/新增 64 行/);
 await close();await audit('2016 组候选',[0,0,1,0,64]);
 assert.match(await get('.pagination').innerText(),/2016/);
 await click('.pagination button:last-child');assert.equal(await get('[data-pick]').first().getAttribute('data-pick'),'R001+R008');
 await click('[data-pick="R001+R008"]');await audit('跨页锁定',[0,1,0,0,62]);
 await click('[data-release]');await audit('跨页释放',[0,0,1,0,64]);
 await click('[data-dialog=journal]');assert.match(await get('#log').innerText(),/解除锁定/);
 await page.keyboard.press('Escape');assert.equal(await get('dialog[open]').count(),0);
 report.runs.push({width,states});await ctx.close();
}
(async()=>{
 const b=await chromium.launch({channel:'chrome'});
 try{
  report.chrome=b.version();
  for(const w of [1280,900,390,320])await run(b,w);
  assert.deepEqual(report.issues,[]);report.passed=true;
  report.recordCount=report.runs.reduce((s,r)=>s+r.states.length,0);
  console.log('PASS',report.runs.length,'个窗口，',report.recordCount,'项文件导入与边界复验');
 }finally{
  await b.close();fs.writeFileSync(path.join(out,'imports.json'),JSON.stringify(report,null,2)+'\n');
 }
})().catch(e=>{console.error(e.message);process.exitCode=1});
