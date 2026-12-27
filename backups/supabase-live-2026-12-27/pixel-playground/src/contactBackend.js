import {checkChatSpam} from './socialFeatures.js';
import {randomUUID,createHash} from 'node:crypto';
import {SOCIAL_DEFAULTS,socialPreferences,contactBlocked,canChat} from './socialFeatures.js';
const PAIR=(a,b)=>[Math.min(a,b),Math.max(a,b)];
export async function handleContactRequest({db,user,path,method,body={},fail,now=Date.now()}){
 if(!['/social/preferences','/social/controls','/message-requests'].includes(path))return null;
 if(!user)fail('Sign in first.',401);
 if(path==='/social/preferences'?!['GET','PATCH'].includes(method):path==='/social/controls'?!['GET','PATCH'].includes(method):!['GET','POST','PATCH'].includes(method))fail('Method not allowed.',405);
 return db.transaction(async()=>{
  const actor=await db.prepare('SELECT id,banned,social_preferences FROM users WHERE id=?').get(user.id);
  if(!actor||actor.banned)fail('This account is unavailable.',403);
  if(path==='/social/preferences'){
   const current=socialPreferences(actor.social_preferences);
   if(method==='GET')return {preferences:current};
   if(!body||typeof body!=='object'||Array.isArray(body)||!Object.keys(body).length||Object.entries(body).some(([key,value])=>!Object.hasOwn(SOCIAL_DEFAULTS,key)||typeof value!=='boolean'))fail('Choose valid privacy and notification settings.');
   const preferences={...current,...body};await db.prepare('UPDATE users SET social_preferences=? WHERE id=?').run(JSON.stringify(preferences),user.id);return {preferences};
  }
  if(path==='/social/controls'){
   if(method==='GET')return {controls:await db.prepare('SELECT target_id AS id,users.username,blocked,muted FROM contact_controls JOIN users ON users.id=target_id WHERE owner_id=? AND (blocked=1 OR muted=1) ORDER BY users.username').all(user.id)};
   if(!body||Object.keys(body).some(key=>!['userId','blocked','muted'].includes(key))||!Number.isSafeInteger(body.userId)||body.userId<1||body.userId===user.id||!['blocked','muted'].some(key=>Object.hasOwn(body,key))||['blocked','muted'].some(key=>Object.hasOwn(body,key)&&typeof body[key]!=='boolean'))fail('Choose a valid player and contact control.');
   if(!await db.prepare('SELECT id FROM users WHERE id=?').get(body.userId))fail('Player not found.',404);
   await db.prepare('INSERT OR IGNORE INTO contact_controls(owner_id,target_id) VALUES (?,?)').run(user.id,body.userId);
   for(const key of ['blocked','muted'])if(Object.hasOwn(body,key))await db.prepare('UPDATE contact_controls SET '+key+'=? WHERE owner_id=? AND target_id=?').run(body[key]?1:0,user.id,body.userId);
   if(body.blocked){
    const [low,high]=PAIR(user.id,body.userId);
    await db.prepare("DELETE FROM social_connections WHERE user_low=? AND user_high=? AND status='pending'").run(low,high);
    await db.prepare("UPDATE chat_requests SET status='cancelled',note='',updated_at=? WHERE user_low=? AND user_high=? AND status IN ('pending','accepted')").run(now,low,high);
    await db.prepare("UPDATE trades SET status='cancelled' WHERE (from_user=? AND to_user=? OR from_user=? AND to_user=?) AND status IN ('pending','active')").run(user.id,body.userId,body.userId,user.id);
   }
   return {control:await db.prepare('SELECT blocked,muted FROM contact_controls WHERE owner_id=? AND target_id=?').get(user.id,body.userId)};
  }
  // Retain decisions for retry safety, but expire pending requests and their notes.
  await db.prepare("UPDATE chat_requests SET status='declined',note='',updated_at=? WHERE id IN (SELECT id FROM chat_requests WHERE status='pending' AND created_at<=? LIMIT 500)").run(now,now-14*86400000);
  if(method==='GET'){
   const rows=await db.prepare(`SELECT chat_requests.id,requester_id,note,status,created_at,users.id AS peer_id,users.username,users.avatar FROM chat_requests JOIN users ON users.id=CASE WHEN user_low=? THEN user_high ELSE user_low END WHERE (user_low=? OR user_high=?) AND status='pending' AND created_at>? AND users.banned=0 AND NOT EXISTS(SELECT 1 FROM contact_controls WHERE ((owner_id=? AND target_id=users.id) OR (target_id=? AND owner_id=users.id)) AND blocked=1) ORDER BY created_at DESC LIMIT 100`).all(user.id,user.id,user.id,now-14*86400000,user.id,user.id);
   const visible=[];for(const row of rows)visible.push({id:row.id,player:{id:row.peer_id,username:row.username,avatar:row.avatar},note:row.note,createdAt:Number(row.created_at),incoming:row.requester_id!==user.id});
   return {requests:visible};
  }
  if(!body||typeof body!=='object'||Array.isArray(body))fail('Invalid message request.');
  if(method==='PATCH'){
   if(Object.keys(body).some(key=>!['id','action'].includes(key))||typeof body.id!=='string'||!['accept','decline','cancel'].includes(body.action))fail('Choose a valid request action.');
   const row=await db.prepare('SELECT * FROM chat_requests WHERE id=? AND (user_low=? OR user_high=?)').get(body.id,user.id,user.id);
   if(!row)fail('Message request not found.',404);
   if(row.status==='pending'&&row.created_at<=now-14*86400000)fail('This request has expired.',409);
   if((body.action==='cancel')!==(row.requester_id===user.id))fail('You cannot perform this request action.',403);
   const next={accept:'accepted',decline:'declined',cancel:'cancelled'}[body.action];
   if(row.status!==next&&row.status!=='pending')fail('This request has already been answered.',409);
   const peer=row.user_low===user.id?row.user_high:row.user_low;
   if(await contactBlocked(db,user.id,peer)||!await db.prepare('SELECT id FROM users WHERE id=? AND banned=0').get(peer))fail('This contact is unavailable.',403);
   await db.prepare('UPDATE chat_requests SET status=?,note=?,updated_at=? WHERE id=?').run(next,'',now,row.id);return {ok:true,status:next,userId:peer};
  }
  if(Object.keys(body).some(key=>!['userId','note','requestId'].includes(key))||!Number.isSafeInteger(body.userId)||body.userId<1||body.userId===user.id||typeof body.note!=='string'||body.note.trim().length<1||body.note.length>300||/[\u0000-\u001f\u007f]/.test(body.note)||typeof body.requestId!=='string'||!/^[A-Za-z0-9_-]{8,80}$/.test(body.requestId))fail('Add a short message request of 1–300 characters.');
  const peer=await db.prepare('SELECT id,banned,social_preferences FROM users WHERE id=?').get(body.userId);
  if(!peer||peer.banned||await contactBlocked(db,user.id,body.userId))fail('This contact is unavailable.',403);
  const previous=await db.prepare('SELECT * FROM chat_requests WHERE requester_id=? AND request_id=?').get(user.id,body.requestId);
  if(previous){if(![previous.user_low,previous.user_high].includes(body.userId)||previous.note_hash!==createHash('sha256').update(body.note.trim()).digest('hex'))fail('This request ID was already used.',409);return {id:previous.id,status:previous.status};}
  if(!socialPreferences(peer.social_preferences).messageRequests)fail('This player only accepts messages from friends.',403);
  if(await canChat(db,user.id,peer.id))return {status:'accepted',userId:peer.id};
  const [low,high]=PAIR(user.id,peer.id),existing=await db.prepare("SELECT id FROM chat_requests WHERE user_low=? AND user_high=? AND status='pending'").get(low,high);
  if(existing)fail('A message request is already pending.',409);
  const recent=await db.prepare('SELECT COUNT(*) AS n FROM chat_requests WHERE requester_id=? AND created_at>?').get(user.id,now-86400000);
  if(Number(recent.n)>=10)fail('You can send up to ten message requests per day.',429);
  const queued=await db.prepare("SELECT COUNT(*) AS n FROM chat_requests WHERE (user_low=? OR user_high=?) AND requester_id<>? AND status='pending' AND created_at>?").get(peer.id,peer.id,peer.id,now-14*86400000);
  if(Number(queued.n)>=100)fail('This player has too many pending message requests.',429);
  if(body.note.trim())await checkChatSpam(db,{userId:user.id,content:body.note.trim(),channel:'request-note',requestId:body.requestId,now},fail);
  const id=randomUUID();await db.prepare("INSERT INTO chat_requests(id,user_low,user_high,requester_id,request_id,note,note_hash,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,'pending',?,?)").run(id,low,high,user.id,body.requestId,body.note.trim(),createHash('sha256').update(body.note.trim()).digest('hex'),now,now);return {id,status:'pending'};
 });
}
