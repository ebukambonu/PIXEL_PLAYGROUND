import {Buffer} from 'node:buffer';
import {contactBlocked} from './socialFeatures.js';
import {randomUUID} from 'node:crypto';

const MAX_ITEMS=10;
const REQUEST_TTL=120000;
const ASYNC_TTL=24*60*60*1000;
const ACTIVE_TTL=10*60*1000;
const ONLINE_TTL=90000;
const SESSION_ONLINE_TTL=15000;
const DISCONNECT_GRACE=120000;
const HEARTBEAT_INTERVAL=30000;
const REVIEW_DELAY=5000;
const HISTORY_STATUSES=new Set(['completed','cancelled','declined','expired','unavailable']);
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const ROUTES=new Map([
 ['/trades',['GET','POST']],['/trades/players',['GET']],
 ['/trades/inbox',['GET']],['/trades/session',['GET']],['/trades/action',['POST']],
 ['/trades/history',['GET','DELETE']],
]);
const SELECT_TRADE=`SELECT trades.*,sender.username AS sender_username,sender.avatar AS sender_avatar,
 recipient.username AS recipient_username,recipient.avatar AS recipient_avatar,sender.banned AS sender_banned,
 live.revision,live.from_locked,live.to_locked,live.from_confirmed,live.to_confirmed,
 live.review_at,live.from_seen,live.to_seen,
 sender_presence.last_seen AS sender_presence,recipient_presence.last_seen AS recipient_presence
 FROM trades JOIN users sender ON sender.id=trades.from_user
 JOIN users recipient ON recipient.id=trades.to_user
 LEFT JOIN live_trade_state live ON live.trade_id=trades.id
 LEFT JOIN player_presence sender_presence ON sender_presence.user_id=trades.from_user
 LEFT JOIN player_presence recipient_presence ON recipient_presence.user_id=trades.to_user`;

