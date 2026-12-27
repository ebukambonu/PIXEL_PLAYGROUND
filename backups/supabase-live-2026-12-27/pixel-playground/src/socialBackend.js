import {displayRole as resolveDisplayRole,canCustomizeBlooks} from './roles.js';
import {socialPreferences,contactBlocked,canChat} from './socialFeatures.js';
import {profileAchievements} from './achievements.js';
import {GAME_CATALOG} from './gameCatalog.js';
import {getProfileBanner} from './profileBanners.js';
import {previousUtcDay} from './dailyStreak.js';
const PRESENCE_WINDOW = 90000;
const FRIEND_LIMIT = 200;
const PENDING_LIMIT = 100;

const publicFields = `users.id,users.username,users.avatar,users.display_role,users.role,users.earned_op,users.description,users.profile_banner,users.created,users.social_preferences,
  (SELECT game_id FROM player_presence WHERE user_id=users.id) AS playing_game,
  (SELECT game_seen FROM player_presence WHERE user_id=users.id) AS playing_seen,
  (SELECT style FROM blook_styles WHERE user_id=users.id AND avatar=users.avatar) AS avatar_style,
  (SELECT current_streak FROM daily_login_streaks WHERE user_id=users.id) AS login_streak,
  (SELECT best_streak FROM daily_login_streaks WHERE user_id=users.id) AS best_login_streak,
  (SELECT last_day FROM daily_login_streaks WHERE user_id=users.id) AS streak_day,
  (SELECT last_seen FROM player_presence WHERE user_id=users.id) AS presence_seen`;

function publicPlayer(row, now) {
  let avatarStyle=null;
  try { if(canCustomizeBlooks(row)&&row.avatar_style)avatarStyle=JSON.parse(row.avatar_style); } catch {}
  const today=new Date(now).toISOString().slice(0,10),loginStreak=row.streak_day===today||row.streak_day===previousUtcDay(today)?Number(row.login_streak||0):0;
  return {
    id:row.id,
    username:row.username,
    avatar:row.avatar,
    avatarStyle,
    displayRole:resolveDisplayRole(row),
    earnedOP:Boolean(row.earned_op),
    loginStreak,bestLoginStreak:Number(row.best_login_streak||0),
    description:row.description||'',
    bannerTheme:getProfileBanner(row.profile_banner).id,
    created:row.created,
    currentlyPlaying:socialPreferences(row.social_preferences).sharePlaying&&Number(row.playing_seen||0)>now-PRESENCE_WINDOW?GAME_CATALOG.find(game=>game.id===row.playing_game)?.name||null:null,
    playingUntil:socialPreferences(row.social_preferences).sharePlaying&&Number(row.playing_seen||0)>now-PRESENCE_WINDOW?Number(row.playing_seen)+PRESENCE_WINDOW:0,
    online:Number(row.presence_seen||0)>now-PRESENCE_WINDOW,
  };
}

function relationship(row, viewer) {
  if(!row)return 'none';
  if((row.status||row.connection_status)==='accepted')return 'friends';
  return row.requested_by===viewer?'outgoing':'incoming';
}

