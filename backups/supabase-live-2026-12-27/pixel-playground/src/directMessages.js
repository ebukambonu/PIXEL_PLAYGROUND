import {displayRole as resolveDisplayRole,canCustomizeBlooks} from './roles.js';
import {checkChatSpam,canChat,socialPreferences} from './socialFeatures.js';
import {previousUtcDay} from './dailyStreak.js';
const PAGE_SIZE = 50;
const PRESENCE_WINDOW = 90000;
export const DIRECT_MESSAGE_RETENTION_DAYS = 14;
const RETENTION_MS = DIRECT_MESSAGE_RETENTION_DAYS * 86400000;
const CLEANUP_BATCH = 500;
const MESSAGE_FIELDS = 'id,sender_id,content,created_at,request_id';

function message(row) {
  return {id:row.id,senderId:row.sender_id,content:row.content,createdAt:row.created_at,requestId:row.request_id};
}
function player(row, now) {
  let avatarStyle=null;
  try {if(canCustomizeBlooks(row)&&row.avatar_style)avatarStyle=JSON.parse(row.avatar_style);} catch {}
  const today=new Date(now).toISOString().slice(0,10),loginStreak=row.streak_day===today||row.streak_day===previousUtcDay(today)?Number(row.login_streak||0):0;
  return {id:row.id,username:row.username,avatar:row.avatar,avatarStyle,displayRole:resolveDisplayRole(row),earnedOP:Boolean(row.earned_op),loginStreak,online:Number(row.presence_seen||0)>now-PRESENCE_WINDOW};
}
const PLAYER_FIELDS = `users.id,users.username,users.avatar,users.display_role,users.role,users.earned_op,
  (SELECT style FROM blook_styles WHERE user_id=users.id AND avatar=users.avatar) AS avatar_style,
  (SELECT current_streak FROM daily_login_streaks WHERE user_id=users.id) AS login_streak,
  (SELECT last_day FROM daily_login_streaks WHERE user_id=users.id) AS streak_day,
  (SELECT last_seen FROM player_presence WHERE user_id=users.id) AS presence_seen`;

// Explicit durable IDs work for both existing SQLite PRIMARY KEY tables and
// PostgreSQL identities. Never lower this watermark when messages are deleted.
export async function ensureDirectMessageSequence(db) {
  await db.prepare('INSERT OR IGNORE INTO direct_message_sequence(id,high_watermark) SELECT 1,COALESCE(MAX(id),0) FROM direct_messages WHERE 1=1').run();
}

async function bumpDeletedPairs(db, ids, now) {
  if(!ids.length)return;
  const marks=ids.map(()=>'?').join(',');
  // DISTINCT makes PostgreSQL resolve an untyped SELECT parameter to TEXT
  // before applying the INSERT target types. Keep timestamps explicitly BIGINT.
  await db.prepare(`INSERT OR IGNORE INTO direct_message_state(user_low,user_high,revision,updated_at) SELECT DISTINCT user_low,user_high,0,CAST(? AS BIGINT) FROM direct_messages WHERE id IN (${marks})`).run(now,...ids);
  await db.prepare(`UPDATE direct_message_state SET revision=revision+1,updated_at=? WHERE EXISTS (SELECT 1 FROM direct_messages WHERE direct_messages.user_low=direct_message_state.user_low AND direct_messages.user_high=direct_message_state.user_high AND direct_messages.id IN (${marks}))`).run(now,...ids);
}

async function purgeExpiredMessages(db, now, pair) {
  const rows=await db.prepare(`SELECT id FROM direct_messages WHERE created_at<=?${pair?' AND user_low=? AND user_high=?':''} ORDER BY created_at,id LIMIT ${CLEANUP_BATCH}`).all(now-RETENTION_MS,...(pair||[]));
  if(!rows.length)return;
  await ensureDirectMessageSequence(db);
  const ids=rows.map(row=>row.id);
  // Keep only the retry keys for another retention window, never old content.
  // A long-lived tab cannot bring an expired message back with a delayed retry.
  await db.prepare(`INSERT OR IGNORE INTO direct_message_tombstones(sender_id,request_id,user_low,user_high,message_id,expires_at) SELECT sender_id,request_id,user_low,user_high,id,CAST(? AS BIGINT) FROM direct_messages WHERE id IN (${ids.map(()=>'?').join(',')})`).run(now+RETENTION_MS,...ids);
  await bumpDeletedPairs(db,ids,now);
  await db.prepare(`DELETE FROM direct_messages WHERE id IN (${ids.map(()=>'?').join(',')})`).run(...ids);
}

