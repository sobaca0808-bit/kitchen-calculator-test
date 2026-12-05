import fs from 'node:fs';
import path from 'node:path';
import { id, secret, token, bootstrap, transaction, log } from './db.mjs';
import { postTrial } from './trial.mjs';
import { postWarehouse } from './stock.mjs';

export const demoRoster=[
  ['Официант',17],['Повар',5],['Бармен',2],['Кассир',2],['Кладовщик',2],['Шеф',1],
  ['Администратор',2],['Управляющий',1],['Директор',1],['Кухонный работник',1],
];
export async function makeDemo(store) {
  const {db,dir}=store;
  if(db.prepare('SELECT 1 FROM servers').get()) throw Error('Каталог уже содержит заведение.');
  const password=token(),ownerHash=await secret(password);
  const employees=[];
  for(const [role,count] of demoRoster) for(let i=1;i<=count;i++){
    const pass=token();
    employees.push({role,name:role+' Демо '+i,login:'demo'+(employees.length+1),pass,hash:await secret(pass)});
  }
  // Write credentials first, without overwriting an earlier installation or backup.
  const access=path.join(dir,'demo-access.txt');
  fs.writeFileSync(access,['Владелец · owner '+password,...employees.map(e=>e.name+' · '+e.login+' '+e.pass)].join('\r\n'),{flag:'wx',mode:0o600});
  try {
    transaction(db,()=>{
      bootstrap(db,{name:'Владелец Демо',organization:'Испытательная организация',venue:'Испытательный ресторан',login:'owner'},ownerHash,true);
      const actor={employee:db.prepare('SELECT employee FROM users WHERE login=?').get('owner').employee,owner:true};
      const station=db.prepare('SELECT id FROM stations ORDER BY rowid LIMIT 1').get().id;
      for(const row of employees){
        const emp=id(),role=db.prepare('SELECT id FROM roles WHERE name=?').get(row.role).id;
        db.prepare('INSERT INTO employees VALUES(?,?,?,?,1)').run(emp,row.name,role,station);
        db.prepare("INSERT INTO users VALUES(?,?,?,'password',?)").run(id(),emp,row.login,row.hash);
      }
      for(let i=1;i<=70;i++)postTrial(db,'management',{command:'table',operation:id(),hall:i<=35?'Главный зал':'Терраса',name:'Стол '+i,seats:5},actor);
      for(const [product,name,cost] of [['grain','Рис учебный','2000'],['water','Вода учебная','100']]){
        postWarehouse(db,{command:'catalog',products:[{id:product,name,unit:product==='grain'?'g':'ml',combined:false}]},actor);
        const unit=product==='grain'?'kg':'l';
        postWarehouse(db,{operation:id(),command:'receive',product,unit,quantity:10,cost},actor);
        postWarehouse(db,{operation:id(),command:'transfer',product,unit,quantity:10},actor);
      }
      const publish=(recipe,name,zone,price,inputs,kind='dish')=>postTrial(db,'recipes',{command:'publish',recipe,name,zone,price,inputs,previous:0,kind},actor);
      const prep=publish('boiled','Рис отварной учебный','Горячий цех',0,[{id:'grain',unit:'g',quantity:100000}], 'prep');
      postTrial(db,'production',{command:'produce',operation:id(),recipeVersion:prep.id,batches:10,output:2000000},actor);
      publish('rice-dish','Рис с гарниром','Горячий цех',15000,[{id:'boiled',unit:'g',quantity:100000}]);
      publish('water-glass','Вода в стакане','Бар',2500,[{id:'water',unit:'ml',quantity:200000}]);
      log(db,'Создано учебное заведение на 350 мест',actor);
    });
  } catch(e){fs.unlinkSync(access);throw e}
  return access;
}
