(function (root) {
  'use strict';

  const units = Object.freeze({
    g: { label: 'г', base: 'g', factor: 1 },
    kg: { label: 'кг', base: 'g', factor: 1000 },
    ml: { label: 'мл', base: 'ml', factor: 1 },
    l: { label: 'л', base: 'ml', factor: 1000 },
    pcs: { label: 'шт.', base: 'pcs', factor: 1 }
  });

  function parseNumber(value) {
    if (value === null || value === undefined || (typeof value === 'string' && !value.trim())) return null;
    if (typeof value === 'string') {
      const text = value.trim().replace(',', '.');
      if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) throw new Error('Введите неотрицательное число с запятой или точкой.');
      value = Number(text);
    }
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error('Введите конечное неотрицательное число.');
    return value;
  }

  const valid = (number) => typeof number === 'number' && Number.isFinite(number) && number >= 0;
  const positive = (number) => valid(number) && number > 0;
  const finiteOrNull = (number) => Number.isFinite(number) && number >= 0 ? number : null;

  function syncLoss(inputGrams, lossPercent) {
    const input = parseNumber(inputGrams);
    const loss = parseNumber(lossPercent);
    if (input === null || loss === null) return null;
    if (loss > 100) throw new Error('Потери должны быть от 0 до 100%.');
    const output = finiteOrNull(input * (1 - loss / 100));
    if (output === null) throw new Error('Слишком большое значение выхода.');
    return output;
  }

  function lossFromOutput(inputGrams, outputGrams) {
    const input = parseNumber(inputGrams);
    const output = parseNumber(outputGrams);
    if (input === null || output === null) return null;
    if (input === 0) throw new Error('Исходный вес должен быть больше нуля.');
    if (output > input) throw new Error('Выход не может быть больше исходного веса.');
    return (1 - output / input) * 100;
  }

  function productBasePrice(product) {
    const unit = units[product.unit];
    if (!unit || !valid(product.price) || !positive(product.packQuantity)) return { value: null, unit: unit ? unit.base : null };
    const quantity = finiteOrNull(product.packQuantity * unit.factor);
    return { value: quantity && finiteOrNull(product.price / quantity), unit: unit.base };
  }

  // Convert only within a dimension or via a coefficient explicitly supplied by the user.
  function convertProductQuantity(product, quantity, fromUnit, targetBase) {
    const source = units[fromUnit];
    if (!source || !valid(quantity)) return null;
    const amount = finiteOrNull(quantity * source.factor);
    if (amount === null || source.base === targetBase) return amount;
    if (fromUnit === 'pcs' && Object.hasOwn(product,'packPieces')) {
      const pack = units[product.unit];
      if (!positive(product.packPieces) || !positive(product.packQuantity) || !pack || pack.base==='pcs') return null;
      const measured = quantity * (product.packQuantity * pack.factor / product.packPieces);
      if (targetBase === pack.base) return finiteOrNull(measured);
      if (!positive(product.gramsPerMl)) return null;
      return finiteOrNull(pack.base==='ml' ? measured * product.gramsPerMl : measured / product.gramsPerMl);
    }
    const coefficients = { g: 1, ml: positive(product.gramsPerMl) ? product.gramsPerMl : null,
      pcs: positive(product.massPerPiece) ? product.massPerPiece : null };
    if (!coefficients[source.base] || !coefficients[targetBase]) return null;
    return finiteOrNull(amount * coefficients[source.base] / coefficients[targetBase]);
  }

  function wouldCreateCycle(state, recipeId, refId) {
    const recipes = new Map(state.recipes.map(recipe => [recipe.id, recipe]));
    const seen = new Set();
    const pending = [refId];
    while (pending.length) {
      const id = pending.pop();
      if (id === recipeId) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      const recipe = recipes.get(id);
      if (recipe) for (const row of recipe.ingredients) pending.push(row.refId);
    }
    return false;
  }

  function createRecipeLookup(state) {
    return {
      products: new Map(state.products.map(product => [product.id, product])),
      recipes: new Map(state.recipes.map(recipe => [recipe.id, recipe]))
    };
  }
  function calcRecipe(state, recipeId, lookup = createRecipeLookup(state)) {
    const {products, recipes} = lookup;
    const cache = new Map();
    function failure(issue) {
      return { knownCost: 0, complete: false, issues: [issue], massGrams: null, rows: [], costPerGram: null };
    }
    function calculate(id, stack) {
      if (stack.has(id)) return failure('Циклическая ссылка между полуфабрикатами.');
      if (cache.has(id)) return cache.get(id);
      if (stack.size >= 100) return failure('Слишком глубокая вложенность полуфабрикатов: не более 100 уровней.');
      const recipe = recipes.get(id);
      if (!recipe) return failure('Рецепт не найден.');
      const nextStack = new Set(stack).add(id);
      const issues = [];
      const rows = recipe.ingredients.map(row => {
        let knownCost = 0;
        let massGrams = null;
        const rowIssues = [];
        const product = products.get(row.refId);
        const prep = recipes.get(row.refId);
        const label = product?.name || prep?.name || 'Ингредиент';
        if (!valid(row.quantity)) rowIssues.push('Укажите количество.');
        if (!units[row.unit]) rowIssues.push('Неизвестная единица измерения.');
        if (product) {
          const basePrice = productBasePrice(product);
          if (!valid(product.price)) rowIssues.push('Нет цены.');
          if (!positive(product.packQuantity)) rowIssues.push('Укажите количество в упаковке больше нуля.');
          if (valid(product.price) && positive(product.packQuantity) && basePrice.value === null) rowIssues.push('Не удалось рассчитать цену: проверьте единицу и величину упаковки.');
          const amount = convertProductQuantity(product, row.quantity, row.unit, basePrice.unit);
          if (valid(row.quantity) && amount === null) rowIssues.push('Единицы несовместимы: задайте массу штуки или коэффициент г/мл.');
          if (basePrice.value !== null && amount !== null) {
            const cost = finiteOrNull(row.unit==='pcs' && positive(product.packPieces)
              ? row.quantity * (product.price / product.packPieces) : basePrice.value * amount);
            if (cost === null) rowIssues.push('Слишком большая стоимость.');
            else knownCost = cost;
          }
          massGrams = convertProductQuantity(product, row.quantity, row.unit, 'g');
          const hasLoss = row.lossPercent !== null && row.lossPercent !== undefined;
          const hasOutput = row.outputGrams !== null && row.outputGrams !== undefined;
          if (hasLoss || hasOutput) {
            if (massGrams === null) rowIssues.push('Для обработки нужна известная масса сырья.');
            if (hasLoss && (!valid(row.lossPercent) || row.lossPercent > 100)) rowIssues.push('Потери должны быть от 0 до 100%.');
            if (hasOutput && (!valid(row.outputGrams) || (massGrams !== null && row.outputGrams > massGrams + 1e-8))) rowIssues.push('Выход должен быть от нуля до исходного веса.');
            if (massGrams !== null && (!hasLoss || (valid(row.lossPercent) && row.lossPercent <= 100))) {
              const expected = hasLoss ? syncLoss(massGrams, row.lossPercent) : massGrams;
              if (hasLoss && hasOutput && valid(row.outputGrams) && Math.abs(expected - row.outputGrams) > Math.max(1e-7, massGrams * 1e-7)) rowIssues.push('Потери и выход не согласованы.');
              massGrams = hasOutput && valid(row.outputGrams) ? row.outputGrams : expected;
            }
          }
        } else if (prep && prep.type === 'prep') {
          if (row.unit !== 'g' && row.unit !== 'kg') rowIssues.push('Готовый полуфабрикат учитывается в граммах или килограммах.');
          const mass = valid(row.quantity) && (row.unit === 'g' || row.unit === 'kg') ? finiteOrNull(row.quantity * units[row.unit].factor) : null;
          massGrams = mass;
          const nested = calculate(prep.id, nextStack);
          // Do not duplicate an entire descendant issue tree: shared references can
          // otherwise grow the message list exponentially even when calculations are cached.
          if (!nested.complete) rowIssues.push('Неполный расчёт полуфабриката. Откройте его рецептуру.');
          if (!positive(prep.actualYield)) rowIssues.push('Нет фактического выхода полуфабриката.');
          if (positive(prep.actualYield) && mass !== null) {
            const cost = finiteOrNull(nested.knownCost / prep.actualYield * mass);
            if (cost === null) rowIssues.push('Слишком большая стоимость.');
            else knownCost = cost;
          }
          // A prep's production losses are included in its gram price. Never apply them again here.
        } else {
          rowIssues.push('Выберите продукт или полуфабрикат.');
        }
        if(row.processing && massGrams!==null){
          try{massGrams=processing(massGrams,row.processing.stages);}
          catch{massGrams=null;rowIssues.push('Некорректная последовательность обработки.');}
        }
        return { knownCost, complete: rowIssues.length === 0, issues: rowIssues.map(issue => label + ': ' + issue), massGrams };
      });
      let knownCost = 0;
      for (const row of rows) {
        const sum = finiteOrNull(knownCost + row.knownCost);
        if (sum === null) issues.push('Слишком большая общая стоимость.');
        else knownCost = sum;
        issues.push(...row.issues);
      }
      if (!rows.length) issues.push('Добавьте ингредиенты.');
      let massGrams = null;
      if (recipe.type === 'prep') {
        if (positive(recipe.actualYield)) massGrams = recipe.actualYield;
        else issues.push('Укажите фактический выход партии больше нуля.');
      } else if (rows.length && rows.every(row => row.massGrams !== null)) {
        massGrams = finiteOrNull(rows.reduce((sum, row) => sum + row.massGrams, 0));
      }
      const complete = issues.length === 0;
      const costPerGram = recipe.type === 'prep' && complete ? finiteOrNull(knownCost / recipe.actualYield) : null;
      if (recipe.type === 'prep' && complete && costPerGram === null) issues.push('Слишком большая себестоимость грамма.');
      const result = { knownCost, complete: issues.length === 0, issues, massGrams, rows, costPerGram };
      cache.set(id, result);
      return result;
    }
    return calculate(recipeId, new Set());
  }

  // Converter units are independent of the identifiers supported in legacy ingredient rows.
  const measures = Object.freeze({
    'мг':['g',.001],'г':['g',1],'кг':['g',1000],'унция':['g',28.349523125],'фунт':['g',453.59237],
    'мл':['ml',1],'л':['ml',1000],
    ...Object.fromEntries(Object.entries({'US':3785.411784,'UK':4546.09}).flatMap(([system,gallon])=>
      Object.entries({галлон:1,кварта:1/4,пинта:1/8,чашка:1/16,'ст. ложка':1/256,'ч. ложка':1/768}).map(([name,k])=>[name+' '+system,['ml',gallon*k]]))),
    'ст. ложка (метр.)':['ml',15],'ч. ложка (метр.)':['ml',5],'чашка (метр.)':['ml',250]
  });
  function amount(value, nonzero=false) {
    const n=parseNumber(value);
    if(n===null || (nonzero && n===0))throw Error(nonzero?'Требуется число больше нуля.':'Заполните числовое поле.');
    return n;
  }
  function finite(value){if(!Number.isFinite(value))throw Error('Результат выходит за диапазон.');return value;}
  function convert(value,from,to,density){
    const source=measures[from],target=measures[to];
    if(!Array.isArray(source)||!Array.isArray(target))throw Error('Выберите единицу измерения.');
    let n=amount(value)*source[1];
    if(source[0]!==target[0])n=source[0]==='ml'?n*amount(density,true):n/amount(density,true);
    return finite(n/target[1]);
  }
  function processing(mass,yields,reverse=false){
    const factor=yields.reduce((f,y)=>finite(f*amount(y)/100),1);
    return finite(reverse?amount(mass)/amount(factor,true):amount(mass)*factor);
  }
  function yieldFactor(mode, value, mass, reverse=false) {
    if(mode==='measured') return reverse ? scale(1,value,mass) : scale(1,mass,value);
    if(mode==='percent'){
      const change=String(value).trim();
      const direction=change.startsWith('-')?-1:1;
      const magnitude=amount(change.replace(/^[+-]/,''));
      return amount(1+direction*magnitude/100,true);
    }
    if(mode!=='factor')throw Error('Выберите способ задания выхода.');
    return amount(value,true);
  }
  // The cost always belongs to the entire raw batch, including all its ingredients.
  function batchYield(mass, factor, reverse=false, batchCost=null) {
    const k=amount(factor,true);
    const raw=reverse?processing(mass,[100*k],true):amount(mass);
    const finished=reverse?amount(mass):processing(raw,[100*k]);
    const perGram=batchCost==null||finished===0?null:finite(amount(batchCost)/finished);
    return {raw,finished,factor:k,changePercent:finite(100*(k-1)),perGram,
      perKg:perGram==null?null:finite(perGram*1000)};
  }
  function baker(base,percentages,reverse=false){
    const parts=percentages.map(v=>amount(v)/100), ratio=1+parts.reduce((s,n)=>s+n,0);
    const flour=reverse?amount(base)/ratio:amount(base);
    return {flour,total:finite(flour*ratio),ingredients:parts.map(p=>finite(p*flour))};
  }
  function fraction(n){n=amount(n);if(n>100)throw Error('Массовая доля должна быть от 0 до 100%.');return n/100;}
  function mix(m1,p1,m2,p2){const a=amount(m1),b=amount(m2);return finite(100*(a*fraction(p1)+b*fraction(p2))/amount(a+b,true));}
  function dilute(mass,initial,target){const a=fraction(initial),b=fraction(target);if(!b||b>a)throw Error('Конечная концентрация должна быть положительной и не выше исходной.');return finite(amount(mass)*(a/b-1));}
  function panVolume(shape,a,b,h,count){
    const x=amount(a,true);return finite((shape==='round'?Math.PI*(x/2)**2:x*amount(b,true))*amount(h,true)*amount(count,true));
  }
  function scale(value,oldBase,newBase){return finite(amount(value)*amount(newBase)/amount(oldBase,true));}
  function temperature(value,from){const s=String(value).trim().replace(',','.');if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s))throw Error('Введите температуру.');return finite(from==='C'?Number(s)*9/5+32:(Number(s)-32)*5/9);}

  const api = { yieldFactor, batchYield, measures, convert, processing, baker, fraction, mix, dilute, panVolume, scale, temperature, units, parseNumber, syncLoss, lossFromOutput, productBasePrice, convertProductQuantity, wouldCreateCycle, createRecipeLookup, calcRecipe };
  root.KitchenCalc = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
}(typeof globalThis !== 'undefined' ? globalThis : this));
