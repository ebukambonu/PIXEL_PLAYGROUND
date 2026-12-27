import {randomUUID} from 'node:crypto';
import {checkChatSpam,contactBlocked} from './socialFeatures.js';
import {previousUtcDay} from './dailyStreak.js';
export const GROUP_CHAT_SCHEMA=`
CREATE TABLE IF NOT EXISTS friend_group_details(group_id TEXT PRIMARY KEY REFERENCES friend_groups(id),description TEXT NOT NULL DEFAULT '',allow_invites INTEGER NOT NULL DEFAULT 0,icon TEXT NOT NULL DEFAULT '💬');
CREATE TABLE IF NOT EXISTS friend_group_preferences(group_id TEXT REFERENCES friend_groups(id),user_id INTEGER REFERENCES users(id),muted INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(group_id,user_id));
CREATE TABLE IF NOT EXISTS friend_group_message_meta(message_id TEXT PRIMARY KEY REFERENCES friend_group_messages(id),reply_to TEXT REFERENCES friend_group_messages(id),edited_at BIGINT NOT NULL DEFAULT 0,pinned INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS friend_group_reactions(message_id TEXT REFERENCES friend_group_messages(id),user_id INTEGER REFERENCES users(id),emoji TEXT NOT NULL,PRIMARY KEY(message_id,user_id));
CREATE TABLE IF NOT EXISTS friend_group_typing(group_id TEXT REFERENCES friend_groups(id),user_id INTEGER REFERENCES users(id),expires_at BIGINT NOT NULL,PRIMARY KEY(group_id,user_id));`;
const UUID=/^[a-f0-9-]{36}$/;
export async function deleteFriendGroup(db,id){
 await db.prepare('UPDATE friend_group_message_meta SET reply_to=NULL WHERE reply_to IN (SELECT id FROM friend_group_messages WHERE group_id=?)').run(id);
 await db.prepare('DELETE FROM friend_group_reactions WHERE message_id IN (SELECT id FROM friend_group_messages WHERE group_id=?)').run(id);
 await db.prepare('DELETE FROM friend_group_message_meta WHERE message_id IN (SELECT id FROM friend_group_messages WHERE group_id=?)').run(id);
 for(const table of ['friend_group_typing','friend_group_messages','friend_group_preferences','friend_group_details','friend_group_members'])await db.prepare('DELETE FROM '+table+' WHERE group_id=?').run(id);
 await db.prepare('DELETE FROM friend_groups WHERE id=?').run(id);
}
export async function handleGroupChat({db,user,path,method,body={},query,fail,rate,now=Date.now()}){
 if(!user)fail('Sign in first.',401);
 if(!['GET','POST','PATCH','DELETE'].includes(method))fail('Method not allowed.',405);
 if(!body||typeof body!=='object'||Array.isArray(body))fail('Invalid group action.');
 const text=(value,max)=>typeof value==='string'&&value.trim()&&value.trim().length<=max?value.trim():fail('Enter valid text.');
 if(method!=='GET'){const category=path==='/groups/typing'?'typing':path==='/groups/membership'&&body.action==='read'?'read':'write';await rate('groups:'+category+':'+user.id,category==='read'?120:category==='typing'?30:60,60000);}
 const transaction=method==='GET'&&db.readTransaction?db.readTransaction.bind(db):db.transaction.bind(db);
 return transaction(async()=>{
  if(method!=='GET'){await db.prepare('UPDATE friend_group_message_meta SET reply_to=NULL WHERE reply_to IN (SELECT id FROM friend_group_messages WHERE created_at<? LIMIT 500)').run(now-14*86400000);for(const table of ['friend_group_reactions','friend_group_message_meta'])await db.prepare('DELETE FROM '+table+' WHERE message_id IN (SELECT id FROM friend_group_messages WHERE created_at<? LIMIT 500)').run(now-14*86400000);await db.prepare('DELETE FROM friend_group_messages WHERE id IN (SELECT id FROM friend_group_messages WHERE created_at<? LIMIT 500)').run(now-14*86400000);await db.prepare('DELETE FROM friend_group_typing WHERE expires_at<?').run(now);}
  async function invitees(ids,groupId){
   if(!Array.isArray(ids)||!ids.length||ids.length>19||new Set(ids).size!==ids.length||ids.some(id=>!Number.isSafeInteger(id)||id===user.id))fail('Choose 1–19 friends.');
   const current=groupId?await db.prepare("SELECT user_id FROM friend_group_members WHERE group_id=? AND status IN ('active','invited')").all(groupId):[{user_id:user.id}];
   for(const target of ids){const banned=groupId&&await db.prepare("SELECT 1 FROM friend_group_members WHERE group_id=? AND user_id=? AND status='banned'").get(groupId,target);if(banned)fail('Unban this member before inviting them again.',403);}
   const additions=ids.filter(id=>!current.some(m=>m.user_id===id));if(current.length+additions.length>20)fail('Groups can have up to 20 members, including pending invitations.');
   for(const id of additions){
    const friend=await db.prepare("SELECT 1 FROM social_connections JOIN users ON users.id=? WHERE user_low=? AND user_high=? AND status='accepted' AND users.banned=0").get(id,Math.min(id,user.id),Math.max(id,user.id));
    if(!friend||await contactBlocked(db,id,user.id))fail('Invite accepted friends only.',403);
    const count=await db.prepare("SELECT COUNT(*) AS count FROM friend_group_members WHERE user_id=? AND status IN ('active','invited')").get(id);if(count.count>=30)fail('A friend has reached their group limit.');
   }
   return additions;
  }
  if(path==='/groups'&&method==='GET'){
   const groups=await db.prepare(`SELECT friend_groups.*,friend_group_members.status,COALESCE(prefs.muted,0) AS muted,COALESCE(details.description,'') AS description,COALESCE(details.icon,'💬') AS icon,
    (SELECT COUNT(*) FROM friend_group_members AS peers WHERE peers.group_id=friend_groups.id AND peers.status='active') AS member_count,
    (SELECT COUNT(*) FROM friend_group_messages WHERE group_id=friend_groups.id AND created_at>friend_group_members.read_at AND sender_id<>? AND content<>'' AND NOT EXISTS(SELECT 1 FROM contact_controls WHERE ((owner_id=? AND target_id=sender_id) OR (target_id=? AND owner_id=sender_id)) AND blocked=1)) AS unread
    FROM friend_groups JOIN friend_group_members ON friend_groups.id=friend_group_members.group_id LEFT JOIN friend_group_preferences prefs ON prefs.group_id=friend_groups.id AND prefs.user_id=? LEFT JOIN friend_group_details details ON details.group_id=friend_groups.id WHERE friend_group_members.user_id=? AND status IN ('active','invited') ORDER BY friend_groups.created_at DESC LIMIT 50`).all(user.id,user.id,user.id,user.id,user.id);
   return {groups:groups.map(g=>({...g,muted:!!g.muted})),notificationUnread:groups.filter(g=>!g.muted).reduce((sum,g)=>sum+Number(g.unread),0)};
  }
  if(path==='/groups'&&method==='POST'){
   const name=text(body.name,40),id=body.requestId||randomUUID();if(!UUID.test(id))fail('Invalid group request.');
   const previous=await db.prepare('SELECT id,owner_id,name FROM friend_groups WHERE id=?').get(id);if(previous){if(previous.owner_id!==user.id||previous.name!==name)fail('Group request already used.',409);return {id,replayed:true};}
   const total=await db.prepare("SELECT COUNT(*) AS count FROM friend_group_members WHERE user_id=? AND status IN ('active','invited')").get(user.id);if(total.count>=30)fail('You can join up to 30 groups.');
   const members=await invitees(body.members);await db.prepare('INSERT INTO friend_groups(id,name,owner_id,created_at) VALUES (?,?,?,?)').run(id,name,user.id,now);
   for(const member of [user.id,...members])await db.prepare('INSERT INTO friend_group_members(group_id,user_id,status,read_at) VALUES (?,?,?,?)').run(id,member,member===user.id?'active':'invited',now);
   return {id};
  }
  const id=body.groupId||query.get('groupId'),membership=await db.prepare('SELECT * FROM friend_group_members WHERE group_id=? AND user_id=?').get(id,user.id);
  if(!membership||!['active','invited'].includes(membership.status))fail('Group not found.',404);
  const group=await db.prepare('SELECT * FROM friend_groups WHERE id=?').get(id);if(!group)fail('Group not found.',404);
  const owner=group.owner_id===user.id;
  const requireOwner=()=>{if(!owner||membership.status!=='active')fail('Only the group owner can do this.',403);};
  if(path==='/groups/membership'&&method==='PATCH'){
   if(!['accept','leave','read','mute'].includes(body.action))fail('Invalid group action.');
   if(['read','mute'].includes(body.action)&&membership.status!=='active')fail('Join the group first.',403);
   if(body.action==='accept'){
    if(group.owner_id&&await contactBlocked(db,user.id,group.owner_id))fail('This invitation is unavailable.',403);
    if(membership.status==='invited'){await db.prepare("UPDATE friend_group_members SET status='active',read_at=? WHERE group_id=? AND user_id=?").run(now,id,user.id);const ownerActive=group.owner_id&&await db.prepare("SELECT 1 FROM friend_group_members WHERE group_id=? AND user_id=? AND status='active'").get(id,group.owner_id);if(!ownerActive)await db.prepare('UPDATE friend_groups SET owner_id=? WHERE id=?').run(user.id,id);}
   }else if(body.action==='mute'){
    if(typeof body.muted!=='boolean')fail('Choose a valid mute setting.');
    await db.prepare('INSERT OR IGNORE INTO friend_group_preferences(group_id,user_id) VALUES (?,?)').run(id,user.id);
    await db.prepare('UPDATE friend_group_preferences SET muted=? WHERE group_id=? AND user_id=?').run(body.muted?1:0,id,user.id);
   }else if(body.action==='read'){
    const through=Number(body.throughAt);if(!Number.isSafeInteger(through)||through<0)fail('Invalid message receipt.');
    const readAt=Math.max(Number(membership.read_at),Math.min(now,through));if(readAt>Number(membership.read_at))await db.prepare('UPDATE friend_group_members SET read_at=? WHERE group_id=? AND user_id=?').run(readAt,id,user.id);
   }else{
    if(owner){const next=await db.prepare("SELECT user_id FROM friend_group_members JOIN users ON users.id=user_id WHERE group_id=? AND user_id<>? AND status='active' AND users.banned=0 ORDER BY user_id LIMIT 1").get(id,user.id);if(!next){await deleteFriendGroup(db,id);return {ok:true,deleted:true};}await db.prepare('UPDATE friend_groups SET owner_id=? WHERE id=?').run(next.user_id,id);}
    await db.prepare("UPDATE friend_group_members SET status='left' WHERE group_id=? AND user_id=?").run(id,user.id);
   }
   return {ok:true};
  }
  if(membership.status!=='active')fail('Accept your group invitation first.',403);
  if(path==='/groups/settings'&&method==='GET'){
   const details=await db.prepare('SELECT description,allow_invites,icon FROM friend_group_details WHERE group_id=?').get(id);
   const members=await db.prepare("SELECT users.id,users.username,friend_group_members.status FROM friend_group_members JOIN users ON users.id=user_id WHERE group_id=? AND status IN ('active','invited','banned') ORDER BY users.username").all(id);
   return {group:{...group,description:details?.description||'',allowInvites:!!details?.allow_invites,icon:details?.icon||'💬'},members:owner?members:members.filter(m=>m.status==='active')};
  }
  if(path==='/groups/settings'&&method==='PATCH'){
   requireOwner();if(Object.keys(body).some(k=>!['groupId','name','description','allowInvites','icon'].includes(k)))fail('Invalid group settings.');
   if(body.name!==undefined)await db.prepare('UPDATE friend_groups SET name=? WHERE id=?').run(text(body.name,40),id);
   if(body.description!==undefined&&(typeof body.description!=='string'||body.description.length>200))fail('Descriptions can have up to 200 characters.');
   if(body.allowInvites!==undefined&&typeof body.allowInvites!=='boolean')fail('Choose a valid invite setting.');
   await db.prepare('INSERT OR IGNORE INTO friend_group_details(group_id) VALUES (?)').run(id);
   if(body.icon!==undefined){if(!['💬','🎮','🎃','🏆','⭐','💎','🌈','🚀'].includes(body.icon))fail('Choose a valid group icon.');await db.prepare('UPDATE friend_group_details SET icon=? WHERE group_id=?').run(body.icon,id);}
   if(body.description!==undefined)await db.prepare('UPDATE friend_group_details SET description=? WHERE group_id=?').run(body.description.trim(),id);
   if(body.allowInvites!==undefined)await db.prepare('UPDATE friend_group_details SET allow_invites=? WHERE group_id=?').run(body.allowInvites?1:0,id);
   return {ok:true};
  }
  if(path==='/groups/invitations'&&method==='POST'){
   const details=await db.prepare('SELECT allow_invites FROM friend_group_details WHERE group_id=?').get(id);if(!owner&&!details?.allow_invites)fail('Only the owner can invite friends to this group.',403);
   const additions=await invitees(body.members,id);
   for(const target of additions){if(group.owner_id&&await contactBlocked(db,target,group.owner_id))fail('This invitation is unavailable.',403);await db.prepare('INSERT OR IGNORE INTO friend_group_members(group_id,user_id,status,read_at) VALUES (?,?,?,?)').run(id,target,'invited',now);await db.prepare("UPDATE friend_group_members SET status='invited',read_at=? WHERE group_id=? AND user_id=?").run(now,id,target);}
   return {ok:true,invited:additions.length};
  }
  if(path==='/groups/members'&&method==='PATCH'){
   requireOwner();if(!['remove','transfer','ban','unban'].includes(body.action)||!Number.isSafeInteger(body.userId)||body.userId===user.id)fail('Choose another group member.');
   const target=await db.prepare('SELECT status FROM friend_group_members WHERE group_id=? AND user_id=?').get(id,body.userId);if(!target||!['active','invited','banned'].includes(target.status))fail('Member not found.',404);
   if(body.action==='transfer'){if(target.status!=='active'||!(await db.prepare('SELECT id FROM users WHERE id=? AND banned=0').get(body.userId)))fail('Choose an active member.');await db.prepare('UPDATE friend_groups SET owner_id=? WHERE id=?').run(body.userId,id);}
   else if(body.action==='ban')await db.prepare("UPDATE friend_group_members SET status='banned' WHERE group_id=? AND user_id=?").run(id,body.userId);
   else if(body.action==='unban'){if(target.status!=='banned')fail('This member is not banned.');await db.prepare("UPDATE friend_group_members SET status='left' WHERE group_id=? AND user_id=?").run(id,body.userId);}
   else await db.prepare("UPDATE friend_group_members SET status='removed' WHERE group_id=? AND user_id=?").run(id,body.userId);
   return {ok:true};
  }
  if(path==='/groups'&&method==='DELETE'){requireOwner();await deleteFriendGroup(db,id);return {ok:true,deleted:true};}
  if(path==='/groups/typing'&&method==='PATCH'){if(typeof body.typing!=='boolean')fail('Invalid typing state.');await db.prepare('INSERT OR IGNORE INTO friend_group_typing(group_id,user_id,expires_at) VALUES (?,?,?)').run(id,user.id,now+6000);await db.prepare('UPDATE friend_group_typing SET expires_at=? WHERE group_id=? AND user_id=?').run(body.typing===false?0:now+6000,id,user.id);return {ok:true};}
  if(path==='/groups/messages'){
   if(method==='GET'){
    const before=Number(query.get('before'))||now+1,beforeId=query.get('beforeId')||'~',search=(query.get('q')||'').trim().slice(0,100),args=[id,before,before,beforeId,now-14*86400000,user.id,user.id];
    if(search)args.push('%'+search.replace(/[!%_]/g,'!$&')+'%');
    const rows=await db.prepare(`SELECT friend_group_messages.*,users.username,streak.current_streak AS login_streak,streak.last_day AS streak_day,meta.reply_to,meta.edited_at,meta.pinned FROM friend_group_messages JOIN users ON users.id=sender_id LEFT JOIN daily_login_streaks streak ON streak.user_id=sender_id LEFT JOIN friend_group_message_meta meta ON meta.message_id=friend_group_messages.id WHERE group_id=? AND content<>'' AND (created_at<? OR (created_at=? AND friend_group_messages.id<?)) AND friend_group_messages.created_at>=? AND NOT EXISTS(SELECT 1 FROM contact_controls WHERE ((owner_id=? AND target_id=sender_id) OR (target_id=? AND owner_id=sender_id)) AND blocked=1) ${search?"AND LOWER(content) LIKE LOWER(?) ESCAPE '!'":''} ORDER BY created_at DESC,friend_group_messages.id DESC LIMIT 51`).all(...args);
    const members=await db.prepare("SELECT users.id,users.username,read_at FROM friend_group_members JOIN users ON users.id=user_id WHERE group_id=? AND status='active' ORDER BY users.username").all(id);
    const pinned=await db.prepare("SELECT friend_group_messages.*,users.username FROM friend_group_messages JOIN users ON users.id=sender_id JOIN friend_group_message_meta meta ON meta.message_id=friend_group_messages.id WHERE group_id=? AND pinned=1 AND content<>'' AND friend_group_messages.created_at>=? AND NOT EXISTS(SELECT 1 FROM contact_controls WHERE ((owner_id=? AND target_id=sender_id) OR (target_id=? AND owner_id=sender_id)) AND blocked=1) ORDER BY friend_group_messages.created_at DESC LIMIT 3").all(id,now-14*86400000,user.id,user.id);
    const today=new Date(now).toISOString().slice(0,10),yesterday=previousUtcDay(today),messages=rows.slice(0,50).reverse().map(({login_streak,streak_day,...m})=>({...m,loginStreak:streak_day===today||streak_day===yesterday?Number(login_streak||0):0})),ids=messages.map(m=>m.id);
    if(ids.length){
     const reactions=await db.prepare('SELECT message_id,emoji,COUNT(*) AS count,MAX(CASE WHEN user_id=? THEN 1 ELSE 0 END) AS own FROM friend_group_reactions WHERE message_id IN ('+ids.map(()=>'?').join(',')+") AND NOT EXISTS(SELECT 1 FROM contact_controls WHERE ((owner_id=? AND target_id=user_id) OR (target_id=? AND owner_id=user_id)) AND blocked=1) GROUP BY message_id,emoji").all(user.id,...ids,user.id,user.id);
     const replies=messages.map(m=>m.reply_to).filter(Boolean);let parents=[];
     if(replies.length)parents=await db.prepare("SELECT friend_group_messages.id,content,users.username FROM friend_group_messages JOIN users ON users.id=sender_id WHERE group_id=? AND friend_group_messages.id IN ("+replies.map(()=>'?').join(',')+") AND content<>'' AND friend_group_messages.created_at>=? AND NOT EXISTS(SELECT 1 FROM contact_controls WHERE ((owner_id=? AND target_id=sender_id) OR (target_id=? AND owner_id=sender_id)) AND blocked=1)").all(id,...replies,now-14*86400000,user.id,user.id);
     for(const m of messages){m.reactions=reactions.filter(r=>r.message_id===m.id).map(r=>({emoji:r.emoji,count:Number(r.count),own:!!r.own}));if(m.reply_to){const parent=parents.find(p=>p.id===m.reply_to);m.reply=parent?{id:parent.id,content:parent.content.slice(0,140),username:parent.username}:{unavailable:true};}}
    }
    const typing=await db.prepare("SELECT users.username FROM friend_group_typing JOIN users ON users.id=friend_group_typing.user_id JOIN friend_group_members members ON members.user_id=users.id AND members.group_id=friend_group_typing.group_id WHERE friend_group_typing.group_id=? AND expires_at>? AND users.id<>? AND members.status='active' AND NOT EXISTS(SELECT 1 FROM contact_controls WHERE ((owner_id=? AND target_id=users.id) OR (target_id=? AND owner_id=users.id)) AND blocked=1) LIMIT 4").all(id,now,user.id,user.id,user.id);
    return {messages,hasMore:rows.length>50,members,pinned,typing:typing.map(t=>t.username),readThrough:Number(rows[0]?.created_at||membership.read_at)};
   }
   if(method==='POST'){
    const content=text(body.content,1000);if(typeof body.requestId!=='string'||!UUID.test(body.requestId))fail('Invalid message request.');
    if(body.replyTo!==undefined&&(typeof body.replyTo!=='string'||!UUID.test(body.replyTo)))fail('Invalid reply target.');
    const previous=await db.prepare('SELECT * FROM friend_group_messages WHERE id=?').get(body.requestId);
    if(previous){if(previous.sender_id!==user.id||previous.group_id!==id||previous.content!==''&&previous.content!==content)fail('Message request already used.',409);return {ok:true};}
    if(body.replyTo){const parent=await db.prepare("SELECT sender_id FROM friend_group_messages WHERE id=? AND group_id=? AND content<>'' AND created_at>=?").get(body.replyTo,id,now-14*86400000);if(!parent||await contactBlocked(db,user.id,parent.sender_id))fail('The message you replied to is unavailable.',404);}
    await checkChatSpam(db,{userId:user.id,content,channel:'group',requestId:body.requestId,now},fail);
    await db.prepare('INSERT INTO friend_group_messages(id,group_id,sender_id,content,created_at) VALUES (?,?,?,?,?)').run(body.requestId,id,user.id,content,now);if(body.replyTo)await db.prepare('INSERT INTO friend_group_message_meta(message_id,reply_to) VALUES (?,?)').run(body.requestId,body.replyTo);await db.prepare('DELETE FROM friend_group_typing WHERE group_id=? AND user_id=?').run(id,user.id);return {ok:true};
   }
   if(method==='PATCH'){
    const message=await db.prepare("SELECT * FROM friend_group_messages WHERE id=? AND group_id=? AND content<>'' AND created_at>=?").get(body.id,id,now-14*86400000);if(!message||await contactBlocked(db,user.id,message.sender_id))fail('Message unavailable.',404);
    if(body.action==='edit'){if(message.sender_id!==user.id)fail('Only the sender can edit this message.',403);if(Number(message.created_at)<now-15*60000)fail('Messages can be edited for 15 minutes.',409);const content=text(body.content,1000);await checkChatSpam(db,{userId:user.id,content,channel:'group-edit',now},fail);await db.prepare('UPDATE friend_group_messages SET content=? WHERE id=?').run(content,message.id);await db.prepare('INSERT OR IGNORE INTO friend_group_message_meta(message_id) VALUES (?)').run(message.id);await db.prepare('UPDATE friend_group_message_meta SET edited_at=? WHERE message_id=?').run(now,message.id);}
    else if(body.action==='react'){if(!['👍','❤️','😂','😮','😢','🎉'].includes(body.emoji)||typeof body.on!=='boolean')fail('Choose a valid reaction.');await db.prepare('DELETE FROM friend_group_reactions WHERE message_id=? AND user_id=?').run(message.id,user.id);if(body.on)await db.prepare('INSERT INTO friend_group_reactions(message_id,user_id,emoji) VALUES (?,?,?)').run(message.id,user.id,body.emoji);}
    else if(body.action==='pin'){requireOwner();if(typeof body.pinned!=='boolean')fail('Choose a valid pin action.');const count=await db.prepare("SELECT COUNT(*) AS count FROM friend_group_message_meta JOIN friend_group_messages ON friend_group_messages.id=message_id WHERE group_id=? AND content<>'' AND pinned=1 AND message_id<>?").get(id,message.id);if(body.pinned&&count.count>=3)fail('Unpin a message first. Groups can pin three messages.');await db.prepare('INSERT OR IGNORE INTO friend_group_message_meta(message_id) VALUES (?)').run(message.id);await db.prepare('UPDATE friend_group_message_meta SET pinned=? WHERE message_id=?').run(body.pinned?1:0,message.id);}
    else fail('Invalid message action.');return {ok:true};
   }
   if(method==='DELETE'){await db.prepare("UPDATE friend_group_messages SET content='' WHERE id=? AND group_id=? AND (sender_id=? OR ?=1)").run(body.id,id,user.id,owner?1:0);return {ok:true};}
  }
  fail('Not found.',404);
 });
}