function bundle(value,catalog,fail){
 if(!value||typeof value!=='object'||Array.isArray(value))fail('Enter the avatars and coins for your offer.');
 const coins=value.coins??0,entries=value.items??[];
 if(!Number.isSafeInteger(coins)||coins<0)fail('Trade coins must be a safe, non-negative whole number.');
 if(!Array.isArray(entries)||entries.length>MAX_ITEMS)fail('Choose up to 10 different avatars on each side.');
 const seen=new Set();
 const items=entries.map(entry=>{
  if(!entry||typeof entry!=='object'||Array.isArray(entry)||typeof entry.id!=='string'||!catalog.has(entry.id))fail('Only collectible avatars can be traded.');
  if(seen.has(entry.id))fail('Combine copies of the same avatar into one quantity.');
  seen.add(entry.id);
  if(!Number.isSafeInteger(entry.quantity)||entry.quantity<1||entry.quantity>1000000)fail('Avatar quantities must be whole numbers from 1 to 1,000,000.');
  return {id:entry.id,quantity:entry.quantity};
 }).sort((a,b)=>a.id.localeCompare(b.id));
 return {coins,items};
}
const empty=()=>({coins:0,items:[]});
const hasValue=value=>value.coins>0||value.items.length>0;
const publicPlayer=row=>({id:Number(row.id),username:row.username,avatar:row.avatar||'👾'});
const participant=(row,id)=>row.from_user===id||row.to_user===id;
const numberOrNull=value=>value==null?null:Number(value);
const online=(seen,now,ttl)=>seen!=null&&Number(seen)>now-ttl;
async function account(db,id){return db.prepare('SELECT id,username,avatar,coins,banned FROM users WHERE id=?').get(id);}
async function load(db,id){return db.prepare(SELECT_TRADE+' WHERE trades.id=?').get(id);}
async function expire(db,id,now){
 await db.prepare("UPDATE trades SET status='expired' WHERE status='pending' AND expires_at<=? AND (from_user=? OR to_user=?)").run(now,id,id);
 await db.prepare("UPDATE trades SET status='expired' WHERE status='active' AND (from_user=? OR to_user=?) AND (expires_at<=? OR EXISTS (SELECT 1 FROM live_trade_state live WHERE live.trade_id=trades.id AND (live.from_seen<=? OR live.to_seen<=?)))").run(id,id,now,now-DISCONNECT_GRACE,now-DISCONNECT_GRACE);
}
async function heartbeat(db,id,now){
 await db.prepare('INSERT OR IGNORE INTO player_presence(user_id,last_seen) VALUES (?,?)').run(id,now);
 await db.prepare('UPDATE player_presence SET last_seen=? WHERE user_id=? AND last_seen<=?').run(now,id,now-HEARTBEAT_INTERVAL);
}
async function sessionHeartbeat(db,row,id,now){
 const column=row.from_user===id?'from_seen':'to_seen';
 await db.prepare('UPDATE live_trade_state SET '+column+'=? WHERE trade_id=?').run(now,row.id);
 row[column]=now;
}
async function activeFor(db,id){return db.prepare("SELECT id FROM trades WHERE status='active' AND (from_user=? OR to_user=?) LIMIT 1").get(id,id);}
async function incomingCount(db,id,now){
 const row=await db.prepare("SELECT COUNT(*) AS n FROM trades JOIN users ON users.id=trades.from_user WHERE to_user=? AND status='pending' AND expires_at>? AND users.banned=0").get(id,now);
 return Number(row.n);
}
async function readInbox(db,user,now,fail){
 // Presence is an independent, monotonic heartbeat. It cannot change assets or
 // trade state and must not queue behind a pack opening or account-wide grant.
 try {
  await db.prepare('INSERT OR IGNORE INTO player_presence(user_id,last_seen) SELECT id,CAST(? AS BIGINT) FROM users WHERE id=? AND banned=0').run(now,user.id);
  await db.prepare('UPDATE player_presence SET last_seen=? WHERE user_id=? AND last_seen<=?').run(now,user.id,now-HEARTBEAT_INTERVAL);
 } catch(error) {if(error.code!=='23503')throw error;}
 const read=async()=>{
  const actor=await account(db,user.id);
  if(!actor||actor.banned)fail('This account cannot trade.',403);
  // Expired records are hidden immediately. Actual expiry writes remain in the
  // protected trade operations, where they serialize with confirmations.
  const rows=await db.prepare(SELECT_TRADE+` WHERE
   (trades.status='active' AND (trades.from_user=? OR trades.to_user=?) AND trades.expires_at>?
    AND (live.trade_id IS NULL OR (live.from_seen>? AND live.to_seen>?)))
   OR (trades.status='pending' AND trades.to_user=? AND sender.banned=0 AND trades.expires_at>?)
   ORDER BY CASE WHEN trades.status='active' THEN 0 ELSE 1 END,trades.created_at DESC,trades.id DESC LIMIT 6`)
   .all(user.id,user.id,now,now-DISCONNECT_GRACE,now-DISCONNECT_GRACE,user.id,now);
  const trades=rows.map(row=>snapshot(row,now));
  const friendRequests=await db.prepare("SELECT users.id,users.username,users.avatar,social_connections.created_at AS requested_at FROM social_connections JOIN users ON users.id=social_connections.requested_by WHERE (user_low=? OR user_high=?) AND requested_by<>? AND status='pending' AND users.banned=0 ORDER BY social_connections.created_at DESC,users.id LIMIT 100").all(user.id,user.id,user.id);
  return {incomingCount:await incomingCount(db,user.id,now),
   requests:trades.filter(trade=>trade.status==='pending'&&trade.to.id===user.id).slice(0,5),
   activeTrade:trades.find(trade=>trade.status==='active')||null,
   friendRequests:friendRequests.map(row=>({...publicPlayer(row),requestedAt:Number(row.requested_at)})),serverNow:now};
 };
 return db.readTransaction?db.readTransaction(read):read();
}
function snapshot(row,now){
 const sitePresence=row.status==='pending'||row.revision==null;
 return {id:row.id,mode:row.revision==null?'async':'live',
  from:publicPlayer({id:row.from_user,username:row.sender_username,avatar:row.sender_avatar}),
  to:publicPlayer({id:row.to_user,username:row.recipient_username,avatar:row.recipient_avatar}),
  offer:JSON.parse(row.offer),request:JSON.parse(row.request),status:row.status,
  createdAt:Number(row.created_at),expiresAt:Number(row.expires_at),completedAt:numberOrNull(row.completed_at),
  revision:Number(row.revision||0),fromLocked:Boolean(row.from_locked),toLocked:Boolean(row.to_locked),
  fromConfirmed:Boolean(row.from_confirmed),toConfirmed:Boolean(row.to_confirmed),reviewAt:numberOrNull(row.review_at),
  fromOnline:online(sitePresence?row.sender_presence:row.from_seen,now,sitePresence?ONLINE_TTL:SESSION_ONLINE_TTL),
  toOnline:online(sitePresence?row.recipient_presence:row.to_seen,now,sitePresence?ONLINE_TTL:SESSION_ONLINE_TTL),serverNow:now};
}
async function owned(db,id){
 const rows=await db.prepare('SELECT inventory.item_id,inventory.quantity,prefs.locked FROM inventory LEFT JOIN blook_preferences prefs ON prefs.user_id=inventory.user_id AND prefs.item_id=inventory.item_id WHERE inventory.user_id=?').all(id);
 const result=new Map(rows.map(row=>[row.item_id,Number(row.quantity)]));
 result.locked=new Set(rows.filter(row=>row.locked).map(row=>row.item_id));return result;
}
const publicInventory=(inventory,catalog)=>[...inventory].filter(([id,quantity])=>catalog.has(id)&&quantity>0).map(([id,quantity])=>({id,quantity,rarity:catalog.get(id)?.rarity||'classic',valuable:['rare','epic','legendary','mystical','op'].includes(catalog.get(id)?.rarity),...(inventory.locked?.has(id)?{locked:true}:{})}));
async function session(db,row,id,catalog,now){
 const me=await account(db,id),otherId=row.from_user===id?row.to_user:row.from_user;
 const partner=await account(db,otherId),mine=await owned(db,id),theirs=await owned(db,otherId);
 const trade=snapshot(row,now);
 return {trade,me:{id,coins:Number(me.coins),inventory:publicInventory(mine,catalog)},
  partner:{...publicPlayer(partner),online:row.from_user===otherId?trade.fromOnline:trade.toOnline,inventory:publicInventory(theirs,catalog)},serverNow:now};
}
function affordability(user,inventory,value){
 if(value.items.some(item=>inventory.locked?.has(item.id)))return 'An offered avatar is locked. Unlock it in the backpack or remove it from the offer.';
 if(!Number.isSafeInteger(Number(user.coins))||Number(user.coins)<value.coins)return 'One player no longer has enough coins. Update the offer and lock it again.';
 if(value.items.some(item=>(inventory.get(item.id)||0)<item.quantity))return 'One player no longer owns the offered avatars. Update the offer and lock it again.';
 return null;
}
async function validateExchange(db,row,catalog){
 if(await contactBlocked(db,row.from_user,row.to_user))return {error:'This contact is unavailable.',terminal:true};
 const sender=await account(db,row.from_user),recipient=await account(db,row.to_user);
 if(!sender||!recipient||sender.banned||recipient.banned)return {error:'One player is no longer available for trading.',terminal:true};
 const offer=JSON.parse(row.offer),wanted=JSON.parse(row.request);
 if(!hasValue(offer)&&!hasValue(wanted))return {error:'Add at least one avatar or some coins before locking the trade.'};
 if([...offer.items,...wanted.items].some(entry=>!catalog.has(entry.id)))return {error:'An avatar in this trade is no longer available.'};
 const a=await owned(db,sender.id),b=await owned(db,recipient.id);
 const unavailable=affordability(sender,a,offer)||affordability(recipient,b,wanted);
 if(unavailable)return {error:unavailable};
 const senderCoins=Number(sender.coins)-offer.coins+wanted.coins,recipientCoins=Number(recipient.coins)-wanted.coins+offer.coins;
 if(!Number.isSafeInteger(senderCoins)||!Number.isSafeInteger(recipientCoins)||senderCoins<0||recipientCoins<0)return {error:'The resulting coin balance is too large to store accurately.'};
 const deltas=new Map();
 for(const entry of offer.items)deltas.set(entry.id,(deltas.get(entry.id)||0)+entry.quantity);
 for(const entry of wanted.items)deltas.set(entry.id,(deltas.get(entry.id)||0)-entry.quantity);
 for(const [id,delta] of deltas)if((a.get(id)||0)-delta>2147483647||(b.get(id)||0)+delta>2147483647)return {error:'This trade would exceed the avatar quantity limit.'};
 return {sender,recipient,offer,wanted,senderCoins,recipientCoins};
}
async function resetReview(db,id){
 await db.prepare('UPDATE live_trade_state SET revision=revision+1,from_locked=0,to_locked=0,from_confirmed=0,to_confirmed=0,review_at=NULL WHERE trade_id=?').run(id);
}
async function exchangeInventory(db,from,to,offer,wanted,catalog){
 const changes=new Map();
 for(const entry of offer.items)changes.set(entry.id,(changes.get(entry.id)||0)+entry.quantity);
 for(const entry of wanted.items)changes.set(entry.id,(changes.get(entry.id)||0)-entry.quantity);
 // Apply final net changes once. When an avatar is on both sides, this avoids
 // overflowing PostgreSQL's integer during an otherwise valid exchange.
 for(const [item,delta] of changes){
  for(const [id,change] of [[from,-delta],[to,delta]]){
   if(change===0)continue;
   if(change<0)await db.prepare('UPDATE inventory SET quantity=quantity+? WHERE user_id=? AND item_id=?').run(change,id,item);
   else{
    const inserted=await db.prepare('INSERT OR IGNORE INTO inventory(user_id,item_id,quantity) VALUES (?,?,?)').run(id,item,change);
    if(!inserted.changes)await db.prepare('UPDATE inventory SET quantity=quantity+? WHERE user_id=? AND item_id=?').run(change,id,item);
   }
  }
 }
 // Earned OP is permanent, as it is for packs and sales. Styles and developer
 // permissions are private account properties and never travel with an avatar.
 for(const [id,incoming] of [[from,wanted],[to,offer]])if(incoming.items.some(entry=>catalog.get(entry.id).rarity==='op'))
  await db.prepare("UPDATE users SET earned_op=1,display_role=CASE WHEN role='admin' OR display_role IN ('admin','dev','owner') THEN display_role ELSE 'op' END WHERE id=?").run(id);
}
async function reconcileInventory(db,id,catalog){
 const empty=await db.prepare('SELECT item_id FROM inventory WHERE user_id=? AND quantity<=0').all(id);
 if(!empty.length)return;
 const retained=await db.prepare('SELECT item_id FROM inventory WHERE user_id=? AND quantity>0').all(id);
 const values=new Set(retained.map(row=>catalog.get(row.item_id)?.value));
 for(const row of empty){
  const item=catalog.get(row.item_id);
  await db.prepare('DELETE FROM inventory WHERE user_id=? AND item_id=?').run(id,row.item_id);
  if(item&&!values.has(item.value)){
   await db.prepare("UPDATE users SET avatar=CASE WHEN avatar=? THEN '👾' ELSE avatar END WHERE id=?").run(item.value,id);
   await db.prepare('DELETE FROM blook_styles WHERE user_id=? AND avatar=?').run(id,item.value);
  }
 }
}
async function commitExchange(db,row,valid,actor,catalog,now){
 const {sender,recipient,offer,wanted,senderCoins,recipientCoins}=valid;
 await exchangeInventory(db,sender.id,recipient.id,offer,wanted,catalog);
 await reconcileInventory(db,sender.id,catalog);await reconcileInventory(db,recipient.id,catalog);
 await db.prepare('UPDATE users SET coins=? WHERE id=?').run(senderCoins,sender.id);
 await db.prepare('UPDATE users SET coins=? WHERE id=?').run(recipientCoins,recipient.id);
 await db.prepare("UPDATE trades SET status='completed',completed_at=? WHERE id=?").run(now,row.id);
 await db.prepare('INSERT INTO audit(actor,action,details) VALUES (?,?,?)').run(actor,'trade completed',JSON.stringify({trade:row.id,from:row.from_user,to:row.to_user,mode:row.revision==null?'async':'live',revision:Number(row.revision||0),offer,request:wanted}));
}


