export const dailyLimit = 50;

const positive = (value) => Number.isFinite(value) && value > 0;
const money = (value) => Number.isFinite(value) && value >= 0;
const cents = (value) => Math.round((value + Number.EPSILON * Math.max(1, value)) * 100);

export function servingCost(food) {
  if (!money(food.price)) return null;
  if (positive(food.packageCount)) return food.price / food.packageCount;
  if (positive(food.packageWeight) && positive(food.servingWeight)) {
    return food.price * food.servingWeight / food.packageWeight;
  }
  return null;
}

function usedWeight(food) {
  if (money(food.weight)) return food.weight;
  if (['g', '克'].includes(food.unit?.toLowerCase()) && money(food.portion)) return food.portion;
  return null;
}

export function servingsUsed(entry, food) {
  const weight = usedWeight(food);
  if (weight != null && positive(entry.servingWeight)) return weight / entry.servingWeight;
  if (money(food.portion) && ['份', entry.unit || '份'].includes(food.unit)) return food.portion;
  return null;
}

export function portionCost(entry, food) {
  if (money(food.cost)) return cents(food.cost) / 100;
  if (!entry || !money(entry.price)) return null;
  const weight = usedWeight(food);
  if (weight != null && positive(entry.packageWeight)) return cents(entry.price * weight / entry.packageWeight) / 100;
  const perServing = servingCost(entry);
  const servings = servingsUsed(entry, food);
  if (perServing != null && servings != null) return cents(perServing * servings) / 100;
  return null;
}

export function dietCost(meals) {
  let total = 0;
  let priced = 0;
  let missing = 0;
  for (const meal of meals) {
    if (!meal.foods.length) missing += 1;
    for (const food of meal.foods) {
      if (money(food.cost)) {
        total += cents(food.cost);
        priced += 1;
      } else {
        missing += 1;
      }
    }
  }
  return { cost: priced ? total / 100 : null, missing };
}

export function dailyBudget(meals, complete) {
  const { cost, missing } = dietCost(meals);
  if (cost != null && cost >= dailyLimit) return { cost, missing, status: '已达上限' };
  if (!meals.length) return { cost, missing, status: '暂无饮食记录' };
  if (missing) return { cost, missing, status: '还有成本待补' };
  return { cost, missing, status: complete ? '低于目标' : '当天饮食尚未确认完整' };
}