export async function handleSocialRequest({db,user,path,method,body={},query=new URLSearchParams(),fail,items=[],now=Date.now()}) {
  if(!['/profiles','/profiles/search','/friends','/friends/request','/friends/action'].includes(path))return null;
  const expected=path==='/friends/request'||path==='/friends/action'?'POST':'GET';
  if(method!==expected)fail('Method not allowed.',405);

  async function requireCurrent() {
    if(!user)fail('Please sign in first.',401);
    const current=await db.prepare('SELECT id,banned FROM users WHERE id=?').get(user.id);
    if(!current)fail('Please sign in first.',401);
    if(current.banned)fail('This account has been banned.',403);
    return current;
  }
  await requireCurrent();
  const actorId=user.id;
  const pair=id=>[Math.min(actorId,id),Math.max(actorId,id)];
  const connection=id=>db.prepare('SELECT * FROM social_connections WHERE user_low=? AND user_high=?').get(...pair(id));
  async function target(id) {
    const found=await db.prepare('SELECT id FROM users WHERE id=? AND banned=0').get(id);
    if(!found)fail('Player not found.',404);
    if(await contactBlocked(db,actorId,id))fail('This contact is unavailable.',403);
    return found;
  }
  async function friendCount(id) {
    return Number((await db.prepare("SELECT COUNT(*) AS count FROM social_connections JOIN users ON users.id=CASE WHEN user_low=? THEN user_high ELSE user_low END WHERE (user_low=? OR user_high=?) AND status='accepted' AND users.banned=0").get(id,id,id)).count);
  }

  if(path==='/profiles') {
    let row;
    if(query.has('id')) {
      const raw=query.get('id');
      if(!/^[1-9]\d*$/.test(raw)||!Number.isSafeInteger(Number(raw)))fail('Choose a valid player.');
      row=await db.prepare(`SELECT ${publicFields} FROM users WHERE users.id=? AND banned=0`).get(Number(raw));
    } else if(query.has('username')) {
      const name=query.get('username');
      if(!/^[a-zA-Z0-9_]{3,20}$/.test(name))fail('Enter a valid player username.');
      row=await db.prepare(`SELECT ${publicFields} FROM users WHERE username=? COLLATE NOCASE AND banned=0`).get(name);
    } else fail('Choose a player profile.');
    if(!row)fail('Player not found.',404);
    const avatars=items.filter(item=>item.type==='avatar').map(item=>item.id);
    const collectionCount=avatars.length?Number((await db.prepare('SELECT COUNT(*) AS count FROM inventory WHERE user_id=? AND quantity>0 AND item_id IN ('+avatars.map(()=>'?').join(',')+')').get(row.id,...avatars)).count):0;
    const playtimeSeconds=Number((await db.prepare('SELECT seconds FROM playtime WHERE user_id=?').get(row.id))?.seconds||0);
    const friendTotal=await friendCount(row.id),stats={playtimeSeconds,collectionCount,friendCount:friendTotal};
    const achievements=await profileAchievements(db,row.id,stats,now);
    const controls=await db.prepare('SELECT blocked,muted FROM contact_controls WHERE owner_id=? AND target_id=?').get(actorId,row.id);
    const unavailable=actorId!==row.id&&await contactBlocked(db,actorId,row.id);
    return {profile:{...publicPlayer(row,now),...(unavailable?{currentlyPlaying:null,playingUntil:0,online:false}:{}),...stats,achievements},contact:{blocked:!!controls?.blocked,muted:!!controls?.muted,unavailable:!!unavailable},canMessage:actorId!==row.id&&await canChat(db,actorId,row.id),acceptsMessageRequests:!unavailable&&socialPreferences(row.social_preferences).messageRequests,relationship:row.id===actorId?'self':controls?.blocked?'blocked':relationship(await connection(row.id),actorId),serverTime:now};
  }

  if(path==='/profiles/search') {
    const q=(query.get('q')||'').trim();
    if(q.length>20||/[\u0000-\u001f\u007f]/.test(q))fail('Search usernames with up to 20 characters.');
    const pattern='%'+q.toLowerCase().replace(/[!%_]/g,'!$&')+'%';
    const rows=await db.prepare(`SELECT ${publicFields},social_connections.status AS connection_status,social_connections.requested_by
      FROM users LEFT JOIN social_connections ON (social_connections.user_low=? AND social_connections.user_high=users.id) OR (social_connections.user_low=users.id AND social_connections.user_high=?)
      WHERE users.id!=? AND users.banned=0 AND NOT EXISTS(SELECT 1 FROM contact_controls WHERE ((owner_id=? AND target_id=users.id) OR (target_id=? AND owner_id=users.id)) AND blocked=1) AND LOWER(users.username) LIKE ? ESCAPE '!'
      ORDER BY CASE WHEN (SELECT last_seen FROM player_presence WHERE user_id=users.id)>? THEN 0 ELSE 1 END,LOWER(users.username),users.id LIMIT 20`).all(actorId,actorId,actorId,actorId,actorId,pattern,now-PRESENCE_WINDOW);
    return {players:rows.map(row=>({...publicPlayer(row,now),relationship:row.connection_status?relationship(row,actorId):'none'})),serverTime:now};
  }

  if(path==='/friends') {
    const rows=await db.prepare(`SELECT ${publicFields},social_connections.status AS connection_status,social_connections.requested_by,social_connections.created_at AS request_created_at
      FROM social_connections JOIN users ON users.id=CASE WHEN user_low=? THEN user_high ELSE user_low END
      WHERE (user_low=? OR user_high=?) AND users.banned=0 AND NOT EXISTS(SELECT 1 FROM contact_controls WHERE ((owner_id=? AND target_id=users.id) OR (target_id=? AND owner_id=users.id)) AND blocked=1)
      ORDER BY CASE WHEN (SELECT last_seen FROM player_presence WHERE user_id=users.id)>? THEN 0 ELSE 1 END,LOWER(users.username),users.id`).all(actorId,actorId,actorId,actorId,actorId,now-PRESENCE_WINDOW);
    const result={friends:[],incoming:[],outgoing:[],serverTime:now};
    for(const row of rows){
      const state=relationship(row,actorId),player={...publicPlayer(row,now),relationship:state,requestedAt:row.request_created_at};
      result[state==='friends'?'friends':state].push(player);
    }
    return result;
  }

  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!(path==='/friends/request'?['userId']:['userId','action']).includes(key)))fail('Invalid friend action.');
  const id=body.userId;
  if(!Number.isSafeInteger(id)||id<1)fail('Choose a valid player.');
  if(id===actorId)fail('You cannot add yourself as a friend.');
  if(path==='/friends/action'&&!['accept','decline','cancel','remove'].includes(body.action))fail('Choose a valid friend action.');
  return db.transaction(async()=>{
    await requireCurrent();
    await target(id);
    const existing=await connection(id);
    if(path==='/friends/request'){
      if(existing)return {ok:true,relationship:relationship(existing,actorId)};
      if(await friendCount(actorId)>=FRIEND_LIMIT||await friendCount(id)>=FRIEND_LIMIT)fail('A player has reached the 200-friend limit.',409);
      const outgoing=Number((await db.prepare("SELECT COUNT(*) AS count FROM social_connections WHERE requested_by=? AND status='pending'").get(actorId)).count);
      const incoming=Number((await db.prepare("SELECT COUNT(*) AS count FROM social_connections WHERE (user_low=? OR user_high=?) AND requested_by!=? AND status='pending'").get(id,id,id)).count);
      if(outgoing>=PENDING_LIMIT||incoming>=PENDING_LIMIT)fail('Too many pending friend requests. Clear some requests and try again.',409);
      await db.prepare("INSERT INTO social_connections(user_low,user_high,requested_by,status,created_at,updated_at) VALUES (?,?,?,'pending',?,?)").run(...pair(id),actorId,now,now);
      return {ok:true,relationship:'outgoing'};
    }
    const action=body.action;
    if(!existing){
      if(action==='accept')fail('This friend request is no longer available.',409);
      return {ok:true,relationship:'none'};
    }
    if(action==='accept'){
      if(existing.status==='accepted')return {ok:true,relationship:'friends'};
      if(existing.requested_by===actorId)fail('Only the recipient can accept this request.',403);
      if(await friendCount(actorId)>=FRIEND_LIMIT||await friendCount(id)>=FRIEND_LIMIT)fail('A player has reached the 200-friend limit.',409);
      await db.prepare("UPDATE social_connections SET status='accepted',updated_at=? WHERE user_low=? AND user_high=?").run(now,...pair(id));
      return {ok:true,relationship:'friends'};
    }
    if(action==='remove'){
      if(existing.status!=='accepted')fail('Use cancel or decline for a pending request.',409);
    } else {
      if(existing.status!=='pending')fail('These players are already friends.',409);
      if(action==='cancel'&&existing.requested_by!==actorId)fail('Only the sender can cancel this request.',403);
      if(action==='decline'&&existing.requested_by===actorId)fail('Only the recipient can decline this request.',403);
    }
    await db.prepare('DELETE FROM social_connections WHERE user_low=? AND user_high=?').run(...pair(id));
    return {ok:true,relationship:'none'};
  });
}