/** Live invitations only open a shared session. No assets move until both players
 * lock the same revision, review it, and separately confirm while connected.
 * Offline offers remain immutable and exchange only after recipient approval.
 * Every check and transfer shares the economy's global database transaction. */
export async function handleTradeRequest({db,user,path,method,body={},query,fail,items=[],now=Date.now()}){
 const pathname=path.split('?')[0];
 if(!ROUTES.has(pathname))return null;
 if(!ROUTES.get(pathname).includes(method))fail('Method not allowed.',405);
 if(!user||!Number.isSafeInteger(user.id)||user.id<1||user.banned)fail('Sign in to trade avatars.',401);
 const catalog=new Map(items.filter(item=>item.type==='avatar'&&item.packId).map(item=>[item.id,item]));
 const params=query||new URLSearchParams(path.includes('?')?path.slice(path.indexOf('?')+1):'');
 if(pathname==='/trades/inbox'&&method==='GET')return readInbox(db,user,now,fail);
   if(pathname==='/trades/history'&&method==='GET')return (db.readTransaction||db.transaction).call(db,async()=>{
    const limit=Number(params.get('limit')||20);if(!Number.isInteger(limit)||limit<1||limit>50)fail('Invalid history page size.');
    let cursor=null;try{if(params.get('after'))cursor=JSON.parse(Buffer.from(params.get('after'),'base64url').toString());}catch{fail('Invalid history page.');}
    if(cursor&&(!Array.isArray(cursor)||cursor.length!==2||!Number.isSafeInteger(cursor[0])||!UUID.test(cursor[1]||'')))fail('Invalid history page.');
    const rows=await db.prepare(SELECT_TRADE+" WHERE (trades.from_user=? OR trades.to_user=?) AND trades.status NOT IN ('pending','active') AND NOT EXISTS (SELECT 1 FROM trade_history_hidden hidden WHERE hidden.trade_id=trades.id AND hidden.user_id=?)"+(cursor?" AND (trades.created_at<? OR (trades.created_at=? AND trades.id<?))":"")+" ORDER BY trades.created_at DESC,trades.id DESC LIMIT ?").all(user.id,user.id,user.id,...(cursor?[cursor[0],cursor[0],cursor[1]]:[]),limit+1);
    const page=rows.slice(0,limit),last=page.at(-1);return {trades:page.map(row=>snapshot(row,now)),nextCursor:rows.length>limit?Buffer.from(JSON.stringify([Number(last.created_at),last.id])).toString('base64url'):null};
   });
 const result=await db.transaction(async()=>{
  const actor=await account(db,user.id);
  if(!actor||actor.banned)fail('This account cannot trade.',403);
  await heartbeat(db,user.id,now);
  await expire(db,user.id,now);
  if(method==='GET'){
   if(pathname==='/trades/players'){
    const q=(params.get('q')||'').trim().slice(0,20);
    if(q&&!/^[a-zA-Z0-9_]+$/.test(q))fail('Search by username using letters, numbers or underscores.');
    const pattern='%'+q.toLowerCase().replace(/[!%_]/g,'!$&')+'%';
    const rows=await db.prepare("SELECT users.id,users.username,users.avatar,player_presence.last_seen FROM users LEFT JOIN player_presence ON users.id=player_presence.user_id WHERE users.id<>? AND users.banned=0 AND LOWER(users.username) LIKE ? ESCAPE '!' ORDER BY CASE WHEN LOWER(users.username)=? THEN 0 ELSE 1 END,COALESCE(player_presence.last_seen,0) DESC,users.username LIMIT 30").all(user.id,pattern,q.toLowerCase());
    const inventories=rows.length?await db.prepare('SELECT inventory.user_id,inventory.item_id,inventory.quantity,prefs.locked FROM inventory LEFT JOIN blook_preferences prefs ON prefs.user_id=inventory.user_id AND prefs.item_id=inventory.item_id WHERE inventory.user_id IN ('+rows.map(()=>'?').join(',')+') AND inventory.quantity>0').all(...rows.map(row=>row.id)):[];
    return {players:rows.map(row=>({...publicPlayer(row),online:online(row.last_seen,now,ONLINE_TTL),
     inventory:inventories.filter(entry=>entry.user_id===row.id&&catalog.has(entry.item_id)).map(entry=>({id:entry.item_id,quantity:Number(entry.quantity),...(entry.locked?{locked:true}:{})}))}))};
   }
   if(pathname==='/trades/session'){
    const id=params.get('id');
    if(typeof id!=='string'||!UUID.test(id))fail('Invalid trade session.');
    let row=await load(db,id.toLowerCase());
    if(!row||!participant(row,user.id))fail('Trade not found.',404);
    if(HISTORY_STATUSES.has(row.status)&&await db.prepare('SELECT 1 AS hidden FROM trade_history_hidden WHERE trade_id=? AND user_id=?').get(row.id,user.id))fail('Trade not found.',404);
    if(row.status==='active'){
     await sessionHeartbeat(db,row,user.id,now);
     row=await load(db,row.id);
    }
    return session(db,row,user.id,catalog,now);
   }
   const inbox=pathname==='/trades/inbox';
   const rows=inbox
    ?await db.prepare(SELECT_TRADE+" WHERE (trades.status='active' AND (trades.from_user=? OR trades.to_user=?)) OR (trades.status='pending' AND trades.to_user=? AND sender.banned=0) ORDER BY CASE WHEN trades.status='active' THEN 0 ELSE 1 END,trades.created_at DESC,trades.id DESC LIMIT 6").all(user.id,user.id,user.id)
    :await db.prepare(SELECT_TRADE+" WHERE (trades.from_user=? OR trades.to_user=?) AND NOT EXISTS (SELECT 1 FROM trade_history_hidden hidden WHERE hidden.trade_id=trades.id AND hidden.user_id=?)"+(params.get('openOnly')==='1'?" AND trades.status IN ('pending','active')":"")+" ORDER BY CASE WHEN trades.status='active' THEN 0 WHEN trades.status='pending' THEN 1 ELSE 2 END,trades.created_at DESC,trades.id DESC LIMIT 60").all(user.id,user.id,user.id);
   const trades=rows.map(row=>snapshot(row,now));
   const shared={incomingCount:await incomingCount(db,user.id,now),requests:rows.filter(row=>row.status==='pending'&&row.to_user===user.id&&!row.sender_banned).slice(0,5).map(row=>snapshot(row,now)),activeTrade:trades.find(trade=>trade.status==='active')||null,serverNow:now};
   if(inbox){
    const friendRequests=await db.prepare("SELECT users.id,users.username,users.avatar,social_connections.created_at AS requested_at FROM social_connections JOIN users ON users.id=social_connections.requested_by WHERE (user_low=? OR user_high=?) AND requested_by<>? AND status='pending' AND users.banned=0 ORDER BY social_connections.created_at DESC,users.id LIMIT 100").all(user.id,user.id,user.id);
    return {...shared,friendRequests:friendRequests.map(row=>({...publicPlayer(row),requestedAt:Number(row.requested_at)}))};
   }
   return {trades,...shared};
  }

  if(!body||typeof body!=='object'||Array.isArray(body))fail('Invalid trade request.');
  if(pathname==='/trades/history'){
   if('all' in body){
    if(body.all!==true||Object.keys(body).length!==1)fail('Choose either one history entry or all history.');
    const statuses=[...HISTORY_STATUSES];
    const where="(from_user=? OR to_user=?) AND status IN ("+statuses.map(()=>'?').join(',')+")";
    // Select across the complete history, rather than the visible 60-row page.
    // Returning all finished IDs also keeps late client responses from restoring
    // an entry that this account had already hidden before this clear.
    const rows=await db.prepare('SELECT id FROM trades WHERE '+where+' ORDER BY created_at DESC,id DESC').all(user.id,user.id,...statuses);
    const hidden=await db.prepare('INSERT OR IGNORE INTO trade_history_hidden(trade_id,user_id,created_at) SELECT id,?,? FROM trades WHERE '+where).run(user.id,now,user.id,user.id,...statuses);
    return {ok:true,deletedCount:Number(hidden.changes),deletedIds:rows.map(row=>row.id),message:'Trade history cleared.'};
   }
   if(typeof body.id!=='string'||!UUID.test(body.id))fail('Invalid trade history entry.');
   const row=await load(db,body.id.toLowerCase());
   if(!row||!participant(row,user.id))fail('Trade not found.',404);
   if(!HISTORY_STATUSES.has(row.status))fail('Only finished trades can be removed from history.',409);
   await db.prepare('INSERT OR IGNORE INTO trade_history_hidden(trade_id,user_id,created_at) VALUES (?,?,?)').run(row.id,user.id,now);
   return {ok:true,deletedId:row.id,message:'Trade removed from your history.'};
  }
  if(pathname==='/trades'){
   if(!Number.isSafeInteger(body.toUserId)||body.toUserId<1||body.toUserId===user.id)fail('Choose another player to trade with.');
   if(typeof body.requestId!=='string'||!UUID.test(body.requestId))fail('Invalid trade request ID.');
   if(body.mode!=null&&!['live','async'].includes(body.mode))fail('Choose a live invitation or an offline offer.');
   const asynchronous=body.mode==='async'||(body.mode==null&&('offer' in body||'request' in body));
   if(!asynchronous&&('offer' in body||'request' in body))fail('Send an invitation first, then add items inside the live trade.');
   const offered=asynchronous?bundle(body.offer,catalog,fail):empty();
   const wanted=asynchronous?bundle(body.request,catalog,fail):empty();
   if(asynchronous&&!hasValue(offered)&&!hasValue(wanted))fail('Add at least one avatar or some coins to the offline offer.');
   if(await contactBlocked(db,user.id,body.toUserId))fail('This contact is unavailable.',403);
   const offerText=JSON.stringify(offered),requestText=JSON.stringify(wanted);
   const requestId=body.requestId.toLowerCase();
   const receipt=await db.prepare('SELECT id,to_user FROM trades WHERE from_user=? AND request_id=?').get(user.id,requestId);
   if(receipt){
    if(receipt.to_user!==body.toUserId)fail('This request ID belongs to a different trade.',409);
    const existing=await load(db,receipt.id);
    if((existing.revision==null)!==asynchronous||(asynchronous&&(existing.offer!==offerText||existing.request!==requestText)))fail('This request ID belongs to a different trade.',409);
    return {trade:snapshot(existing,now),replayed:true,message:'Previous request confirmed. No second trade request was sent.',serverNow:now};
   }
   const recipient=await account(db,body.toUserId);
   if(!recipient||recipient.banned)fail('That player is unavailable for trading.',404);
   await expire(db,recipient.id,now);
   const presence=await db.prepare('SELECT last_seen FROM player_presence WHERE user_id=?').get(recipient.id);
   if(!asynchronous&&!online(presence?.last_seen,now,ONLINE_TTL))fail('That player is offline. Send an offline offer, or invite them when they are online.',409);
   for(const id of [user.id,recipient.id]){
    if(!asynchronous&&await activeFor(db,id))fail('One player is already in a live trade. Finish or cancel it first.',409);
    const count=await db.prepare("SELECT COUNT(*) AS n FROM trades WHERE status='pending' AND (from_user=? OR to_user=?)").get(id,id);
    if(Number(count.n)>=20)fail('One player already has 20 pending trade requests. Finish or cancel some first.',429);
   }
   if(asynchronous){
    const valid=await validateExchange(db,{from_user:user.id,to_user:recipient.id,offer:offerText,request:requestText},catalog);
    if(valid.error)fail(valid.error,409);
   }
   const id=randomUUID();
   await db.prepare('INSERT INTO trades(id,request_id,from_user,to_user,offer,request,status,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?)').run(id,requestId,user.id,recipient.id,offerText,requestText,'pending',now,now+(asynchronous?ASYNC_TTL:REQUEST_TTL));
   if(!asynchronous)await db.prepare('INSERT INTO live_trade_state(trade_id,from_seen,to_seen) VALUES (?,?,?)').run(id,now,now);
   return {trade:snapshot(await load(db,id),now),message:asynchronous?'Offline offer sent. Nothing moves until the other player reviews and accepts it.':'Live trade invitation sent. Your items and coins stay in your backpack.',serverNow:now};
  }

  if(typeof body.id!=='string'||!UUID.test(body.id)||!['accept','decline','cancel','offer','lock','unlock','confirm'].includes(body.action))fail('Invalid trade action.');
  let row=await load(db,body.id.toLowerCase());
  if(!row||!participant(row,user.id))fail('Trade not found.',404);
  const action=body.action,isFrom=row.from_user===user.id,side=isFrom?'from':'to';
  if((action==='accept'||action==='decline')&&isFrom)fail('Only the invited player can answer this invitation.',403);
  if(action==='cancel'||action==='decline'){
   const status=action==='cancel'?'cancelled':'declined';
   if(row.status===status)return {...await session(db,row,user.id,catalog,now),replayed:true,message:'This action was already completed.'};
   if(row.status!=='pending'&&!(action==='cancel'&&row.status==='active'))fail('This trade is already '+row.status+'.',409);
   await db.prepare('UPDATE trades SET status=? WHERE id=?').run(status,row.id);
   return {...await session(db,await load(db,row.id),user.id,catalog,now),message:action==='cancel'?'Trade cancelled. No items or coins were transferred.':'Trade invitation declined.'};
  }
  if(action==='accept'){
   if(row.revision==null){
    if(row.status==='completed')return {...await session(db,row,user.id,catalog,now),replayed:true,message:'This offer was already completed. Nothing was transferred twice.'};
    if(row.status!=='pending')return {error:'This offer is already '+row.status+'. Send a new request.',status:409};
    const valid=await validateExchange(db,row,catalog);
    if(valid.error){await db.prepare("UPDATE trades SET status='unavailable' WHERE id=?").run(row.id);return {error:valid.error,status:409};}
    await commitExchange(db,row,valid,user.id,catalog,now);
    return {...await session(db,await load(db,row.id),user.id,catalog,now),message:'Trade complete. Both inventories and coin balances have been updated.'};
   }
   if(row.status==='active')return {...await session(db,row,user.id,catalog,now),replayed:true,message:'The live trade is already open.'};
   if(row.status!=='pending')return {error:'This invitation is already '+row.status+'. Send a new request.',status:409};
   const sender=await account(db,row.from_user);
   if(!sender||sender.banned){await db.prepare("UPDATE trades SET status='unavailable' WHERE id=?").run(row.id);return {error:'That player is unavailable for trading.',status:409};}
   await expire(db,row.from_user,now);
   const presence=await db.prepare('SELECT last_seen FROM player_presence WHERE user_id=?').get(row.from_user);
   if(!online(presence?.last_seen,now,ONLINE_TTL))fail('That player is offline. Wait for them to return or send a new invitation.',409);
   for(const id of [row.from_user,row.to_user])if(await activeFor(db,id))fail('One player is already in a live trade. Finish or cancel it first.',409);
   await db.prepare("UPDATE trades SET status='active',expires_at=? WHERE id=?").run(now+ACTIVE_TTL,row.id);
   await db.prepare('UPDATE live_trade_state SET from_seen=?,to_seen=? WHERE trade_id=?').run(now,now,row.id);
   return {...await session(db,await load(db,row.id),user.id,catalog,now),message:'Live trade opened. Add your items, then both lock and confirm.'};
  }
  if(row.revision==null)fail('Offline offers are fixed. Accept, decline or cancel this offer.',409);
  if(!Number.isSafeInteger(body.revision)||body.revision<0)fail('Refresh this trade before changing or confirming it.',409);
  if(row.status==='completed'&&action==='confirm'&&body.revision===Number(row.revision))return {...await session(db,row,user.id,catalog,now),replayed:true,message:'Trade already completed. Nothing was transferred twice.'};
  if(row.status!=='active')return {error:'This trade is already '+row.status+'.',status:409};
  if(Number(row.revision)!==body.revision)fail('The trade changed. Review the latest offers before continuing.',409);
  await sessionHeartbeat(db,row,user.id,now);
  if(action==='offer'){
   const value=bundle(body.offer,catalog,fail);
   const unavailable=affordability(actor,await owned(db,user.id),value);
   if(unavailable)fail(unavailable,409);
   await db.prepare('UPDATE trades SET '+(isFrom?'offer':'request')+'=? WHERE id=?').run(JSON.stringify(value),row.id);
   await resetReview(db,row.id);
  }else if(action==='unlock'){
   await resetReview(db,row.id);
  }else if(action==='lock'){
   const valid=await validateExchange(db,row,catalog);
   if(valid.error)fail(valid.error,409);
   await db.prepare('UPDATE live_trade_state SET '+side+'_locked=1 WHERE trade_id=?').run(row.id);
   row=await load(db,row.id);
   if(row.from_locked&&row.to_locked&&row.review_at==null)await db.prepare('UPDATE live_trade_state SET review_at=? WHERE trade_id=?').run(now+REVIEW_DELAY,row.id);
  }else if(action==='confirm'){
   if(!row.from_locked||!row.to_locked||row.review_at==null)fail('Both players must lock their offers before confirming.',409);
   if(now<Number(row.review_at))fail('Take a moment to review both offers before confirming.',409);
   if(!online(row.from_seen,now,SESSION_ONLINE_TTL)||!online(row.to_seen,now,SESSION_ONLINE_TTL))fail('Both players must be connected to the live trade before confirming.',409);
   const valid=await validateExchange(db,row,catalog);
   if(valid.error){
    await resetReview(db,row.id);
    if(valid.terminal)await db.prepare("UPDATE trades SET status='unavailable' WHERE id=?").run(row.id);
    return {error:valid.error,status:409};
   }
   const ownConfirmed=isFrom?row.from_confirmed:row.to_confirmed;
   const otherConfirmed=isFrom?row.to_confirmed:row.from_confirmed;
   if(!ownConfirmed)await db.prepare('UPDATE live_trade_state SET '+side+'_confirmed=1 WHERE trade_id=?').run(row.id);
   if(otherConfirmed){
    await commitExchange(db,row,valid,user.id,catalog,now);
   }
  }
  const updated=await load(db,row.id);
  return {...await session(db,updated,user.id,catalog,now),message:updated.status==='completed'?'Trade complete. Both inventories and coin balances have been updated.':action==='offer'?'Offer updated. Both players must lock the new offer.':action==='unlock'?'Trade unlocked. Both players must review and lock again.':action==='lock'?'Your offer is locked.':'You confirmed this trade. Waiting for the other player.'};
 });
 // Commit expiry or invalidated confirmations before returning the conflict.
 if(result.error)fail(result.error,result.status);
 return result;
}
