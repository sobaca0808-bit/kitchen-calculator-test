// Access only the Bureau distributed with this server. Personal books never leave
// the browser as a whole; the user selects the card to publish.
export async function savedBook(){
  const response=await fetch('/bureau/pwa-version.json',{cache:'no-store'});
  if(!response.ok)throw Error('Кухонное бюро недоступно.');
  const info=await response.json();
  if(info.target!=='system')throw Error('Версия рабочего пространства отличается.');
  const raw=localStorage.getItem(info.storage_names.book);
  return raw ? JSON.parse(raw) : {products:[],recipes:[]};
}
export function publication(book, recipe, zone, price, previous){
  const prep=recipe.type==='prep';
  const plan=globalThis.KitchenIntegration.plan(book,{recipeId:recipe.id,revision:'publish',kind:prep?'production':'sale',quantity:1,actualYield:prep?1:undefined});
  const catalog=[];
  const inputs=plan.inputs.map(line=>{
    const product=book.products.find(p=>p.id===line.id);
    const raw=line.quantity*(line.unit==='pcs'?1:1000);
    const quantity=Math.round(raw);
    if(Math.abs(raw-quantity)>1e-6||!Number.isSafeInteger(quantity)||quantity<=0)
      throw Error('Уточните количество на порцию до миллиграмма, микролитра или целой штуки.');
    const combined=product && Object.hasOwn(product,'packPieces');
    if(product)catalog.push({id:product.id,name:product.name,unit:product.unit,combined});
    const result={...line,quantity};
    if(combined){
      const size=product.packQuantity*globalThis.KitchenCalc.units[product.unit].factor;
      const pieces=line.quantity*product.packPieces/size;
      if(!(pieces>0)||Math.abs(pieces-Math.round(pieces))>1e-6)throw Error('Для комбинированного учёта нужна целая штука на порцию.');
      result.pieces=Math.round(pieces);
    }
    return result;
  });
  return {command:'publish',recipe:recipe.id,name:recipe.name,kind:recipe.type,zone,price,previous,
    inputs,catalog,card:{portions:recipe.portions??1,technology:recipe.technology||''}};
}
