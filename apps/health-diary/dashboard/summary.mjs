// 只发布展示字段。原始备注、关联编号和附件不进入页面。
const num = v => (typeof v === 'number' || (typeof v === 'string' && v.trim())) && Number.isFinite(Number(v)) ? Number(v) : null;
const date = v => String(v ?? '').match(/^\d{4}-\d\d-\d\d/)?.[0] ?? null;
const sorted = (rows, key = 'd') => rows.filter(r => r[key]).sort((a,b) => a[key].localeCompare(b[key]));
const label = v => {
  const item = Array.isArray(v) ? v[0] : v;
  return String((item && typeof item === 'object' ? item.text : item) ?? '').trim();
};
function nutritionSource(v) {
  const text = label(v);
  if (/包装|营养标签/.test(text)) return '包装资料';
  if (/成分表|USDA|数据库/.test(text)) return '成分资料';
  if (/估算|推算|豆包/.test(text)) return '估算';
  return text ? '食物库资料' : '来源待补';
}
// 人体成分分析报告没有结构化字段，每日总览备注里按固定标签记录数值；只提取白名单数值/分类，不发布原文。
function bodySegments(text, name) {
  const match = new RegExp(`${name}\\s*([^；;。\\n]+)`).exec(text);
  if (!match) return null;
  const parts = {};
  for (const [, part, value] of match[1].matchAll(/(左上肢|右上肢|躯干|左下肢|右下肢)\s*(\d+(?:\.\d+)?)/g)) parts[part] = Number(value);
  const balance = /[（(]([\p{Script=Han}A-Za-z0-9-]{1,12})[）)]\s*$/u.exec(match[1])?.[1] ?? null;
  return Object.keys(parts).length ? { parts, balance } : null;
}
function bodyComposition(note) {
  const text = String(note ?? '');
  if (!/人体成分/.test(text)) return null;
  const read = re => { const m = re.exec(text); return m ? Number(m[1]) : null; };
  const comp = {
    source: /人体成分[：:]\s*([^\s，,；;。\n]{1,30})[，,。]/.exec(text)?.[1]?.replace(/截图$/, '') ?? null,
    score: read(/身体指标评分\s*(\d+(?:\.\d+)?)\s*分/),
    bodyFat: read(/体脂率\s*(\d+(?:\.\d+)?)\s*%/),
    water: read(/体水分量\s*(\d+(?:\.\d+)?)\s*kg/i),
    protein: read(/蛋白质质量\s*(\d+(?:\.\d+)?)\s*kg/i),
    fat: read(/脂肪量\s*(\d+(?:\.\d+)?)\s*kg/i),
    bone: read(/骨盐量\s*(\d+(?:\.\d+)?)\s*kg/i),
    muscle: read(/肌肉量\s*(\d+(?:\.\d+)?)\s*kg/i),
    visceral: read(/内脏脂肪等级\s*(\d+(?:\.\d+)?)/),
    bmr: read(/基础代谢率\s*(\d+(?:\.\d+)?)\s*kcal/i),
    whr: read(/腰臀比\s*(\d+(?:\.\d+)?)/),
    bodyAge: read(/身体年龄\s*(\d+(?:\.\d+)?)/),
    smi: read(/骨骼肌指数\s*(\d+(?:\.\d+)?)/),
    intake: read(/建议热量摄入\s*(\d+(?:\.\d+)?)\s*kcal/i),
    shape: /身体形态\s*([\p{Script=Han}A-Za-z0-9-]{1,12})(?=[\s，,；;。]|$)/u.exec(text)?.[1] ?? null,
    bodyType: /体型评估\s*([\p{Script=Han}A-Za-z0-9-]{1,12})(?=[\s，,；;。]|$)/u.exec(text)?.[1] ?? null,
    segmentFat: bodySegments(text, '节段脂肪'),
    segmentMuscle: bodySegments(text, '节段肌肉'),
  };
  const hasNumber = ['score', 'bodyFat', 'water', 'protein', 'fat', 'bone', 'muscle', 'visceral', 'bmr', 'whr', 'bodyAge', 'smi', 'intake'].some(key => comp[key] !== null);
  return hasNumber ? comp : null;
}
export function summary({profileRows=[],dayRows=[],weekRows=[],catalogRows=[],priceRows=[],reportRows=[],slotRows=[],curveRows=[],purchaseRows=[]}) {
  if (profileRows.length > 1) throw new Error('飞书个人档案多于一条，请核对当前档案，避免混用个人目标。');
  const p = profileRows[0] ?? {};
  return {
    archive: { purchases:purchaseRows.length, curves:curveRows.length,
      crossMeal:curveRows.filter(r => num(r['跨餐采样（mmol/L）']) !== null).length },
    profile: { height:num(p['身高（cm）']), goal:num(p['目标体重（kg）']), start:num(p['起始体重（kg）']),
      sex:label(p['性别']) || null, birthYear:num(p['出生年份']), bmr:num(p['基础代谢（kcal）']),
      activityFactor:num(p['活动系数']), weight:num(p['当前体重（kg）']) },
    daily: sorted(dayRows.map(r => {
      const comp = bodyComposition(r['数据来源和备注']);
      return {
        d:date(r.日期 ?? r.日记), steps:num(r.步数), sleep:num(r['睡眠时长（分钟）']), minutes:num(r['活动时长（分钟）']),
        active:num(r['活动热量（kcal）']), waist:num(r['腰围（cm）']), bodyFat:num(r['体脂率（%）']) ?? comp?.bodyFat ?? null,
        heart:num(r['心率（次/分钟）']), systolic:num(r['收缩压（mmHg）']), diastolic:num(r['舒张压（mmHg）']),
        spo2:num(r['血氧（%）']), stress:num(r.压力评分), listen:num(r['听音时长（分钟）']), bodyComp:comp,
      };
    })),
    weekly: sorted(weekRows.map(r => ({
      start:date(r.周起始日), end:date(r.周结束日), sleep:num(r['周均睡眠（分钟）']), awake:num(r['周均清醒（分钟）']),
      steps:num(r.日均步数), stepsTotal:num(r.步数合计), minutes:num(r['日均活动时长（分钟）']),
      active:num(r['日均活动热量（kcal）']), totalActive:num(r['周总消耗（kcal）']), stand:num(r['日均站立次数']),
      days:num(r.运动天数), metDays:num(r.达标天数), exCount:num(r['运动次数']),
      exMinutes:num(r['运动总时长（分钟）']), exKcal:num(r['运动消耗（kcal）']),
    })), 'end'),
    shopping: sorted(purchaseRows.map(r => ({
      item:label(r.物品), d:date(r.日期), category:label(r.分类), qty:label(r.数量), amount:num(r['金额（元）']),
    })).filter(r => r.item), 'd'),
    catalog: catalogRows.map(r => ({
      name:label(r.食物名称), unit:label(r.每份单位), grams:num(r['每份重量（g）']), cost:num(r['每份成本（元）']),
      kcal:num(r['每100g能量（kcal）']), carb:num(r['每100g碳水（g）']), prot:num(r['每100g蛋白质（g）']),
      fat:num(r['每100g脂肪（g）']), fiber:num(r['每100g膳食纤维（g）']), sodium:num(r['每100g钠（mg）']),
      source:nutritionSource(r.营养资料来源),
    })).filter(r => r.name),
    prices: sorted(priceRows.map(r => ({name:label(r.食物名称), d:date(r.记录日期), price:num(r['单价（元/500g）'])}))),
    reports: sorted(reportRows.map(r => ({
      start:date(r.周期起), end:date(r.周期止), tir:num(r.TIR), gmi:num(r.GMI), count:num(r.有效测量), total:num(r['总测量']),
      mean:num(r['平均值MG']), sd:num(r['标准差SD']), cv:num(r['变异系数CV']), min:num(r['最低值']), max:num(r['最高值']),
      lage:num(r['最大波动LAGE']), tar:num(r.TAR), tbr:num(r.TBR), normal:num(r['正常%']), high:num(r['偏高%']),
      low:num(r['偏低%']), veryHigh:num(r['非常高%']), veryLow:num(r['非常低%']),
      pre1h:num(r['餐前1h平均']), post1h:num(r['餐后1h平均']), post2h:num(r['餐后2h平均']), post3h:num(r['餐后3h平均']),
      breakfastPre1h:num(r['早餐前1h平均']),
      slots:slotRows.filter(s => r.报告名称 && s.报告名称 === r.报告名称).map(s => ({
        name:label(s.时段),normal:num(s['正常%']),high:num(s['高血糖%']),low:num(s['低血糖%']),
      })),
    })), 'end'),
  };
}