async function maintainDirectMessages(db, now) {
  const row=await db.prepare("SELECT value FROM settings WHERE key='directMessageCleanupAfter'").get();
  if(row&&Number(row.value)>now)return;
  await purgeExpiredMessages(db,now);
  await db.prepare('DELETE FROM direct_message_tombstones WHERE (sender_id,request_id) IN (SELECT sender_id,request_id FROM direct_message_tombstones WHERE expires_at<=? LIMIT 500)').run(now);
  await db.prepare("INSERT OR IGNORE INTO settings(key,value) VALUES ('directMessageCleanupAfter',?)").run(String(now+60000));
  await db.prepare("UPDATE settings SET value=? WHERE key='directMessageCleanupAfter'").run(String(now+60000));
}

async function consumeRate(db, key, max, now) {
  await db.prepare('DELETE FROM rate_limits WHERE key=? AND expires<=?').run(key,now);
  const limit=await db.prepare('SELECT COUNT(*) AS count,MIN(expires) AS earliest FROM rate_limits WHERE key=?').get(key);
  if(Number(limit.count)>=max)throw Object.assign(new Error('You are making chat changes too quickly. Wait a moment and try again.'),{status:429,retryAfter:Math.max(1,Math.ceil((limit.earliest-now)/1000))});
  await db.prepare('INSERT INTO rate_limits(key,expires) VALUES (?,?)').run(key,now+60000);
}

/** Private messages deliberately have no administrator bypass. Every operation is
 * serialized with friendship changes and account deletion, then checks current
 * account status and accepted friendship before touching any conversation. */
