import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { test } from 'node:test';

const source = await readFile(new URL('./insights.html', import.meta.url), 'utf8');
const context = vm.createContext({ window: {} });
vm.runInContext(source.match(/<script>([\s\S]*?)<\/script>/)[1], context);
const math = context.window.sjInsightMath;
const json = v => JSON.parse(JSON.stringify(v));

test('report periods cross month and leap-year boundaries with equal comparison duration', () => {
  assert.deepEqual(json(math.span('2026-01-03', 'week')), {start:'2025-12-28',end:'2026-01-03',days:7,prevStart:'2025-12-21',prevEnd:'2025-12-27'});
  assert.deepEqual(json(math.span('2024-02-29','month')), {start:'2024-02-01',end:'2024-02-29',days:29,prevStart:'2024-01-03',prevEnd:'2024-01-31'});
});
test('raw blood glucose aggregation weights samples, retains low readings and leaves absence unknown', () => {
  const s = math.stats([{pts:[[0,3],[3,7],[6,11]]},{pts:[[1440,7],[1443,null]]}]);
  assert.equal(s.count,4);
  assert.equal(s.mg,7);
  assert.equal(s.tir,50);
  assert.equal(s.below,1);
  assert.equal(s.below3,0);
  assert.equal(math.stats([]).mg,null);
  assert.equal(math.stats([]).tir,null);
});
test('correlation rejects insufficient or constant inputs and preserves opposing trends', () => {
  assert.equal(math.correlation([[1,2]]),null);
  assert.equal(math.correlation(Array.from({length:6},(_,i)=>[1,i])),null);
  assert.equal(math.correlation(Array.from({length:6},(_,i)=>[i,6-i])),-1);
});
test('sleep pairs link each sleep day to next-day mean glucose and skip missing neighbors', () => {
  const D={days:[{d:'2025-05-15',mg:6},{d:'2025-05-16',mg:7},{d:'2025-05-18',mg:8}]};
  const SJ={daily:[{d:'2025-05-15',sleep:420},{d:'2025-05-16',sleep:400},{d:'2025-05-17',sleep:450},{d:'2025-05-18',sleep:430}]};
  assert.deepEqual(json(math.sleepPairs(D,SJ,math.span('2025-05-18','week'))),[{d:'2025-05-15',next:'2025-05-16',sleep:420,mg:7}]);
});
test('analysis excludes incomplete carbohydrate records and exercise after the next meal', () => {
  const D={days:[{d:'2025-05-15',pts:[[20*60,8],[21*60,7]],mealSlots:[{time:'12:00',carb:40,partial:{carb:true}},{time:'13:00',carb:0}]}],
    meals:[{d:'2025-05-15',t:'12:00',amp:2},{d:'2025-05-15',t:'13:00',amp:1}],ex:[{d:'2025-05-15',t0:'13:30',t1:'14:00'}]};
  const a=math.analyze(D,math.span('2025-05-15','week'));
  assert.deepEqual(json(a.pairs),[[0,1]]);
  assert.deepEqual(json(a.withWalk),[1]);
  assert.deepEqual(json(a.withoutWalk),[2]);
  assert.equal(a.evening.now,50);
  assert.equal(a.evening.previous,null);
  assert.equal(a.hours[20].n,1);
  assert.equal(a.hours[20].mean,8);
});
test('export preserves incomplete-day exclusions and records observed sleep and weight only', () => {
  const days=[{d:'2025-05-15',pts:[[0,6]],complete:false,intake:100,weight:99},
    {d:'2025-05-14',pts:[[1440,6]],complete:true,intake:1800,partial:{intake:false}}];
  const r=math.span('2025-05-15','week'),a=math.analyze({days,meals:[],ex:[]},r);
  const text=math.reportText(a,r,{daily:[{d:'2025-05-14',sleep:420}]});
  assert.match(text,/完整日摄入均值 1800 kcal，样本 1 天/);
  assert.match(text,/平均 420.0 分钟/);
  assert.match(text,/称重 1 次，最新 99.0 kg/);
});

test('journal view keeps controls, data sections and escaped archive slots without a second page heading', () => {
  context.window.__D={days:[{d:'2025-05-15',cover:100,pts:[[0,6],[1200,8]],mealSlots:[],complete:false}],meals:[],ex:[]};
  context.window.SJ={reports:[{start:'2025-05-15',end:'2025-05-15',tir:100,gmi:6,count:2,slots:[{name:'<img src=x>',normal:100,high:0,low:0}]}]};
  const controls=new Map();
  const container={innerHTML:'',querySelector(id){if(!controls.has(id))controls.set(id,{});return controls.get(id);}};
  context.window.sjInsights(container);
  assert.doesNotMatch(container.innerHTML,/<h1>|PATTERNS & PROGRESS/);
  assert.match(container.innerHTML,/id="si-period"/);
  assert.match(container.innerHTML,/id="si-end"/);
  assert.match(container.innerHTML,/id="si-download"/);
  assert.match(container.innerHTML,/si-chart-wide/);
  assert.match(container.innerHTML,/si-chart-compact/);
  assert.equal((container.innerHTML.match(/style="--heat:/g)||[]).length,24);
  assert.match(container.innerHTML,/数据质量与可追溯性/);
  assert.match(container.innerHTML,/&lt;img src=x&gt;/);
  assert.doesNotMatch(container.innerHTML,/<img src=x>/);
  assert.equal(typeof controls.get('#si-download').onclick,'function');
});

test('handles days without glucose samples and empty datasets without throwing', () => {
  context.window.__D={
    days:[
      {d:'2025-05-14',cover:0,pts:[],mg:null,tir:null,cv:null,mealSlots:[],complete:true,intake:1600,weight:72},
      {d:'2025-05-15',cover:0,pts:[],mg:null,tir:null,cv:null,mealSlots:[],complete:false,intake:null,weight:null},
    ],
    meals:[],
    ex:[],
  };
  context.window.SJ={daily:[{d:'2025-05-14',sleep:420}],reports:[]};
  const controls=new Map();
  const container={innerHTML:'',querySelector(id){if(!controls.has(id))controls.set(id,{});return controls.get(id);}};
  const cleanup=context.window.sjInsights(container);
  assert.equal(typeof cleanup,'function');
  assert.match(container.innerHTML,/<td>有血糖采样天数<\/td><td>0\/14<\/td>/);
  const text=math.reportText(math.analyze(context.window.__D,math.span('2025-05-15','week')),math.span('2025-05-15','week'),context.window.SJ);
  assert.match(text,/原始采样 0 点/);
  assert.match(text,/完整日摄入均值 1600 kcal，样本 1 天/);

  context.window.__D={days:[],meals:[],ex:[]};
  const emptyContainer={innerHTML:'',querySelector(){return null;}};
  const emptyCleanup=context.window.sjInsights(emptyContainer);
  assert.equal(typeof emptyCleanup,'function');
  assert.match(emptyContainer.innerHTML,/暂无健康数据/);
});
