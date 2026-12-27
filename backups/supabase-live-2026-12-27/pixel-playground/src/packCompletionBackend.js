import {PACK_COMPLETION_BADGES,packCompletionProgress} from './packCompletion.js';
import {isBanActive,banErrorMessage} from './banRules.js';
export async function readPackCompletions(db,id){
 const [inventory,earned]=await Promise.all([db.prepare('SELECT item_id FROM inventory WHERE user_id=? AND quantity>0').all(id),db.prepare("SELECT badge_id,earned_at FROM player_achievements WHERE user_id=? AND badge_id LIKE 'pack-complete:%'").all(id)]);
 return packCompletionProgress(inventory.map(row=>row.item_id),earned);
}
export async function handlePackCompletion({db,user,method,body={},fail,now=Date.now()}){
 if(!['GET','POST'].includes(method))fail('Method not allowed.',405);
 if(method==='GET')return (db.readTransaction||db.transaction).call(db,async()=>({packs:await readPackCompletions(db,user.id)}));
 if(!body||Array.isArray(body)||Object.keys(body).length!==1||!PACK_COMPLETION_BADGES.some(b=>b.packId===body.packId))fail('Choose a valid pack.');
 return db.transaction(async()=>{
  const current=await db.prepare('SELECT id,banned,ban_until FROM users WHERE id=?').get(user.id);if(!current)fail('Account not found.',404);if(isBanActive(current,now))fail(banErrorMessage(current,now),403);
  const progress=(await readPackCompletions(db,current.id)).find(p=>p.packId===body.packId);
  if(!progress.claimed&&!progress.complete)fail('Collect every avatar in this pack, including OP, before claiming its badge.',409);
  const result=await db.prepare('INSERT OR IGNORE INTO player_achievements(user_id,badge_id,earned_at) VALUES (?,?,?)').run(current.id,progress.badge.id,now);
  const packs=await readPackCompletions(db,current.id);
  return {packs,badge:packs.find(p=>p.packId===body.packId).badge,replayed:!result.changes,message:result.changes?'Pack complete! Your permanent profile badge is unlocked.':'This pack badge is already unlocked.'};
 });
}
