import { randomUUID } from 'node:crypto';

export const trialTables = ['recipe_versions', 'dining_orders', 'order_items', 'print_jobs', 'sale_usage', 'test_payments'];
export const productionTables = ['prep_versions','prep_batches','prep_usage','dining_tables'];
export const trialModules = {
  recipes: 'Публикация техкарт', floor: 'Зал и меню', production: 'Кухня · заказы', bar:'Бар · заказы', equipment:'Оборудование',
  register: 'Учебная касса', management: 'Итоги продаж',
};
export function seedTrial(db) {
  for (const permission of Object.keys(trialModules))
    db.prepare('INSERT OR IGNORE INTO permissions VALUES(?)').run(permission);
  db.prepare('INSERT OR IGNORE INTO roles(id,name) VALUES(?,?)').run(randomUUID(), 'Шеф');
}
// Only bootstrap grants defaults. An upgrade must preserve previously restricted roles.
export function grantTrialDefaults(db) {
  for (const [role, right] of [
    ['Шеф','recipes'], ['Шеф','production'], ['Повар','production'], ['Бармен','bar'], ['Шеф','bar'],
    ['Официант','floor'], ['Кассир','register'], ['Директор','management'], ['Управляющий','management'],
  ]) db.prepare('INSERT OR IGNORE INTO grants SELECT id,? FROM roles WHERE name=?').run(right, role);
}
