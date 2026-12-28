'use strict';

/*
 * 在题包中执行 node statement-pair-check.cjs 或追加 --json 获取逐项证据。
 * 脚本只读本目录的 HTML、两份主输入与 fixtures 中的 CSV。直接调用页面的计算、导入和导出代码。
 * 预期结果由另一条路径生成。先汇集入账侧所有整笔与二元组，再给账簿分配。
 * 不使用网页的候选枚举、配对键或日期序号来计算预期值。
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8').replace(/\r?\n$/, '');
const html = read('statement-pair.html');
const leftCsv = read('statement-pair-input.csv');
const rightCsv = read('statement-pair-right.csv');
function script(id) {
  const pattern = new RegExp('<script\\b[^>]*\\bid=["\']' + id + '["\'][^>]*>([\\s\\S]*?)</script>', 'g');
  const hits = [...html.matchAll(pattern)];
  assert.equal(hits.length, 1, '应只有一个脚本块 #' + id);
  return hits[0][1];
}
assert.equal(script('leftCsv'), leftCsv);
assert.equal(script('rightCsv'), rightCsv);
const M = vm.runInNewContext(script('engine') + '\nReconcile', { TextEncoder, TextDecoder }, {
  filename: 'statement-pair.html#engine', timeout: 3000,
  contextCodeGeneration: { strings: false, wasm: false }
});

const inputHeader = 'id,reference,day,cents,type';
const outputHeader = 'ledger_id,bank_ids,method,ledger_cents,matched_cents,difference_cents,alternatives';
const csv = rows => [inputHeader, ...rows].join('\n');
function parseRows(raw, side) {
  const { rows } = M.merge([], csv(raw), side);
  const roundtrip = Array.from(rows, r => [r.id, r.ref, r.day, r.cents, r.type].join(','));
  assert.deepEqual(roundtrip.sort(), [...raw].sort(), side + ' 侧输入逐字段核对');
  return rows;
}
const make = (left, right, days = 1) => ({
  left: parseRows(left, 'L'), right: parseRows(right, 'R'), days, locks: {}
});
const preset = n => M.preset(leftCsv, rightCsv, n);
const ids = group => Array.from(group, x => x.id).sort().join('+');
const sum = rows => rows.reduce((n, r) => n + r.cents, 0);
const report = {
  status: 'PASS', node: process.version, unit: '分', embeddedInputsMatchFiles: true,
  scenes: [], rejected: [], boundary: {}, generated: {}
};

// 公历序号只用整数运算，可跨月、跨年及跨闰日比较。
function ordinal(day) {
  const [year, month, date] = day.split('-').map(Number);
  const y = year - 1;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const before = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  return 365 * y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400)
    + before[month - 1] + date + Number(leap && month > 2);
}

function oracle(s) {
  const pool = new Map();
  function index(group) {
    const bucket = [group[0].type, group[0].ref, sum(group)].join('/');
    if (!pool.has(bucket)) pool.set(bucket, []);
    pool.get(bucket).push(group);
  }
  const parts = s.right.filter(x => x.ref === '' && x.type === 'sale');
  for (const r of s.right) if (r.ref) index([r]);
  for (let i = 1; i < parts.length; i++) {
    for (let j = 0; j < i; j++) index([parts[j], parts[i]]);
  }
  const reserved = new Set(Object.values(s.locks).flatMap(key => key.split('+')));
  const lines = Array.from(s.left, l => {
    const bucket = [l.type, l.ref, l.cents].join('/');
    const valid = (pool.get(bucket) || []).filter(group =>
      group.every(r => Math.abs(ordinal(l.day) - ordinal(r.day)) <= s.days));
    const lock = s.locks[l.id];
    const options = valid.filter(group => lock ? ids(group) === lock : group.every(r => !reserved.has(r.id)));
    if (lock) assert.equal(options.length, 1, l.id + ' 的锁定必须可用');
    return { l, lock, options, involved: new Set(options.flat().map(r => r.id)) };
  });
  const counts = { auto: 0, fixed: 0, later: 0, open: 0 };
  const used = [];
  for (const line of lines) {
    const unique = line.options.length === 1 && !lines.some(other =>
      other !== line && line.options[0].some(r => other.involved.has(r.id)));
    line.kind = line.lock ? 'fixed' : !line.options.length ? 'open' : unique ? 'auto' : 'later';
    line.choice = line.lock || unique ? line.options[0] : null;
    counts[line.kind]++;
    if (line.choice) used.push(...line.choice.map(r => r.id));
  }
  assert.equal(new Set(used).size, used.length);
  return { lines, counts, free: Array.from(s.right).filter(x => !used.includes(x.id)) };
}

// 导出逐单元格比较，然后重新汇总每一侧的金额与编号。待查行的差额应保留空值。
function checkCsv(actual, expected, state) {
  const rows = M.exportCsv(actual).replace(/\r?\n$/, '').split(/\r?\n/);
  assert.equal(rows.shift(), outputHeader);
  const wanted = expected.lines.map(({ l, kind, choice, options }) => {
    const mode = kind === 'auto' ? (choice.length === 1 ? 'exact' : 'split') : kind;
    return [l.id, choice ? ids(choice) : '', mode, l.cents, choice ? sum(choice) : '',
      choice ? l.cents - sum(choice) : '', options.length].join(',');
  });
  for (const r of expected.free) wanted.push(['', r.id, 'free', '', r.cents, '', ''].join(','));
  assert.deepEqual([...rows].sort(), wanted.sort(), '导出的行、金额、匹配方式和组数应与独立计算吻合');
  assert.ok(rows.slice(0, state.left.length).every(row => row.startsWith('L')), '账簿行应先于未占用入账');
  const fields = rows.map(row => row.split(','));
  assert.deepEqual(fields.flatMap(f => f[1] ? f[1].split('+') : []).sort(),
    Array.from(state.right, x => x.id).sort(), '每条入账只能出现一次');
  assert.equal(fields.reduce((a, f) => a + Number(f[3]), 0), sum(state.left));
  assert.equal(fields.reduce((a, f) => a + Number(f[4]), 0), sum(state.right));
  return rows;
}

function compare(state) {
  const expected = oracle(state);
  const actual = M.calculate(state);
  assert.deepEqual({ ...actual.counts }, expected.counts);
  assert.equal(actual.all.length, expected.lines.length);
  assert.deepEqual(Array.from(actual.free, r => r.id).sort(), expected.free.map(r => r.id).sort());
  const byId = new Map(Array.from(actual.all, r => [r.l.id, r]));
  for (const { l, options, kind, choice } of expected.lines) {
    const line = byId.get(l.id);
    assert.ok(line, '缺少账簿 ' + l.id);
    assert.equal(line.kind, kind, l.id + ' 状态');
    assert.deepEqual(Array.from(line.options, ids).sort(), options.map(ids).sort(), l.id + ' 全部候选');
    assert.equal(line.chosen ? ids(line.chosen) : null, choice ? ids(choice) : null);
    assert.equal(line.diff, choice ? 0 : null, l.id + ' 已核差额');
  }
  return { actual, rows: checkCsv(actual, expected, state) };
}

function scene(label, state, expected) {
  const { actual, rows } = compare(state);
  const { auto, fixed, later, open } = actual.counts;
  assert.deepEqual([auto, fixed, later, open, actual.free.length], expected, label);
  report.scenes.push({
    label, days: state.days, counts: { auto, fixed, later, open, free: actual.free.length },
    ledger: Array.from(actual.all, r => ({
      id: r.l.id, cents: r.l.cents, kind: r.kind, options: Array.from(r.options, ids).sort(),
      chosen: r.chosen ? ids(r.chosen) : null, difference: r.diff
    })),
    freeIds: Array.from(actual.free, r => r.id), exportRows: rows.length,
    ledgerCents: sum(state.left), bankCents: sum(state.right), freeCents: sum(actual.free)
  });
  return rows;
}

function rejected(name, action, original) {
  const before = JSON.stringify(original);
  assert.throws(action, err => err && err.name === 'Error' && !!err.message, name);
  assert.equal(JSON.stringify(original), before, name + ' 后应保持原状');
  report.rejected.push(name);
}

function testPresets() {
  // 五个计数依次为自动、锁定、待确认、待查、未占用。
  const one = preset(0), two = preset(1), shared = preset(2), full = preset(3);
  for (const state of [one, two, shared, full]) assert.equal(state.days, 1);
  assert.ok(scene('唯一拆分', one, [1, 0, 0, 0, 0]).includes('L001,R001+R002,split,10000,10000,0,1'));
  scene('唯一拆分仅同日', { ...one, days: 0 }, [0, 0, 0, 1, 2]);
  const original = scene('两组同额', two, [0, 0, 1, 0, 4]);
  const locked = M.lock(two, 'L001', 'R003+R004');
  const lines = scene('锁定 30 元与 70 元', locked, [0, 1, 0, 0, 2]);
  assert.deepEqual(lines.sort(), [',R001,free,,4000,,', ',R002,free,,6000,,', 'L001,R003+R004,fixed,10000,10000,0,1']);
  assert.deepEqual(scene('解除锁定', M.unlock(locked, 'L001'), [0, 0, 1, 0, 4]), original);
  rejected('拒绝无效组合', () => M.lock(two, 'L001', 'R001+R004'), two);
  rejected('已锁定时拒绝直接换组', () => M.lock(locked, 'L001', 'R001+R002'), locked);
  const before = scene('争用同一笔', shared, [0, 0, 2, 0, 2]);
  const assigned = M.lock(shared, 'L011', 'R001+R002');
  scene('把跨日组合锁给 L011', assigned, [0, 1, 0, 1, 0]);
  rejected('拒绝重复占用', () => M.lock(assigned, 'L001', 'R001+R002'), assigned);
  rejected('拒绝缩小日期窗口造成的冲突', () => M.calculate({ ...assigned, days: 0 }), assigned);
  rejected('拒绝冲突的锁定集合', () => M.calculate({ ...assigned, locks: {
    L001: 'R001+R002', L011: 'R001+R002'
  } }), assigned);
  assert.deepEqual(scene('解除 L011 后恢复两条候选', M.unlock(assigned, 'L011'), [0, 0, 2, 0, 2]), before);
  assert.deepEqual(compare(shared).rows, before, '锁定前的输入仍可用于撤销');
  const complete = scene('完整样本', full, [2, 0, 3, 0, 13]);
  assert.ok(complete.includes('L004,R013,exact,8520,8520,0,1'));
  assert.ok(complete.includes('L005,R014,exact,-900,-900,0,1'));
  const result = scene('完整样本锁定 40 元与 60 元', M.lock(full, 'L001', 'R001+R002'), [2, 1, 2, 0, 11]);
  assert.equal(result.length, 16);
  report.fullSampleAfterLock = [outputHeader, ...result];
}

function testMerge() {
  const s = preset(3);
  for (const [side, list, text] of [['L', s.left, leftCsv], ['R', s.right, rightCsv]]) {
    const r = M.merge(list, '\ufeff' + text.replace(/\n/g, '\r\n') + '\r\n', side);
    assert.equal(r.added, 0);
    assert.equal(r.duplicate, list.length);
    assert.deepEqual(r.rows, list);
  }
  const duplicate = 'R099,,2026-11-02,1,sale';
  const imported = M.merge(s.right, csv([duplicate, duplicate]), 'R');
  assert.deepEqual([imported.added, imported.duplicate, imported.rows.length], [1, 1, 16]);
  assert.equal(s.right.length, 15);
  report.imports = { skippedLedger: 5, skippedBank: 15, addedWithinBatch: imported.added,
    skippedWithinBatch: imported.duplicate };
  const invalid = {
    '公历年超出下限': 'R021,,0000-01-01,1000,sale',
    '不合法的公历日': 'R021,,2026-02-29,1000,sale',
    '无效月份': 'R021,,2026-13-02,1,sale',
    '已有编号冲突': 'R002,,2026-11-03,1199,sale',
    '本批内同号冲突': 'R099,,2026-11-02,2,sale',
    '负数普通入账': 'R021,T223,2026-11-21,-1,sale',
    '正数冲正': 'R021,T223,2026-11-21,1,reversal',
    '无号冲正': 'R021,,2026-11-03,-71,reversal',
    '零分': 'R021,,2026-11-02,0,sale',
    '超八位整数': 'R021,,2026-11-02,100000000,sale',
    '小数分': 'R021,,2026-11-04,12.50,sale',
    '金额前导零': 'R021,,2026-11-04,01,sale',
    '金额显式加号': 'R021,,2026-11-04,+1,sale',
    '类型尾随空格': 'R021,,2026-11-04,1,sale ',
    '字段含引号': 'R021,,2026-11-04,"1",sale',
    '文件中间空行': '\nR021,,2026-11-04,1,sale',
    '科学记数法': 'R021,,2026-11-04,1e2,sale',
    '账簿侧编号混入': 'L007,,2026-11-02,90,sale',
    '模拟编号格式错误': 'R1,,2026-11-02,90,sale',
    '交易号含公式': 'R021,=12,2026-11-09,8,sale',
    '多余列': 'R021,,2026-11-04,1,sale,other',
    '未知类型': 'R021,,2026-11-04,1,void'
  };
  for (const [name, row] of Object.entries(invalid)) {
    rejected(name, () => M.merge(s.right, csv([duplicate, row]), 'R'), s);
  }
  rejected('列名错误', () => M.merge(s.left, leftCsv.replace('id,', 'ref,'), 'L'), s);
  rejected('缺少数据行', () => M.merge(s.left, inputHeader, 'L'), s);
  rejected('文件超过 40000 字节', () => M.merge(s.right, csv(Array(1800).fill(duplicate)), 'R'), s);
  const make64 = side => Array.from({ length: 64 }, (_, i) => {
    const id = String(i + 1).padStart(3, '0');
    return side + id + ',T' + id + ',2026-12-31,99999999,sale';
  });
  const max = make(make64('L'), make64('R'));
  const { actual } = compare(max);
  assert.equal(actual.counts.auto, 64);
  assert.equal(sum(max.left), 6399999936);
  for (const side of ['L', 'R']) {
    const rows = side === 'L' ? max.left : max.right;
    assert.equal(M.merge(rows, csv(make64(side)), side).duplicate, 64);
    rejected(side + ' 侧第 65 条', () => M.merge(rows, csv([side + '065,,2026-11-04,1,sale']), side), max);
  }
  report.boundary.large = { auto: actual.counts.auto, totalCents: sum(max.left) };
}

function testBoundaries() {
  const empty = { left: [], right: [], days: 1, locks: {} };
  assert.equal(compare(empty).rows.length, 0);
  assert.equal(compare({ ...empty, left: preset(3).left }).actual.counts.open, 5);
  assert.equal(compare({ ...empty, right: preset(3).right }).actual.free.length, 15);
  report.boundary.empty = { clearedRows: 0, onlyLeftOpen: 5, onlyRightFree: 15 };

  const exact = make(['L001,T101,2024-03-01,30,sale', 'L002,,2024-03-01,30,sale'], [
    'R001,T101,2024-02-29,30,sale', 'R002,T102,2024-03-01,30,sale', 'R003,,2024-02-29,10,sale',
    'R004,,2024-03-01,20,sale', 'R005,,2024-03-01,30,sale', 'R006,T101,2024-03-01,31,sale'
  ]);
  scene('同号优先与整数分 10 + 20', exact, [2, 0, 0, 0, 3]);
  // 两张凭证只争用其中一笔。先锁定一张，另一张从两个候选收窄为唯一解。
  const overlap = make(['L001,,2026-01-01,100,sale', 'L002,,2026-01-01,130,sale'], [
    'R001,,2026-01-01,30,sale', 'R002,,2026-01-01,70,sale', 'R003,,2026-01-01,100,sale',
    'R004,,2026-01-01,20,sale', 'R005,,2026-01-01,110,sale'
  ]);
  scene('局部争用也要待确认', overlap, [0, 0, 2, 0, 5]);
  const resolved = M.lock(overlap, 'L001', 'R001+R002');
  scene('锁定后剩余整组自动匹配', resolved, [1, 1, 0, 0, 1]);
  assert.deepEqual(compare(M.unlock(resolved, 'L001')).rows, compare(overlap).rows);
  const reversals = make(['L001,T001,0001-01-01,-9,reversal', 'L002,T002,9999-12-31,9,sale'],
    ['R001,T001,0001-01-01,-9,reversal', 'R002,T001,0001-01-02,-9,reversal',
      'R003,,9999-12-31,4,sale', 'R004,,9999-12-31,5,sale']);
  scene('同号冲正有多解，有号账簿拒绝无号拆分', reversals, [0, 0, 1, 1, 4]);
  const signed = scene('单笔负数锁定', M.lock(reversals, 'L001', 'R002'), [0, 1, 0, 1, 3]);
  assert.ok(signed.includes('L001,R002,fixed,-9,-9,0,1'));
  const year = make(['L001,T010,2027-01-01,-1,reversal'],
    ['R001,T010,2026-12-30,-1,reversal', 'R002,T010,2027-01-01,1,sale']);
  scene('跨年相差两天，默认排除', year, [0, 0, 0, 1, 2]);
  scene('跨年相差两天，扩大窗口后匹配', { ...year, days: 2 }, [1, 0, 0, 0, 1]);
  const many = make(['L001,,2026-11-01,2,sale'], Array.from({ length: 64 }, (_, i) =>
    'R' + String(i + 1).padStart(3, '0') + ',,2026-11-01,1,sale'));
  const options = compare(many).actual.all[0].options;
  assert.equal(options.length, 2016);
  const last = M.lock(many, 'L001', 'R063+R064');
  assert.equal(compare(last).actual.free.length, 62);
  report.boundary.dense = { candidates: options.length, locked: 'R063+R064', free: 62 };
}

function testFixtures() {
  const get = name => read('fixtures/' + name + '.csv');
  const base = preset(0);
  const append = (state, file, side) => {
    const key = side === 'L' ? 'left' : 'right';
    return { ...state, [key]: M.merge(state[key], get(file), side).rows };
  };
  const extra = append(base, 'extra-right', 'R');
  assert.deepEqual(compare(extra).rows, compare(preset(1)).rows);
  assert.deepEqual(compare(append(base, 'claim-left', 'L')).rows, compare(preset(2)).rows);
  const repeated = M.merge(base.right, get('repeat-right'), 'R');
  assert.deepEqual([repeated.added, repeated.duplicate, repeated.rows.length], [1, 1, 3]);
  for (const name of ['conflict-right', 'bad-header-right', 'bad-amount-right']) {
    rejected(name + '.csv 整批拒绝', () => append(base, name, 'R'), base);
  }
  assert.deepEqual(compare(base).rows, compare(preset(0)).rows);
  report.fixtures = {
    'extra-right.csv': '等同两组同额', 'claim-left.csv': '等同争用同一笔',
    'repeat-right.csv': '新增 1 行并跳过 1 行',
    'conflict-right.csv': '回滚', 'bad-amount-right.csv': '回滚', 'bad-header-right.csv': '回滚'
  };
}

const initialSeed = 930325;
let seed = initialSeed;
function random(n) {
  // 固定种子的 xorshift32 仅用于可复现的合成样本。
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) % n;
}
function runGenerated(count, mixed) {
  const stats = { trials: count, dateWindows: [0, 0, 0], ledgerRows: 0, bankRows: 0,
    auto: 0, later: 0, open: 0, manuallyLocked: 0, restored: 0, reordered: 0 };
  const dates = ['2024-02-27', '2024-02-28', '2024-02-29', '2024-03-01', '2024-03-02'];
  function table(side, length) {
    return Array.from({ length }, (_, i) => {
      const id = side + String(i + 1).padStart(3, '0');
      const ref = mixed && random(5) < 3 ? 'T00' + (random(3) + 1) : '';
      const minus = ref && random(3) === 0;
      const amount = (minus ? -1 : 1) * (1 + random(ref ? 3 : side === 'L' ? 18 : 10));
      return [id, ref, dates[random(dates.length)], amount, minus ? 'reversal' : 'sale'].join(',');
    });
  }
  for (let i = 0; i < count; i++) {
    try {
      const s = make(table('L', random(7) + 1), table('R', random(10) + 2), random(3));
      const { actual, rows } = compare(s);
      stats.dateWindows[s.days]++;
      stats.ledgerRows += s.left.length;
      stats.bankRows += s.right.length;
      for (const k of ['auto', 'later', 'open']) stats[k] += actual.counts[k];
      // 逆序导入只改变展示顺序，配对结果、占用和金额应保持不变。
      if (i % 8 === 0) {
        const reversed = { ...s, left: [...s.left].reverse(), right: [...s.right].reverse() };
        assert.deepEqual(compare(reversed).rows.sort(), [...rows].sort());
        stats.reordered++;
      }
      const pending = actual.all.filter(row => row.kind === 'later');
      if (!pending.length) continue;
      const line = pending[random(pending.length)];
      const pick = ids(line.options[random(line.options.length)]);
      const locked = M.lock(s, line.l.id, pick);
      const after = compare(locked).actual;
      assert.equal(after.counts.fixed, 1);
      assert.equal(ids(after.all.find(row => row.l.id === line.l.id).chosen), pick);
      stats.manuallyLocked++;
      assert.deepEqual(compare(M.unlock(locked, line.l.id)).rows, rows);
      stats.restored++;
    } catch (err) {
      err.message = (mixed ? '混合样本' : '无号样本') + '第 ' + (i + 1) + ' 组　' + err.message;
      throw err;
    }
  }
  assert.ok(stats.manuallyLocked > 0 && stats.auto > 0 && stats.open > 0 && stats.later > 0);
  return stats;
}

testPresets();
testMerge();
testBoundaries();
testFixtures();
report.generated = {
  seed: initialSeed, algorithm: 'xorshift32',
  unreferenced: runGenerated(2400, false),
  mixed: runGenerated(1200, true)
};
const { unreferenced, mixed } = report.generated;
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log('PASS 4 个预置场景，' + report.scenes.length + ' 个指定状态，6 份补充输入，'
    + report.rejected.length + ' 项拒绝与回滚。');
  console.log('PASS ' + unreferenced.trials + ' 组无号拆分与 ' + mixed.trials + ' 组混合流水独立复算，'
    + (unreferenced.restored + mixed.restored) + ' 次人工锁定并解除，'
    + (unreferenced.reordered + mixed.reordered) + ' 次逆序核对。');
  console.log('PASS 整数分、负数冲正、跨日冲突、64 行边界、2016 组候选、七列导出与双侧金额守恒。');
}
