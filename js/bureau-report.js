(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./calculations'));
  else root.KitchenBureauReport=factory(root.KitchenCalc);
})(globalThis,function(C){
  'use strict';
  const n=value=>Number.isFinite(value)?new Intl.NumberFormat('ru-RU',{maximumFractionDigits:5}).format(value):'—';
  function report(state) {
    const lines=['СИНТЕЗ МЕРЫ · Кухонное бюро','ПРОДУКТЫ'];
    const lookup=C.createRecipeLookup(state),folders=new Map((state.folders||[]).map(r=>[r.id,r.name]));
    for(const p of state.products) {
      lines.push(p.name+' · '+n(p.price)+' ₽ за '+n(p.packQuantity)+' '+C.units[p.unit].label);
      if(p.packPieces)lines.push('  Штук в упаковке: '+n(p.packPieces));
      if(p.massPerPiece)lines.push('  Масса единицы: '+n(p.massPerPiece)+' г');
      if(p.gramsPerMl)lines.push('  Плотность: '+n(p.gramsPerMl)+' г/мл');
    }
    for(const r of state.recipes){
      const calc=C.calcRecipe(state,r.id,lookup);
      lines.push('',(r.type==='prep'?'ПОЛУФАБРИКАТ':'БЛЮДО')+' · '+r.name);
      if(folders.has(r.folderId))lines.push('Папка: '+folders.get(r.folderId));
      if(r.menu?.category)lines.push('Категория: '+[r.menu.category,r.menu.subcategory].filter(Boolean).join(' / '));
      if(r.menu?.description)lines.push(r.menu.description);
      for(const row of r.ingredients){
        const p=lookup.products.get(row.refId)||lookup.recipes.get(row.refId);
        lines.push('  '+p.name+' — '+n(row.quantity)+' '+C.units[row.unit].label);
        if(row.processing)lines.push('    Выход этапов, %: '+row.processing.stages.map(n).join(' → '));
      }
      lines.push('Выход: '+n(r.actualYield??calc.massGrams)+' г','Продуктовая себестоимость партии: '+(calc.complete?n(calc.knownCost)+' ₽':'требуются данные'));
      if(r.sellingPrice!=null)lines.push('Цена продажи порции: '+n(r.sellingPrice)+' ₽');
      if(r.technology)lines.push('Технология: '+r.technology);
    }
    lines.push('','ТЕХНОЛОГИЧЕСКИЕ ПРОФИЛИ И ПЛОТНОСТИ');
    for(const r of state.bureauBook?.records||[])lines.push([r.fields.product,r.fields.title,r.fields.method,r.fields.doneness,r.kind==='Коэффициент'?'Выход '+n(r.yieldPct)+' %':n(r.density)+' г/мл'].filter(Boolean).join(' · '));
    return lines.join('\r\n')+'\r\n';
  }
  return {report};
});
