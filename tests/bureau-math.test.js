const test = require('node:test'),
  a = require('node:assert/strict'),
  c = require('../js/calculations');
test('units and measured density round trip', () => {
  for (const u of Object.keys(c.measures))
    a.ok(Math.abs(c.convert(c.convert(42, u, 'г', 0.88), 'г', u, 0.88) - 42) < 1e-10);
  a.equal(c.convert(1, 'галлон UK', 'мл'), 4546.09);
  a.throws(() => c.convert(1, 'г', 'мл'));
  a.equal(c.temperature('-40', 'F'), -40);
});
test('technology, growth, pans, dough and brine', () => {
  a.equal(c.processing(1000, [80, 75]), 600);
  a.equal(c.processing(600, [80, 75], true), 1000);
  a.equal(c.processing(100, [200]), 200);
  a.throws(() => c.processing(1, [0], true));
  a.equal(c.baker(1000, [65, 2]).total, 1670);
  a.equal(c.baker(1670, [65, 2], true).flour, 1000);
  a.equal(c.mix(100, 20, 100, 0), 10);
  a.equal(c.dilute(100, 20, 5), 300);
  a.throws(() => c.dilute(10, 0, 50));
  a.equal(c.panVolume('rect', 3, 4, 2, 2), 48);
});
test('backup preserves menu, coefficients, processing snapshots and independent changes of food cost', () => {
  const s = require('../js/storage'),
    data = require('./helpers/unified-fixture')(),
    dish = data.recipes.find((r) => r.id === 'risotto');
  dish.menu = { published: true, category: 'Горячее', description: 'С грибами' };
  dish.ingredients[0].processing = { name: 'Очистка; варка', stages: [80, 150] };
  data.bureauBook = {
    records: [
      { id: 'p', kind: 'Коэффициент', yieldPct: 80, fields: { product: 'Рис', method: 'Обработка' } },
    ],
    history: [],
  };
  const restored = s.parseJSON(s.stringify(data));
  const r = restored.recipes.find((r) => r.id === dish.id);
  restored.bureauBook.records[0].yieldPct = 50;
  assertProcessing();
  function assertProcessing() {
    a.equal(c.calcRecipe(restored, r.id).rows[0].massGrams, 384);
    a.equal(r.menu.published, true);
  }
  const first = c.calcRecipe(restored, r.id).knownCost;
  restored.products[0].price *= 2;
  a.ok(c.calcRecipe(restored, r.id).knownCost > first);
  a.equal(r.sellingPrice, 420);
  a.throws(() => s.validate({ ...restored, bureauBook: {} }));
});

test('the financial panels can share the current unscaled recipe calculation',()=>{
  const cost=require('../js/calculations');
  const profit=require('../js/profitability');
  const expenses=require('../js/establishment-expenses');
  const data=require('./helpers/unified-fixture')();
  for(const price of [0,null,320]){
    data.products[0].price=price;
    const food=cost.calcRecipe(data,'risotto');
    a.deepEqual(profit.calculate(data,'risotto',food),profit.calculate(data,'risotto'));
    a.deepEqual(expenses.calculate(data,'risotto',7,food),expenses.calculate(data,'risotto',7));
  }
});
