import {randomInt} from 'node:crypto';
import {eligiblePackItems, packReady} from './avatarPacks.js';

export const STARTER_MIGRATION_KEY = 'starterUncommonMigrated';
const excluded = new Set(['somkene', 'kamneto']);
const unavailable = message => {throw Object.assign(new Error(message), {status:503});};

export function starterCandidates(items) {
  const candidates=new Map();
  for(const pack of items.filter(item=>item.type==='pack'&&!item.event&&!item.hidden&&item.chances?.uncommon>0)){
    const contents=eligiblePackItems(pack.id,items);
    if(!packReady(contents,pack.chances))continue;
    for(const item of contents)if(item.rarity==='uncommon')candidates.set(item.id,item);
  }
  return [...candidates.values()];
}

// The caller holds the database's shared write transaction. A permanent receipt
// keeps a sold, traded or unequipped starter from ever being granted again.
export async function grantStarterBlook({db,user,items,pick=randomInt,now=Date.now(),fail=unavailable}) {
  if(excluded.has(String(user.username).toLowerCase()))return {granted:false,excluded:true};
  const receipt=await db.prepare('SELECT item_id FROM starter_blook_grants WHERE user_id=?').get(user.id);
  if(receipt)return {granted:false,itemId:receipt.item_id};
  const pool=starterCandidates(items);
  if(!pool.length)fail('No uncommon pack avatars are available for starter avatars. Please ask an admin to restore a pack.',503);
  const index=pick(pool.length);
  if(!Number.isInteger(index)||index<0||index>=pool.length)throw new Error('Invalid starter blook draw.');
  const item=pool[index];
  const existing=await db.prepare('SELECT quantity FROM inventory WHERE user_id=? AND item_id=?').get(user.id,item.id);
  const previousQuantity=Number(existing?.quantity||0);
  if(!Number.isSafeInteger(previousQuantity)||previousQuantity<0||previousQuantity>=Number.MAX_SAFE_INTEGER)
    fail('This blook quantity cannot receive another copy.',503);
  await db.prepare('INSERT INTO starter_blook_grants(user_id,item_id,previous_avatar,previous_quantity,created_at) VALUES (?,?,?,?,?)').run(user.id,item.id,user.avatar||'👾',previousQuantity,now);
  if(existing)await db.prepare('UPDATE inventory SET quantity=? WHERE user_id=? AND item_id=?').run(previousQuantity+1,user.id,item.id);
  else await db.prepare('INSERT INTO inventory(user_id,item_id,quantity) VALUES (?,?,1)').run(user.id,item.id);
  await db.prepare('UPDATE users SET avatar=? WHERE id=?').run(item.value,user.id);
  return {granted:true,itemId:item.id,avatar:item.value,previousQuantity};
}

export async function migrateStarterBlooks({db,items,loadItems,pick=randomInt,now=Date.now()}) {
  return db.transaction(async()=>{
    if(await db.prepare('SELECT 1 FROM settings WHERE key=?').get(STARTER_MIGRATION_KEY))return {migrated:false,granted:0};
    const users=await db.prepare("SELECT id,username,avatar FROM users WHERE LOWER(username) NOT IN ('somkene','kamneto') ORDER BY id").all();
    const catalog=users.length&&loadItems?await loadItems():items;
    let granted=0;
    for(const user of users)if((await grantStarterBlook({db,user,items:catalog,pick,now})).granted)granted++;
    await db.prepare('INSERT INTO settings(key,value) VALUES (?,?)').run(STARTER_MIGRATION_KEY,'true');
    return {migrated:true,granted};
  });
}
