// 只发布展示字段。原始备注、关联编号和附件不进入页面。
const num = v => (typeof v === 'number' || (typeof v === 'string' && v.trim())) && Number.isFinite(Number(v)) ? Number(v) : null;
const date = v => String(v ?? '').match(/^\d{4}-\d\d-\d\d/)?.[0] ?? null;
const sorted = (rows, key = 'd') => rows.filter(r => r[key]).sort((a,b) => a[key].localeCompare(b[key]));
const label = v => String((Array.isArray(v) ? v[0] : v) ?? '').trim();
function nutritionSource(v) {
  const text = label(v);
  if (/包装|营养标签/.test(text)) return '包装资料';
  if (/成分表|USDA|数据库/.test(text)) return '成分资料';
  if (/估算|推算|豆包/.test(text)) return '估算';
  return text ? '食物库资料' : '来源待补';
}
export function summary({profileRows=[],dayRows=[],weekRows=[],catalogRows=[],priceRows=[],reportRows=[],slotRows=[],curveRows=[],purchaseRows=[]}) {
  if (profileRows.length > 1) throw new Error('飞书个人档案多于一条，请核对当前档案，避免混用个人目标。');
  const p = profileRows[0] ?? {};
  return {
    archive: { purchases:purchaseRows.length, curves:curveRows.length,
      crossMeal:curveRows.filter(r => num(r['跨餐采样（mmol/L）']) !== null).length },
    profile: { height:num(p['身高（cm）']), goal:num(p['目标体重（kg）']), start:num(p['起始体重（kg）']) },
    daily: sorted(dayRows.map(r => ({
      d:date(r.日期 ?? r.日记), steps:num(r.步数), sleep:num(r['睡眠时长（分钟）']), minutes:num(r['活动时长（分钟）']),
      active:num(r['活动热量（kcal）']), waist:num(r['腰围（cm）']), bodyFat:num(r['体脂率（%）']), heart:num(r['心率（次/分钟）']),
    }))),
    weekly: sorted(weekRows.map(r => ({
      start:date(r.周起始日), end:date(r.周结束日), sleep:num(r['周均睡眠（分钟）']), steps:num(r.日均步数),
      minutes:num(r['日均活动时长（分钟）']), active:num(r['日均活动热量（kcal）']), days:num(r.运动天数),
    })), 'end'),
    catalog: catalogRows.map(r => ({
      name:label(r.食物名称), unit:label(r.每份单位), grams:num(r['每份重量（g）']), cost:num(r['每份成本（元）']),
      kcal:num(r['每100g能量（kcal）']), carb:num(r['每100g碳水（g）']), prot:num(r['每100g蛋白质（g）']),
      fat:num(r['每100g脂肪（g）']), fiber:num(r['每100g膳食纤维（g）']), sodium:num(r['每100g钠（mg）']),
      source:nutritionSource(r.营养资料来源),
    })).filter(r => r.name),
    prices: sorted(priceRows.map(r => ({name:label(r.食物名称), d:date(r.记录日期), price:num(r['单价（元/500g）'])}))),
    reports: sorted(reportRows.map(r => ({
      start:date(r.周期起), end:date(r.周期止), tir:num(r.TIR), gmi:num(r.GMI), count:num(r.有效测量),
      slots:slotRows.filter(s => r.报告名称 && s.报告名称 === r.报告名称).map(s => ({
        name:label(s.时段),normal:num(s['正常%']),high:num(s['高血糖%']),low:num(s['低血糖%']),
      })),
    })), 'end'),
  };
}
