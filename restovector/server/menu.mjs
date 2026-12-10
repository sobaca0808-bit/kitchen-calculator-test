import {digest,problem} from './db.mjs';

function savePhoto(db, photo){
  if(photo==null)return null;
  const mime=photo.mime;
  if(!['image/jpeg','image/webp','image/png'].includes(mime) || typeof photo.dataUrl!=='string' ||
      !photo.dataUrl.startsWith('data:'+mime+';base64,')) problem(400,'Недопустимый формат фотографии.');
  const raw=Buffer.from(photo.dataUrl.slice(photo.dataUrl.indexOf(',')+1),'base64');
  const valid=mime==='image/png'?raw.subarray(0,8).toString('hex')==='89504e470d0a1a0a':
    mime==='image/jpeg'?raw.subarray(0,3).toString('hex')==='ffd8ff':
    raw.toString('ascii',0,4)==='RIFF'&&raw.toString('ascii',8,12)==='WEBP';
  if(!valid || raw.length>512000)problem(400,'Повреждённая или слишком большая фотография.');
  const hash=digest(raw);
  db.prepare('INSERT OR IGNORE INTO menu_photos VALUES(?,?,?)').run(hash,mime,raw);
  return hash;
}
export function attachMenuCard(db,id,card,prior,updatedYield){
  if(!card && prior){
    db.prepare('INSERT INTO menu_cards SELECT ?,description,category,yield_grams,first_photo,second_photo FROM menu_cards WHERE version_id=?').run(id,prior);
    if(updatedYield!==undefined){
      if(updatedYield!==null && (!Number.isFinite(updatedYield)||updatedYield<0))problem(400,'Проверьте выход.');
      db.prepare('UPDATE menu_cards SET yield_grams=? WHERE version_id=?').run(updatedYield,id);
    }
    return;
  }
  if(!card)return;
  const {description='',category='',grams=null,photos=[]}=card;
  if(typeof description!=='string'||description.length>1000||typeof category!=='string'||category.length>1000 ||
     grams!==null && (!Number.isFinite(grams)||grams<0) || !Array.isArray(photos)||photos.length>2)
    problem(400,'Проверьте описание, выход и фотографии меню.');
  db.prepare('INSERT INTO menu_cards VALUES(?,?,?,?,?,?)').run(id,description,category,grams,savePhoto(db,photos[0]),savePhoto(db,photos[1]));
}
export function menuView(db){
  return db.prepare(`SELECT r.id,r.name,r.price,c.description,c.category,c.yield_grams,c.first_photo,c.second_photo
    FROM recipe_versions r LEFT JOIN menu_cards c ON c.version_id=r.id
    WHERE NOT EXISTS(SELECT 1 FROM prep_versions p WHERE p.version_id=r.id)
      AND r.version=(SELECT max(s.version) FROM recipe_versions s WHERE s.recipe=r.recipe)
    ORDER BY c.category,r.name`).all();
}