export async function handleDirectMessageRequest({db,user,path,method,body={},query=new URLSearchParams(),fail,now=Date.now()}) {
  if(!['/direct-messages','/direct-messages/inbox','/direct-messages/read','/direct-messages/clear','/direct-messages/delivered'].includes(path))return null;
  if(path==='/direct-messages/inbox'&&method!=='GET'||['/direct-messages/read','/direct-messages/clear','/direct-messages/delivered'].includes(path)&&method!=='POST'||path==='/direct-messages'&&!['GET','POST','DELETE'].includes(method))fail('Method not allowed.',405);
  if(!user)fail('Please sign in first.',401);
  const actorId=user.id;
  function positive(value,label) {
    if(typeof value==='string'&&/^[1-9]\d*$/.test(value))value=Number(value);
    if(!Number.isSafeInteger(value)||value<1)fail(label);
    return value;
  }
  if(method==='POST'||method==='DELETE') {
    const fields=method==='DELETE'?['userId','messageId']:['/direct-messages/read','/direct-messages/clear','/direct-messages/delivered'].includes(path)?['userId','throughId']:['userId','content','requestId'];
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!fields.includes(key)))fail('Invalid message request.');
  }
  if(method!=='GET'&&(!Number.isSafeInteger(body.userId)||body.userId<1))fail('Choose a valid friend.');
  const targetId=path==='/direct-messages/inbox'?null:positive(method==='GET'?query.get('userId'):body.userId,'Choose a valid friend.');
  if(targetId===actorId)fail('Choose a friend to message.');
  const low=targetId===null?null:Math.min(actorId,targetId),high=targetId===null?null:Math.max(actorId,targetId);
  let before,after,content;
  if(method==='GET'&&path==='/direct-messages') {
    if([...query.keys()].some(key=>!['userId','before','after','historyVersion'].includes(key))||query.getAll('userId').length!==1||query.getAll('before').length>1||query.getAll('after').length>1||query.getAll('historyVersion').length>1)fail('Invalid message page.');
    if(query.has('historyVersion')&&!/^\d{1,16}:\d{1,16}$/.test(query.get('historyVersion')))fail('Invalid chat history version.');
    if(query.has('before')&&query.has('after'))fail('Choose one message page direction.');
    if(query.has('before'))before=positive(query.get('before'),'Invalid message page.');
    if(query.has('after'))after=positive(query.get('after'),'Invalid message page.');
  }
  if(method==='POST'&&path==='/direct-messages') {
    if(typeof body.content!=='string'||body.content.length>1000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(body.content))fail('Messages must contain 1–1,000 characters.');
    content=body.content.trim();
    if(!content)fail('Messages must contain 1–1,000 characters.');
    if(typeof body.requestId!=='string'||!/^[A-Za-z0-9_-]{8,80}$/.test(body.requestId))fail('Invalid message request ID.');
  }
  if(['/direct-messages/read','/direct-messages/clear','/direct-messages/delivered'].includes(path)&&(!Number.isSafeInteger(body.throughId)||body.throughId<0))fail('Choose a valid message watermark.');
  if(method==='DELETE'&&(!Number.isSafeInteger(body.messageId)||body.messageId<1))fail('Choose a valid message to delete.');

  return db.transaction(async()=>{
    const current=await db.prepare('SELECT id,banned,social_preferences FROM users WHERE id=?').get(actorId);
    if(!current)fail('Please sign in first.',401);
    if(current.banned)fail('This account has been banned.',403);
    await maintainDirectMessages(db,now);

    if(path==='/direct-messages/inbox') {
      // One bounded result set, including friends without messages, avoids a
      // per-friend query loop when a player has a large friends list.
      const rows=await db.prepare(`SELECT ${PLAYER_FIELDS},controls.muted,direct_messages.id AS message_id,direct_messages.sender_id,direct_messages.content,direct_messages.created_at,direct_messages.request_id,
        (SELECT COUNT(*) FROM direct_messages AS unread WHERE unread.user_low=social_connections.user_low AND unread.user_high=social_connections.user_high AND unread.sender_id!=? AND unread.id>COALESCE(direct_message_reads.through_id,0) AND unread.id>COALESCE(direct_message_reads.cleared_through_id,0) AND unread.created_at>?) AS unread_count
        FROM (SELECT user_low,user_high FROM social_connections WHERE (user_low=? OR user_high=?) AND status='accepted' UNION SELECT user_low,user_high FROM chat_requests WHERE (user_low=? OR user_high=?) AND status='accepted') AS social_connections JOIN users ON users.id=CASE WHEN social_connections.user_low=? THEN social_connections.user_high ELSE social_connections.user_low END
        LEFT JOIN contact_controls AS controls ON controls.owner_id=? AND controls.target_id=users.id
        LEFT JOIN direct_message_reads ON direct_message_reads.user_low=social_connections.user_low AND direct_message_reads.user_high=social_connections.user_high AND direct_message_reads.reader_id=?
        LEFT JOIN direct_messages ON direct_messages.id=(SELECT MAX(latest.id) FROM direct_messages AS latest WHERE latest.user_low=social_connections.user_low AND latest.user_high=social_connections.user_high AND latest.id>COALESCE(direct_message_reads.cleared_through_id,0) AND latest.created_at>?)
        WHERE (social_connections.user_low=? OR social_connections.user_high=?) AND users.banned=0 AND NOT EXISTS (SELECT 1 FROM contact_controls AS blocked WHERE ((blocked.owner_id=? AND blocked.target_id=users.id) OR (blocked.target_id=? AND blocked.owner_id=users.id)) AND blocked.blocked=1)
        ORDER BY COALESCE(direct_messages.id,0) DESC,LOWER(users.username),users.id LIMIT 200`).all(actorId,now-RETENTION_MS,actorId,actorId,actorId,actorId,actorId,actorId,actorId,now-RETENTION_MS,actorId,actorId,actorId,actorId);
      const conversations=rows.map(row=>({player:player(row,now),...(row.muted?{muted:true}:{}),unreadCount:Number(row.unread_count),lastMessage:row.message_id==null?null:message({...row,id:row.message_id})}));
      const prefs=socialPreferences(current.social_preferences);
      const requests=await db.prepare("SELECT COUNT(*) AS n FROM chat_requests WHERE (user_low=? OR user_high=?) AND requester_id<>? AND status='pending' AND created_at>? AND NOT EXISTS (SELECT 1 FROM contact_controls WHERE ((owner_id=? AND target_id=chat_requests.requester_id) OR (target_id=? AND owner_id=chat_requests.requester_id)) AND blocked=1)").get(actorId,actorId,actorId,now-RETENTION_MS,actorId,actorId);
      return {notificationUnreadCount:prefs.notifyMessages?conversations.filter(entry=>!entry.muted).reduce((sum,entry)=>sum+entry.unreadCount,0):0,messageRequestCount:prefs.notifyRequests?Number(requests.n):0,conversations,unreadCount:conversations.reduce((sum,entry)=>sum+entry.unreadCount,0),retentionDays:DIRECT_MESSAGE_RETENTION_DAYS,serverTime:now};
    }

    if(!await canChat(db,actorId,targetId))fail('You can only chat with accepted friends or approved message requests.',403);
    const peer=await db.prepare(`SELECT ${PLAYER_FIELDS} FROM users WHERE users.id=? AND banned=0`).get(targetId);
    if(!peer)fail('This conversation is unavailable.',403);

    // A visible chat clears its own expired rows even when the global cleanup
    // timer is throttled. This also changes its version so clients drop old rows.
    await purgeExpiredMessages(db,now,[low,high]);
    const cursor=await db.prepare('SELECT through_id,cleared_through_id FROM direct_message_reads WHERE user_low=? AND user_high=? AND reader_id=?').get(low,high,actorId);
    const cleared=Number(cursor?.cleared_through_id||0);
    async function historyVersion() {
      const state=await db.prepare('SELECT revision FROM direct_message_state WHERE user_low=? AND user_high=?').get(low,high);
      const own=await db.prepare('SELECT cleared_through_id FROM direct_message_reads WHERE user_low=? AND user_high=? AND reader_id=?').get(low,high,actorId);
      return `${state?.revision||0}:${own?.cleared_through_id||0}`;
    }

    if(path==='/direct-messages'&&method==='GET') {
      const version=await historyVersion(),reset=query.has('historyVersion')&&query.get('historyVersion')!==version;
      const older=reset?undefined:before,newer=reset?undefined:after;
      const rows=await db.prepare(`SELECT ${MESSAGE_FIELDS} FROM direct_messages WHERE user_low=? AND user_high=? AND id>? AND created_at>?${older?' AND id<?':newer?' AND id>?':''} ORDER BY id ${newer?'ASC':'DESC'} LIMIT ${PAGE_SIZE+1}`).all(low,high,cleared,now-RETENTION_MS,...(older?[older]:newer?[newer]:[]));
      const hasMore=rows.length>PAGE_SIZE,visible=rows.slice(0,PAGE_SIZE);
      if(!newer)visible.reverse();
      const theirRead=await db.prepare('SELECT through_id FROM direct_message_reads WHERE user_low=? AND user_high=? AND reader_id=?').get(low,high,targetId);
      const theirDelivery=await db.prepare('SELECT through_id FROM direct_message_deliveries WHERE user_low=? AND user_high=? AND recipient_id=?').get(low,high,targetId);
      return {peerReadThroughId:Number(theirRead?.through_id||0),peerDeliveredThroughId:Number(theirDelivery?.through_id||0),player:player(peer,now),messages:visible.map(message),hasMore,readThroughId:cursor?.through_id||0,clearedThroughId:cleared,historyVersion:version,reset,retentionDays:DIRECT_MESSAGE_RETENTION_DAYS,serverTime:now};
    }

    if(path==='/direct-messages/delivered'){
      const through=body.throughId;
      const previous=await db.prepare('SELECT through_id FROM direct_message_deliveries WHERE user_low=? AND user_high=? AND recipient_id=?').get(low,high,actorId);
      if(through>Number(previous?.through_id||0)&&!await db.prepare('SELECT id FROM direct_messages WHERE id=? AND user_low=? AND user_high=?').get(through,low,high))fail('That message is not part of this chat.',400);
      await db.prepare('INSERT OR IGNORE INTO direct_message_deliveries(user_low,user_high,recipient_id,through_id,updated_at) VALUES (?,?,?,?,?)').run(low,high,actorId,through,now);
      await db.prepare('UPDATE direct_message_deliveries SET through_id=?,updated_at=? WHERE user_low=? AND user_high=? AND recipient_id=? AND through_id<?').run(through,now,low,high,actorId,through);
      return {ok:true,deliveredThroughId:Math.max(through,Number(previous?.through_id||0))};
    }

    if(method==='DELETE') {
      const existing=await db.prepare('SELECT id,sender_id,request_id FROM direct_messages WHERE id=? AND user_low=? AND user_high=?').get(body.messageId,low,high);
      if(!existing)return {ok:true,deleted:false,historyVersion:await historyVersion()};
      if(existing.sender_id!==actorId)fail('You can only delete messages you sent.',403);
      await consumeRate(db,'direct-message-mutation:'+actorId,60,now);
      await ensureDirectMessageSequence(db);
      await db.prepare('INSERT OR IGNORE INTO direct_message_tombstones(sender_id,request_id,user_low,user_high,message_id,expires_at) VALUES (?,?,?,?,?,?)').run(actorId,existing.request_id,low,high,existing.id,now+RETENTION_MS);
      await bumpDeletedPairs(db,[existing.id],now);
      await db.prepare('DELETE FROM direct_messages WHERE id=? AND user_low=? AND user_high=? AND sender_id=?').run(existing.id,low,high,actorId);
      return {ok:true,deleted:true,historyVersion:await historyVersion()};
    }

    if(path==='/direct-messages/read'||path==='/direct-messages/clear') {
      const through=body.throughId,isClear=path.endsWith('/clear');
      const alreadyKnown=isClear?cleared:Number(cursor?.through_id||0);
      if(through>alreadyKnown&&!await db.prepare('SELECT id FROM direct_messages WHERE id=? AND user_low=? AND user_high=?').get(through,low,high))fail('That message is not part of this chat. Refresh the conversation and try again.',400);
      if(isClear&&through>cleared)await consumeRate(db,'direct-message-mutation:'+actorId,60,now);
      await db.prepare('INSERT OR IGNORE INTO direct_message_reads(user_low,user_high,reader_id,through_id,cleared_through_id,updated_at) VALUES (?,?,?,?,?,?)').run(low,high,actorId,through,isClear?through:0,now);
      await db.prepare('UPDATE direct_message_reads SET through_id=?,updated_at=? WHERE user_low=? AND user_high=? AND reader_id=? AND through_id<?').run(through,now,low,high,actorId,through);
      if(isClear)await db.prepare('UPDATE direct_message_reads SET cleared_through_id=?,updated_at=? WHERE user_low=? AND user_high=? AND reader_id=? AND cleared_through_id<?').run(through,now,low,high,actorId,through);
      const updated=await db.prepare('SELECT through_id,cleared_through_id FROM direct_message_reads WHERE user_low=? AND user_high=? AND reader_id=?').get(low,high,actorId);
      return {ok:true,readThroughId:updated.through_id,...(isClear?{clearedThroughId:updated.cleared_through_id,historyVersion:await historyVersion()}:{} )};
    }

    const previous=await db.prepare(`SELECT ${MESSAGE_FIELDS},user_low,user_high FROM direct_messages WHERE sender_id=? AND request_id=?`).get(actorId,body.requestId);
    if(previous) {
      if(previous.user_low!==low||previous.user_high!==high||previous.content!==content)fail('This message request ID has already been used.',409);
      return {message:message(previous),duplicate:true};
    }
    const tombstone=await db.prepare('SELECT request_id FROM direct_message_tombstones WHERE sender_id=? AND request_id=? AND expires_at>?').get(actorId,body.requestId,now);
    if(tombstone)fail('This message was deleted. Send a new message instead.',409);
    // Only new messages consume an allowance. Timed-out sends can retry safely.
    await checkChatSpam(db,{userId:actorId,content,channel:'direct',requestId:body.requestId,now},fail);
    await consumeRate(db,'direct-message:'+actorId,30,now);
    await ensureDirectMessageSequence(db);
    await db.prepare('UPDATE direct_message_sequence SET high_watermark=high_watermark+1 WHERE id=1').run();
    const next=await db.prepare('SELECT high_watermark FROM direct_message_sequence WHERE id=1').get();
    await db.prepare('INSERT INTO direct_messages(id,user_low,user_high,sender_id,content,created_at,request_id) VALUES (?,?,?,?,?,?,?)').run(next.high_watermark,low,high,actorId,content,now,body.requestId);
    const saved=await db.prepare(`SELECT ${MESSAGE_FIELDS} FROM direct_messages WHERE id=?`).get(next.high_watermark);
    return {message:message(saved),duplicate:false};
  });
}
