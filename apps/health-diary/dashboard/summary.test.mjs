import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { Script, runInNewContext } from 'node:vm';
import { summary } from './summary.mjs';
import { buildPage, extractData } from './build.mjs';

test('展示字段只含必要数据，空白与零分开，报告按名称配对', () => {
  const data = summary({
    profileRows:[{ '身高（cm）':165, 病情说明:'private' }],
    dayRows:[{ 日记:'2025-05-15', 步数:'0', '睡眠时长（分钟）':'', record_id:'private' }],
    reportRows:[{ 报告名称:'A', 周期止:'2025-05-16' }],
    slotRows:[{ 报告名称:'B', 时段:['午餐'] },{ 报告名称:'A', 时段:['早餐'], '低血糖%':0 }],
    curveRows:[{ '跨餐采样（mmol/L）':5 },{}],
  });
  assert.equal(data.profile.height,165);
  assert.equal(data.daily[0].steps,0);
  assert.equal(data.daily[0].sleep,null);
  assert.equal(data.archive.crossMeal,1);
  assert.deepEqual(data.reports[0].slots,[{name:'早餐',normal:null,high:null,low:0}]);
  assert.ok(!JSON.stringify(data).includes('private'));
  assert.throws(() => summary({profileRows:[{},{}]}),/档案/);
});

test('内联页面模块可解析，字符串不能提前结束数据脚本', async () => {
  const template = await readFile(new URL('./template.html',import.meta.url),'utf8');
  const name = '</script><b>test</b>';
  const html = await buildPage(template,{days:[],name},{catalog:[{name}]});
  assert.equal(JSON.parse(extractData(html)).name,name);
  assert.ok(!html.includes(name));
  for (const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(match[1]);
  for (const route of ['sjInsights','sjFood','sjBody','sjOverview']) {
    const start = html.indexOf('window.'+route);
    assert.ok(start > 0 && start < html.indexOf('id="sj-app"'), route+' 必须在导航初始化前载入');
  }
  assert.ok(html.includes('window.sjNavigate'));
  assert.equal(html.match(/id="sj-app"/g).length,1);
  assert.ok(html.indexOf('shanjian.theme') < html.indexOf('</head>'));
});

test('主题只恢复已知偏好，无法访问本地存储时仍可加载浅色页面', async () => {
  const theme = await readFile(new URL('./theme.html',import.meta.url),'utf8');
  const script = theme.match(/<script>([\s\S]*?)<\/script>/)[1];
  for (const [saved,expected] of [['dark','dark'],['light','light'],['other','light'],[null,'light'],[undefined,'light']]) {
    const document = {documentElement:{dataset:{}}};
    const localStorage = { getItem(key) {
      if (saved === undefined) throw new Error('禁用存储');
      return key === 'shanjian.theme' ? saved : null;
    }};
    runInNewContext(script,{document,localStorage});
    assert.equal(document.documentElement.dataset.mode,expected);
  }
});
