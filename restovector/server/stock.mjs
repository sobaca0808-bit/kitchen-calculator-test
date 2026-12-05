import { id, label, log, now, problem } from './db.mjs';

// Quantities are whole mg, µl or pieces. Prices are whole kopecks.
// Keep sums exactly representable in SQLite, node:sqlite and JSON.
const limit = 1_000_000_000_000;
const units = new Map([
  ['g', ['mass', 3]],
  ['kg', ['mass', 6]],
  ['ml', ['volume', 3]],
  ['l', ['volume', 6]],
  ['pcs', ['count', 0]],
]);
function unitInfo(unit) {
  const info = units.get(unit);
  if (!info) problem(400, 'Выберите единицу измерения.');
  return info;
}
function fixed(value, decimals, allowZero = false) {
  const input = String(value ?? '')
    .trim()
    .replace(',', '.');
  const match = /^(\d{1,16})(?:\.(\d{1,9}))?$/.exec(input);
  if (!match) problem(400, 'Введите неотрицательное десятичное число.');
  const fraction = (match[2] || '').replace(/0+$/, '');
  if (fraction.length > decimals) problem(400, 'Слишком много знаков после запятой.');
  const n = BigInt(match[1] + fraction.padEnd(decimals, '0'));
  if (n > BigInt(limit) || (!allowZero && n === 0n))
    problem(400, 'Количество или стоимость вне допустимого диапазона.');
  return Number(n);
}
const empty = { quantity: 0, pieces: 0, cents: 0, basis_quantity: 0, basis_cents: 0 };
function balance(db, product, place) {
  return (
    db.prepare('SELECT * FROM stock_balances WHERE product=? AND place=?').get(product, place) || {
      ...empty,
    }
  );
}
function saveBalance(db, product, place, b) {
  db.prepare(
    `INSERT INTO stock_balances VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(product,place) DO UPDATE SET quantity=excluded.quantity,pieces=excluded.pieces,
    cents=excluded.cents,basis_quantity=excluded.basis_quantity,basis_cents=excluded.basis_cents`,
  ).run(product, place, b.quantity, b.pieces, b.cents, b.basis_quantity, b.basis_cents);
}
function changeProduct(db, b, actor) {
  const name = label(b.name, 500);
  const [dimension] = unitInfo(b.unit);
  if (typeof b.combined !== 'boolean' || (b.combined && dimension === 'count'))
    problem(400, 'Проверьте режим учёта.');
  let key;
  if (b.id) {
    const old = db.prepare('SELECT * FROM stock_products WHERE id=?').get(b.id);
    if (!old) problem(404, 'Продукт не найден.');
    if (
      (unitInfo(old.unit)[0] !== dimension || !!old.combined !== b.combined) &&
      db.prepare('SELECT 1 FROM stock_movements WHERE product=? LIMIT 1').get(b.id)
    )
      problem(
        409,
        'После первой операции можно изменить название или единицу в той же размерности.',
      );
    db.prepare('UPDATE stock_products SET name=?,unit=?,combined=? WHERE id=?').run(
      name,
      b.unit,
      +b.combined,
      b.id,
    );
    key = b.id;
  } else {
    key = id();
    db.prepare('INSERT INTO stock_products VALUES(?,?,?,?)').run(key, name, b.unit, +b.combined);
  }
  log(db, b.id ? 'Изменение продукта' : 'Создание продукта', actor, key);
  return { id: key };
}
export function postWarehouse(db, b, actor) {
  if (b.command === 'catalog') {
    if (!Array.isArray(b.products) || !b.products.length || b.products.length > 2000)
      problem(400, 'Выберите каталог от 1 до 2000 продуктов.');
    const seen = new Set();
    for (const p of b.products) {
      if (!p || typeof p.id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(p.id) || seen.has(p.id))
        problem(400, 'Недопустимый или повторяющийся ID продукта.');
      seen.add(p.id);
      const name = label(p.name, 500);
      const [dim] = unitInfo(p.unit);
      if (typeof p.combined !== 'boolean' || (dim === 'count' && p.combined))
        problem(400, 'Несовместимый режим продукта.');
      const old = db.prepare('SELECT * FROM stock_products WHERE id=?').get(p.id);
      if (old) {
        if (name !== old.name || p.unit !== old.unit || p.combined !== !!old.combined)
          problem(409, 'Данные существующего продукта отличаются. Сверьте справочники.');
      } else
        db.prepare('INSERT INTO stock_products VALUES(?,?,?,?)').run(
          p.id,
          name,
          p.unit,
          +p.combined,
        );
    }
    log(db, 'Импорт справочника продуктов', actor);
    return { count: b.products.length };
  }
  if (b.command === 'product') return changeProduct(db, b, actor);
  if (!['receive', 'transfer'].includes(b.command)) problem(400, 'Неизвестная операция склада.');
  if (db.prepare('SELECT 1 FROM stock_movements WHERE id=?').get(b.operation))
    problem(409, 'Эта операция уже проведена.');
  if (typeof b.product !== 'string') problem(400, 'Выберите продукт.');
  const product = db.prepare('SELECT * FROM stock_products WHERE id=?').get(b.product);
  if (!product) problem(404, 'Продукт не найден.');
  const [dim, precision] = unitInfo(b.unit);
  if (dim !== unitInfo(product.unit)[0]) problem(400, 'Единица не соответствует продукту.');
  const quantity = fixed(b.quantity, precision),
    pieces = product.combined ? fixed(b.pieces, 0) : 0;
  if (!product.combined && b.pieces != null && b.pieces !== '')
    problem(400, 'Дополнительные штуки вводятся только для комбинированного продукта.');
  const w = balance(db, product.id, 'warehouse'),
    k = balance(db, product.id, 'kitchen');
  let cents;
  if (b.command === 'receive') {
    cents = fixed(b.cost, 2, true);
    if (
      w.quantity + k.quantity + quantity > limit ||
      w.cents + k.cents + cents > limit ||
      w.pieces + k.pieces + pieces > limit
    )
      problem(400, 'Превышен допустимый остаток заведения.');
    w.quantity += quantity;
    w.pieces += pieces;
    w.cents += cents;
    w.basis_quantity = w.quantity;
    w.basis_cents = w.cents;
  } else {
    if (quantity > w.quantity || pieces > w.pieces)
      problem(409, 'Недостаточный остаток на складе.');
    if (product.combined && (quantity === w.quantity) !== (pieces === w.pieces))
      problem(409, 'При полном переносе укажите весь фактический вес или объём и все штуки.');
    // Round the cumulative share since the latest receipt. Repeated small transfers
    // and a single transfer of the same quantity allocate exactly the same total.
    const basis = BigInt(w.basis_quantity);
    const used = BigInt(w.basis_quantity - w.quantity + quantity);
    const target = Number((BigInt(w.basis_cents) * used + basis / 2n) / basis);
    cents = target - (w.basis_cents - w.cents);
    w.quantity -= quantity;
    w.pieces -= pieces;
    w.cents -= cents;
    k.quantity += quantity;
    k.pieces += pieces;
    k.cents += cents;
    saveBalance(db, product.id, 'kitchen', k);
  }
  saveBalance(db, product.id, 'warehouse', w);
  const operation = b.operation;
  db.prepare(
    'INSERT INTO stock_movements(id,at,employee,product,kind,quantity,pieces,cents) VALUES(?,?,?,?,?,?,?,?)',
  ).run(operation, now(), actor.employee, product.id, b.command, quantity, pieces, cents);
  log(db, b.command === 'receive' ? 'Приход на склад' : 'Перемещение на кухню', actor, operation);
  return { id: operation };
}
export function stockView(db, page, params) {
  const warehouse = page === 'warehouse',
    offset = Math.max(0, Number.parseInt(params.get('offset')) || 0);
  if (params.get('view') === 'export') {
    if (!warehouse) problem(403, 'Недостаточно прав.');
    const rows = db
      .prepare(
        `SELECT p.*,SUM(b.quantity) qty,SUM(b.pieces) pc,SUM(b.cents) cents
      FROM stock_products p LEFT JOIN stock_balances b ON p.id=b.product GROUP BY p.id ORDER BY p.name,p.id`,
      )
      .all();
    return {
      restovectorCatalog: 1,
      version: 1,
      recipes: [],
      products: rows.map((p) => ({
        id: p.id,
        name: p.name,
        unit: p.unit,
        packQuantity: p.qty ? p.qty / 10 ** unitInfo(p.unit)[1] : null,
        price: p.qty ? p.cents / 100 : null,
        ...(p.combined ? { packPieces: p.pc || null } : {}),
        massPerPiece: null,
        gramsPerMl: null,
        aliases: '',
        note: '',
      })),
    };
  }
  let rows;
  if (params.get('view') === 'history') {
    rows = db
      .prepare(
        `SELECT m.id,m.at,m.kind,m.quantity,m.pieces,p.unit,p.combined,p.name,e.name employee
      ${warehouse ? ',m.cents' : ''} FROM stock_movements m JOIN stock_products p ON p.id=m.product
      JOIN employees e ON e.id=m.employee ${warehouse ? '' : "WHERE m.kind='transfer'"} ORDER BY m.seq DESC LIMIT 51 OFFSET ?`,
      )
      .all(offset);
  } else {
    rows = db
      .prepare(
        `SELECT p.id,p.name,p.unit,p.combined,coalesce(b.quantity,0) quantity,coalesce(b.pieces,0) pieces
      ${warehouse ? ',coalesce(b.cents,0) cents' : ''} FROM stock_products p LEFT JOIN stock_balances b
      ON b.product=p.id AND b.place=? ${warehouse ? '' : 'WHERE b.quantity>0'} ORDER BY p.name,p.id LIMIT 51 OFFSET ?`,
      )
      .all(page, offset);
  }
  return { rows: rows.slice(0, 50), more: rows.length > 50 };
}
