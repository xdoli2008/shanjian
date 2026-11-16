import type { AppContext } from '../../app/routeTypes';
import { bi } from '../shared/ui';
export const slotText = (app: AppContext, slot: string) => ({ breakfast: bi(app, '早餐', 'Breakfast'), lunch: bi(app, '午餐', 'Lunch'), dinner: bi(app, '晚餐', 'Dinner'), snack: bi(app, '加餐', 'Snack') })[slot] ?? slot;
