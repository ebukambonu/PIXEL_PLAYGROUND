import{RIVAL_HANDLES}from'./rivalHandles.js';
import{randomBytes,randomInt}from'node:crypto';
export const PRISM_BASE_RANKS=[['Bronze',0,'#c68c62'],['Silver',300,'#c3d5e7'],['Gold',700,'#f2c85b'],['Platinum',1200,'#7cddd3'],['Diamond',1800,'#7ebaff'],['Sapphire',2500,'#9990ff'],['Ballistic',null,'#ff779f']].map(([name,min,color])=>({name,min,color}));
export const RATING_BANDS=[0,300,700,1200,1800,2500,3400,4400];
export const PRISM_RANKS=PRISM_BASE_RANKS.flatMap((base,index)=>index===6?[{...base,baseName:base.name,index,division:null,ladderIndex:18}]:[1,2,3].map(division=>({...base,name:base.name+' '+['I','II','III'][division-1],baseName:base.name,index,division,ladderIndex:index*3+division-1,min:Math.ceil(base.min+(RATING_BANDS[index+1]-base.min)*(division-1)/3)})));
export function ratingTier(points){let i=0;while(i<6&&points>=RATING_BANDS[i+1])i++;return i}
export function prismRank(points,ballistic=false){const index=ballistic?6:Math.min(5,ratingTier(points)),division=index===6?null:Math.min(3,Math.floor((points-RATING_BANDS[index])*3/(RATING_BANDS[index+1]-RATING_BANDS[index]))+1),ladderIndex=index===6?18:index*3+division-1,rank=PRISM_RANKS[ladderIndex],next=PRISM_RANKS[ladderIndex+1]||null;return{...rank,next,progress:next&&next.min!==null?Math.max(0,Math.min(1,(points-rank.min)/(next.min-rank.min))):1}}
export function prismDelta(points,other,score,bot=false){const expected=1/(1+10**((other-points)/700)),raw=Math.round((bot?40:48)*(score-expected));return score===.5?Math.max(-8,Math.min(8,raw)):score===1?Math.max(bot?6:10,Math.min(bot?26:44,raw)):Math.max(bot?-12:-44,Math.min(-8,raw))}
export const PRISM_RANKED_SCHEMA=`
CREATE TABLE IF NOT EXISTS prism_charms(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,charm TEXT NOT NULL CHECK(charm IN ('somkene','kamneto')),earned_match TEXT NOT NULL,earned_at BIGINT NOT NULL,PRIMARY KEY(user_id,charm));
CREATE TABLE IF NOT EXISTS prism_charm_loadouts(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,charm TEXT CHECK(charm IN ('somkene','kamneto')),updated BIGINT NOT NULL);

CREATE TABLE IF NOT EXISTS prism_ratings(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,points INTEGER NOT NULL DEFAULT 1000,placement_games INTEGER NOT NULL DEFAULT 0,kills INTEGER NOT NULL DEFAULT 0,streak INTEGER NOT NULL DEFAULT 0,best_streak INTEGER NOT NULL DEFAULT 0,xp INTEGER NOT NULL DEFAULT 0,games INTEGER NOT NULL DEFAULT 0,wins INTEGER NOT NULL DEFAULT 0,draws INTEGER NOT NULL DEFAULT 0,losses INTEGER NOT NULL DEFAULT 0,bot_games INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS prism_ranked_bots(id TEXT PRIMARY KEY,name TEXT NOT NULL,points INTEGER NOT NULL,kills INTEGER NOT NULL DEFAULT 0,streak INTEGER NOT NULL DEFAULT 0,best_streak INTEGER NOT NULL DEFAULT 0,xp INTEGER NOT NULL DEFAULT 0,games INTEGER NOT NULL DEFAULT 0,wins INTEGER NOT NULL DEFAULT 0,draws INTEGER NOT NULL DEFAULT 0,losses INTEGER NOT NULL DEFAULT 0,updated BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS prism_bot_leaders ON prism_ranked_bots(points DESC);
CREATE INDEX IF NOT EXISTS prism_rank_leaders ON prism_ratings(points DESC,wins DESC) WHERE games>0;
CREATE TABLE IF NOT EXISTS prism_queue(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,points INTEGER NOT NULL,joined BIGINT NOT NULL,seen BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS prism_queue_seen ON prism_queue(seen,joined);
CREATE TABLE IF NOT EXISTS prism_ranked_matches(id TEXT PRIMARY KEY,code TEXT UNIQUE NOT NULL,host_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,guest_id INTEGER REFERENCES users(id) ON DELETE CASCADE,kind TEXT NOT NULL,bot_id TEXT REFERENCES prism_ranked_bots(id),status TEXT NOT NULL,state TEXT NOT NULL,created BIGINT NOT NULL,updated BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS prism_ranked_host ON prism_ranked_matches(host_id,status,created DESC);
CREATE INDEX IF NOT EXISTS prism_ranked_guest ON prism_ranked_matches(guest_id,status,created DESC);
`;
export const PRISM_CHARMS=[{id:'somkene',name:'Somkene • Solar Crown',color:'#ffc86a',detail:'A gold crown and amber crystal. Win a completed ranked duel against Somkene.'},{id:'kamneto',name:'Kamneto • Violet Fang',color:'#ba9bff',detail:'A violet shield and silver fang. Win a completed ranked duel against Kamneto.'}];
export async function awardPrismCharm(db,row,state,score,now){
 // Two authenticated participants must agree on a finished first-to-five game.
 // Forfeits, bots, draws, unconfirmed reports and replays cannot mint trophies.
 if(row.kind!=='player'||!row.guest_id||![0,1].includes(score)||!state.reports?.[row.host_id]||!state.reports?.[row.guest_id])return;
 const a=state.reports[row.host_id],b=state.reports[row.guest_id];
 if(a.ct!==b.ct||a.t!==b.t||Math.max(a.ct,a.t)!==5||a.ct===a.t||(score===1)!==(a.ct>a.t))return;
 const winner=score===1?row.host_id:row.guest_id,loser=score===1?row.guest_id:row.host_id;
 const opponent=await db.prepare('SELECT username FROM users WHERE id=?').get(loser),charm=String(opponent?.username||'').toLowerCase();
 if(!PRISM_CHARMS.some(c=>c.id===charm))return;
 const receipt=await db.prepare('INSERT OR IGNORE INTO prism_charms(user_id,charm,earned_match,earned_at) VALUES(?,?,?,?)').run(winner,charm,row.id,now);
 return receipt.changes>0?{winner,charm}:null;
}
export async function prismCharms(db,user){
 const rows=await db.prepare('SELECT charm,earned_at FROM prism_charms WHERE user_id=?').all(user.id),loadout=await db.prepare('SELECT charm FROM prism_charm_loadouts WHERE user_id=?').get(user.id),self=String(user.username).toLowerCase();
 const charms=PRISM_CHARMS.map(c=>({...c,owned:c.id===self||rows.some(r=>r.charm===c.id),earnedAt:rows.find(r=>r.charm===c.id)?.earned_at||null,signature:c.id===self}));
 return{charms,equipped:charms.some(c=>c.id===loadout?.charm&&c.owned)?loadout.charm:null};
}
export const prismLevel=xp=>Math.floor(Math.sqrt(Math.max(0,xp)/150))+1;
export const publicPrismProfile=p=>({...p,points:p.placement_games<5?null:p.points,rank:p.placement_games<5?{name:'Unrated',color:'#bdcaff',index:-1,next:null,progress:p.placement_games/5}:p.rank,placementsCompleted:Math.min(5,p.placement_games),placementsRequired:5,provisional:p.placement_games<5,level:prismLevel(p.xp)});
const activeStatuses=['connecting','playing','confirming'];
export function botLevel(points,ballistic=false){return prismRank(points,ballistic).baseName.toLowerCase()}
export const UNRATED_PRISM_RANK={name:'Unrated',min:0,color:'#bdcaff',index:-1,next:null,progress:0};
async function maintainBotRoster(db,now){
 const reserved=new Set((await db.prepare('SELECT username FROM users').all()).map(u=>String(u.username).toLowerCase()));const existing=await db.prepare('SELECT count(*) AS n FROM prism_ranked_bots').get();if(existing.n<500){for(let start=0;start<500;start+=50){const rows=[];for(let i=start;i<start+50;i++){const local=i<350?i:i-350,size=i<350?50:22,tier=Math.floor(local/size),floor=RATING_BANDS[tier],ceiling=RATING_BANDS[tier+1],points=floor+Math.floor((ceiling-floor)*(local%size+.5)/size),base=RIVAL_HANDLES[i<350?(i*137)%350:350+((i-350)*53)%150];let name=base,suffix=2;while(reserved.has(name.toLowerCase()))name=base+suffix++;reserved.add(name.toLowerCase());rows.push(['ladder-'+String(i+1).padStart(3,'0'),name,points,now])}await db.prepare('INSERT OR IGNORE INTO prism_ranked_bots(id,name,points,updated) VALUES '+rows.map(()=>'(?,?,?,?)').join(',')).run(...rows.flat())}}

 if(!(await db.prepare("SELECT 1 FROM settings WHERE key='prismRivalNamesV2'").get())){const rows=await db.prepare('SELECT id FROM prism_ranked_bots ORDER BY id').all(),used=new Set((await db.prepare('SELECT username FROM users').all()).map(u=>String(u.username).toLowerCase()));for(let i=0;i<rows.length;i++){const base=RIVAL_HANDLES[i<350?(i*137)%350:350+((i-350)*53)%150];let name=base,n=2;while(used.has(name.toLowerCase()))name=base+n++;used.add(name.toLowerCase());await db.prepare('UPDATE prism_ranked_bots SET name=? WHERE id=?').run(name,rows[i].id)}await db.prepare("INSERT INTO settings(key,value) VALUES('prismRivalNamesV2','true')").run()}
 for(const b of await db.prepare('SELECT prism_ranked_bots.id,prism_ranked_bots.name FROM prism_ranked_bots JOIN users ON LOWER(users.username)=LOWER(prism_ranked_bots.name)').all()){let name=b.name+'_'+b.id.slice(-3);while(reserved.has(name.toLowerCase()))name+='x';reserved.add(name.toLowerCase());await db.prepare('UPDATE prism_ranked_bots SET name=? WHERE id=?').run(name,b.id)}
 for(const row of await db.prepare("SELECT id,state FROM prism_ranked_matches WHERE kind='bot' AND ((status='connecting' AND created<?) OR (status IN ('playing','confirming') AND updated<?)) LIMIT 100").all(now-65000,now-90000)){const state=JSON.parse(row.state);state.result={reason:'The connection expired. No rank points changed.',players:{}};await db.prepare("UPDATE prism_ranked_matches SET status='void',state=?,updated=? WHERE id=?").run(JSON.stringify(state),now,row.id)}

}
export function legacyRankResponse(value){
 if(Array.isArray(value))return value.map(legacyRankResponse);if(!value||typeof value!=='object')return value;
 const mapped=Object.fromEntries(Object.entries(value).map(([k,v])=>[k,legacyRankResponse(v)]));
 if(typeof value.baseName==='string'&&typeof value.ladderIndex==='number'){
  mapped.name=value.baseName;mapped.displayName=value.name;
  const base=PRISM_BASE_RANKS[value.index],next=PRISM_BASE_RANKS[value.index+1]||null;
  if(base&&typeof value.progress==='number'){
   const points=typeof value.min==='number'&&typeof value.next?.min==='number'?value.min+value.progress*(value.next.min-value.min):null;
   mapped.min=base.min;mapped.next=next;mapped.progress=points!==null&&typeof next?.min==='number'&&typeof base.min==='number'?Math.max(0,Math.min(1,(points-base.min)/(next.min-base.min))):1;
  }
 }
 return mapped
}
export async function handlePrismRanked({db,user,method,path,input,fail,rate,rankSchema=3,now=Date.now()}){
 const uid=Number(user.id);await rate('prism:ranked:'+uid,100,60000);
 let leaderKeys=null;const ballisticLeaders=async()=>{if(!leaderKeys){const rows=await db.prepare("SELECT key FROM (SELECT 'user:'||user_id AS key,points,wins FROM prism_ratings WHERE placement_games>=5 AND wins>0 AND points>=2500 UNION ALL SELECT 'bot:'||id AS key,points,wins FROM prism_ranked_bots WHERE games>=5 AND wins>0 AND points>=2500) contenders ORDER BY points DESC,wins DESC,key LIMIT 5").all();leaderKeys=new Set(rows.map(r=>r.key))}return leaderKeys};
 const botRank=async b=>b?prismRank(b.points,b.games>=5&&b.wins>0&&b.points>=2500&&(await ballisticLeaders()).has('bot:'+b.id)):UNRATED_PRISM_RANK;
 const profile=async id=>{const p=await db.prepare('SELECT * FROM prism_ratings WHERE user_id=?').get(id)||{user_id:id,points:1000,placement_games:0,kills:0,streak:0,best_streak:0,xp:0,games:0,wins:0,draws:0,losses:0,bot_games:0};return{...p,rank:prismRank(p.points,p.placement_games>=5&&p.wins>0&&p.points>=2500&&(await ballisticLeaders()).has('user:'+id))}};
 const finish=async(row,s,score,reason)=>{if(!activeStatuses.includes(row.status))return;const ids=[row.host_id,...(row.guest_id?[row.guest_id]:[])],results={};for(const id of ids){await db.prepare('INSERT OR IGNORE INTO prism_ratings(user_id) VALUES(?)').run(id);const p=await profile(id),value=id===row.host_id?score:1-score,other=id===row.host_id?s.guestRating:s.hostRating,delta=Math.max(-p.points,p.placement_games<5?Math.round((p.placement_games<2?220:p.placement_games<4?160:100)*(value-1/(1+10**((other-p.points)/700)))):prismDelta(p.points,other,value,row.kind==='bot')),scores=s.finalKills||s.kills||s.finalScores||s.scores||{ct:0,t:0},kills=id===row.host_id?scores.ct:scores.t,streak=value===1?p.streak+1:0,xp=100+kills*15+(value===1?75:0);await db.prepare('UPDATE prism_ratings SET points=points+?,placement_games=CASE WHEN placement_games<5 THEN placement_games+1 ELSE placement_games END,games=games+1,wins=wins+?,draws=draws+?,losses=losses+?,bot_games=bot_games+?,kills=kills+?,streak=?,best_streak=?,xp=xp+? WHERE user_id=?').run(delta,value===1?1:0,value===.5?1:0,value===0?1:0,row.kind==='bot'?1:0,kills,streak,Math.max(p.best_streak,streak),xp,id);const completed=Math.min(5,p.placement_games+1);results[id]={before:p.placement_games<5?null:p.points,after:completed<5?null:p.points+delta,delta:p.placement_games<5?null:delta,placementsCompleted:completed,placementsRequired:5,provisional:completed<5,level:prismLevel(p.xp+xp),kills,outcome:value===1?'win':value===0?'loss':'draw',rank:completed<5?{name:'Unrated',color:'#bdcaff',index:-1}:prismRank(p.points+delta)}}if(row.kind==='bot'&&s.botId){const b=await db.prepare('SELECT * FROM prism_ranked_bots WHERE id=?').get(s.botId);if(b){const scoreForBot=1-score,scores=s.finalKills||s.kills||s.finalScores||s.scores||{ct:0,t:0},kills=scores.t,streak=scoreForBot===1?b.streak+1:0,xp=100+kills*15+(scoreForBot===1?75:0),delta=Math.max(-b.points,prismDelta(b.points,s.hostRating,scoreForBot,true));await db.prepare('UPDATE prism_ranked_bots SET points=points+?,games=games+1,wins=wins+?,draws=draws+?,losses=losses+?,kills=kills+?,streak=?,best_streak=?,xp=xp+?,updated=? WHERE id=?').run(delta,scoreForBot===1?1:0,scoreForBot===.5?1:0,scoreForBot===0?1:0,kills,streak,Math.max(b.best_streak,streak),xp,now,b.id)}}const charmEarned=await awardPrismCharm(db,row,s,score,now);leaderKeys=null;for(const id of ids){const fresh=await profile(id);if(!results[id].provisional)results[id].rank=fresh.rank}s.result={reason,players:results,charmEarned:charmEarned||null,scores:s.finalScores||null};row.status='finished';await db.prepare('UPDATE prism_ranked_matches SET status=?,state=?,updated=? WHERE id=?').run(row.status,JSON.stringify(s),now,row.id)};
 const voidMatch=async(row,s,reason)=>{row.status='void';s.result={reason,players:{}};await db.prepare('UPDATE prism_ranked_matches SET status=?,state=?,updated=? WHERE id=?').run(row.status,JSON.stringify(s),now,row.id)};
 const maintain=async row=>{if(!row)return null;const s=JSON.parse(row.state);if(s.rankRulesVersion!==3&&s.result?.players)for(const result of Object.values(s.result.players))if(!result.provisional&&typeof result.after==='number')result.rank=prismRank(result.after,result.rank?.name==='Ballistic');if(activeStatuses.includes(row.status)||s.rankRulesVersion!==3||s.hostRank?.name==='Ballistic'||s.guestRank?.name==='Ballistic'){s.hostRank=publicPrismProfile(await profile(row.host_id)).rank;s.guestRank=row.kind==='bot'?await botRank(await db.prepare('SELECT * FROM prism_ranked_bots WHERE id=?').get(s.botId)):publicPrismProfile(await profile(row.guest_id)).rank;s.rankRulesVersion=3}if(activeStatuses.includes(row.status)){
  if(s.roundMode!=='elimination'||!s.guestToken)await voidMatch(row,s,'Ranked rules updated. Queue again for first-to-five rounds. No rank points changed.');
  else if(row.status==='connecting'&&now-row.created>65000)await voidMatch(row,s,'The connection did not finish. No rank points changed.');
  else if(row.status==='confirming'&&now-s.reportedAt>35000)await voidMatch(row,s,'Both players could not confirm the result. No rank points changed.');
  else if(row.status==='playing'){const ids=[row.host_id,...(row.guest_id?[row.guest_id]:[])],missing=ids.filter(id=>now-(s.seen[id]||s.started)>90000);if(missing.length)await voidMatch(row,s,'The connection could not recover. No rank points changed.');else if(s.recoveryStarted&&now-s.recoveryStarted>35000)await voidMatch(row,s,'Reconnect time expired. No rank points changed.');else if(now-s.started>1200000)await voidMatch(row,s,'The match timed out. No rank points changed.')}

 }return{row,s}};
 const serial=(row,s)=>({id:row.id,code:row.code,kind:row.kind,status:row.status,role:uid===row.host_id?'host':'guest',hostId:row.host_id,guestId:row.guest_id,hostCharm:s.hostCharm||null,guestCharm:s.guestCharm||null,hostName:s.hostName,guestName:s.guestName,hostRank:s.result?.players?.[row.host_id]?.rank||s.hostRank||UNRATED_PRISM_RANK,guestRank:(row.guest_id?s.result?.players?.[row.guest_id]?.rank:null)||s.guestRank||(row.kind==='bot'?prismRank(s.guestRating):UNRATED_PRISM_RANK),botLevel:s.botLevel,botRank:s.guestRank||UNRATED_PRISM_RANK,started:s.started||null,resumeToken:uid===row.guest_id?s.guestToken:null,guestToken:uid===row.host_id?s.guestToken:null,recovering:!!s.recoveryStarted,reconnectSeconds:30,ready:s.ready,seconds:90,fragLimit:5,roundMode:'elimination',result:s.result?{...s.result,player:s.result.players[uid]||null}:null});
 const active=async()=>maintain(await db.prepare("SELECT * FROM prism_ranked_matches WHERE (host_id=? OR guest_id=?) AND status IN ('connecting','playing','confirming') ORDER BY created DESC LIMIT 1").get(uid,uid));
 const response=await db.transaction(async()=>{
  if(path==='/charms'){
   if(method!=='GET'&&method!=='POST')fail('Method not allowed.',405);
   if(method==='POST'){
    const current=await prismCharms(db,user),chosen=input.charm;
    if(chosen!==null&&(!current.charms.some(c=>c.id===chosen&&c.owned)))fail('Earn this charm by winning a completed ranked duel against its owner.',403);
    await db.prepare('INSERT INTO prism_charm_loadouts(user_id,charm,updated) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET charm=excluded.charm,updated=excluded.updated').run(uid,chosen,now);
   }
   return await prismCharms(db,user);
  }

  if(path==='/'||path==='/queue')await maintainBotRoster(db,now);
  if(path==='/'&&method==='GET'){
   const current=await active(),p=await profile(uid),players=await db.prepare('SELECT users.username,prism_ratings.* FROM prism_ratings JOIN users ON users.id=prism_ratings.user_id').all(),bots=await db.prepare('SELECT * FROM prism_ranked_bots').all();
   const worn=new Map((await db.prepare('SELECT user_id,charm FROM prism_charm_loadouts WHERE charm IS NOT NULL').all()).map(c=>[c.user_id,c.charm]));
   const leaders=await ballisticLeaders();const all=[...players.map(p=>({...p,isBot:false})),...bots.map(p=>({...p,username:p.name,user_id:p.id,isBot:true,placement_games:5}))].map(p=>({username:p.username,charm:p.isBot?null:worn.get(p.user_id)||null,points:p.points,wins:p.wins,games:p.games,kills:p.kills,streak:p.streak,bestStreak:p.best_streak,level:prismLevel(p.xp),xp:p.xp,isBot:p.isBot,provisional:p.placement_games<5,rank:prismRank(p.points,leaders.has((p.isBot?'bot:':'user:')+p.user_id))}));
   const leaderboards={};for(const[key,field]of[['elo','points'],['kills','kills'],['streak','streak'],['level','xp']]){const sorted=all.filter(p=>key==='elo'?!p.provisional:p.games>0&&p[field]>0).sort((a,b)=>b[field]-a[field]||b.wins-a.wins||a.username.localeCompare(b.username)),balanced=sorted;leaderboards[key]=balanced.slice(0,15).map((p,i)=>p.provisional?{...p,position:i+1,points:null,rank:UNRATED_PRISM_RANK}:{...p,position:i+1})}

   return{profile:publicPrismProfile(p),ranks:PRISM_RANKS,match:current?serial(current.row,current.s):null,leaderboard:leaderboards.elo,leaderboards}
  }


  if(path==='/queue'&&method==='POST'){
   const searchId=typeof input.searchId==='string'&&/^[a-f0-9-]{36}$/.test(input.searchId)?input.searchId:null,key='prismQueue:'+uid,controlRow=searchId?await db.prepare('SELECT value FROM settings WHERE key=?').get(key):null,control=controlRow?JSON.parse(controlRow.value):null;
   const saveControl=async value=>{await db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,JSON.stringify(value))};
   if(input.action==='cancel'){
    if(searchId&&control&&control.id!==searchId)return{queued:false,ignored:true};
    if(searchId)await saveControl({id:searchId,cancelled:true});
    await db.prepare('DELETE FROM prism_queue WHERE user_id=?').run(uid);
    const match=await active();if(match?.row.status==='connecting'&&searchId&&match.s.searches?.[uid]===searchId)await voidMatch(match.row,match.s,'Search cancelled before play. No rank points changed.');
    return{queued:false,cancelled:true}
   }
   if(searchId&&control?.id===searchId&&control.cancelled)return{queued:false,cancelled:true};
   if(searchId&&control?.id!==searchId&&input.start!==true)fail('This search ended or was replaced. Start a new search.',409);
   const current=await active();if(current&&activeStatuses.includes(current.row.status))return{match:serial(current.row,current.s),queued:false};
   if(searchId&&control?.id!==searchId)await saveControl({id:searchId,cancelled:false});
   await db.prepare('DELETE FROM prism_queue WHERE seen<?').run(now-30000);const p=await profile(uid);let q=await db.prepare('SELECT * FROM prism_queue WHERE user_id=?').get(uid);if(!q){await db.prepare('INSERT INTO prism_queue(user_id,points,joined,seen) VALUES(?,?,?,?)').run(uid,p.points,now,now);q={joined:now}}else await db.prepare('UPDATE prism_queue SET seen=?,points=? WHERE user_id=?').run(now,p.points,uid);
   const wait=now-q.joined,gap=300+Math.floor(Math.min(900,wait/10)),tier=ratingTier(p.points),low=Math.max(RATING_BANDS[Math.max(0,tier-1)],p.points-gap),high=Math.min(RATING_BANDS[tier+2]??100000,p.points+gap+1),opponent=input.mode==='bots'?null:await db.prepare('SELECT prism_queue.*,users.username FROM prism_queue JOIN users ON users.id=prism_queue.user_id WHERE user_id<>? AND points>=? AND points<? ORDER BY joined LIMIT 1').get(uid,low,high);
   if(!opponent&&wait<12000&&input.mode!=='bots')return{queued:true,joined:q.joined,botAfter:12000};
   const bot=!opponent,pool=bot?await db.prepare("SELECT * FROM prism_ranked_bots WHERE points>=? AND points<? AND id NOT IN (SELECT bot_id FROM prism_ranked_matches WHERE bot_id IS NOT NULL AND status IN ('connecting','playing','confirming')) ORDER BY ABS(points-?) LIMIT 50").all(low,high,p.points):[],chosen=pool.length?pool[randomInt(pool.length)]:null,id=randomBytes(12).toString('hex'),alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789',code=Array.from(randomBytes(10),b=>alphabet[b&31]).join(''),s={hostName:user.username,guestName:opponent?.username||(chosen?.name||'Orbit'),hostRating:p.points,guestRating:opponent?.points??chosen?.points??p.points,hostRank:publicPrismProfile(p).rank,guestRank:opponent?publicPrismProfile(await profile(opponent.user_id)).rank:await botRank(chosen),rankRulesVersion:3,roundMode:'elimination',botId:chosen?.id||null,botLevel:chosen?(await botRank(chosen)).baseName.toLowerCase():botLevel(p.points),guestToken:randomBytes(24).toString('hex'),searches:{[uid]:searchId},ready:{},seen:{},reports:{}};
   if(opponent){const c=await db.prepare('SELECT value FROM settings WHERE key=?').get('prismQueue:'+opponent.user_id);if(c)s.searches[opponent.user_id]=JSON.parse(c.value).id}
   if(bot&&!chosen)return{queued:true,joined:q.joined,botAfter:12000};
   await db.prepare('INSERT INTO prism_ranked_matches(id,code,host_id,guest_id,kind,bot_id,status,state,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,code,uid,opponent?.user_id||null,bot?'bot':'player',chosen?.id||null,'connecting',JSON.stringify(s),now,now);await db.prepare('DELETE FROM prism_queue WHERE user_id=? OR user_id=?').run(uid,opponent?.user_id||uid);const row={id,code,host_id:uid,guest_id:opponent?.user_id||null,kind:bot?'bot':'player',status:'connecting'};return{queued:false,match:serial(row,s)};
  }
  const parts=path.match(/^\/matches\/([a-f0-9]{24})(?:\/(ready|heartbeat|result|leave))?$/);if(!parts)fail('Ranked route not found.',404);const raw=await db.prepare('SELECT * FROM prism_ranked_matches WHERE id=?').get(parts[1]);if(!raw||![raw.host_id,raw.guest_id].includes(uid))fail('Ranked match not found.',404);let{row,s}=await maintain(raw);const action=parts[2];
  if(!action&&method==='GET')return{match:serial(row,s),profile:publicPrismProfile(await profile(uid))};if(method!=='POST'||!action)fail('Method not allowed.',405);
  if(!activeStatuses.includes(row.status))return{match:serial(row,s),profile:publicPrismProfile(await profile(uid))};
  if(action==='ready'){s[uid===row.host_id?'hostCharm':'guestCharm']=(await prismCharms(db,user)).equipped;s.ready[uid]=true;s.seen[uid]=now;if(row.status==='connecting'&&s.ready[row.host_id]&&(row.kind==='bot'||s.ready[row.guest_id])){row.status='playing';s.started=now}}
  if(action==='heartbeat'){s[uid===row.host_id?'hostCharm':'guestCharm']=(await prismCharms(db,user)).equipped;s.seen[uid]=now;if(input.connectionLost===true){await voidMatch(row,s,'The room could not recover. No rank points changed.');return{match:serial(row,s),profile:publicPrismProfile(await profile(uid))}}if(input.recovering===true){s.recoveryStarted||=now;s.recoveringUsers={...s.recoveringUsers,[uid]:true}}else if(s.recoveringUsers){delete s.recoveringUsers[uid];if(!Object.keys(s.recoveringUsers).length)s.recoveryStarted=null}const kc=input.ctKills,kt=input.tKills;if(Number.isInteger(kc)&&Number.isInteger(kt)&&kc>=0&&kt>=0&&kc<=100&&kt<=100){const old=s.kills||{ct:0,t:0};if(kc>=old.ct&&kt>=old.t)s.kills={ct:kc,t:kt}}const{ct,t}=input;if(Number.isInteger(ct)&&Number.isInteger(t)&&ct>=0&&t>=0&&ct<=5&&t<=5){const prior=s.scores||{ct:0,t:0};if(ct>=prior.ct&&t>=prior.t)s.scores={ct,t}}}
  if(action==='leave'){if(row.status==='connecting')await voidMatch(row,s,'Left before the match started. No rank points changed.');else if(now-(s.started||now)<15000)await voidMatch(row,s,'Match ended before play was established. No rank points changed.');else await finish(row,s,uid===row.host_id?0:1,'Player left the ranked match.')}
  if(action==='result'){
   if(!s.started)fail('The ranked match has not started.',409);if(input.assisted===true&&![1,2].includes(uid)){await voidMatch(row,s,'Assisted matches do not award rank points.');return{match:serial(row,s),profile:publicPrismProfile(await profile(uid))}}
   const elapsed=Number(input.elapsed),ct=input.ct,t=input.t,wall=(now-s.started)/1000;
   if(!Number.isInteger(ct)||!Number.isInteger(t)||ct<0||t<0||ct>5||t>5||Math.max(ct,t)!==5||ct===t||!Number.isFinite(elapsed)||elapsed<15||elapsed>1200||wall<15||elapsed>wall+8)fail('The match must finish with one team winning five elimination rounds.',409);
   const ctKills=input.ctKills??ct,tKills=input.tKills??t;if(!Number.isInteger(ctKills)||!Number.isInteger(tKills)||ctKills<0||tKills<0||ctKills>100||tKills>100)fail('Invalid elimination totals.',409);s.seen[uid]=now;s.reports[uid]={ct,t,elapsed,ctKills,tKills};s.finalScores={ct,t};s.finalKills={ct:ctKills,t:tKills};if(row.kind==='bot')await finish(row,s,ct===t?.5:ct>t?1:0,'Ranked duel complete.');else if(s.reports[row.host_id]&&s.reports[row.guest_id]){const a=s.reports[row.host_id],b=s.reports[row.guest_id];if(a.ct!==b.ct||a.t!==b.t||a.ctKills!==b.ctKills||a.tKills!==b.tKills||Math.abs(a.elapsed-b.elapsed)>12)await voidMatch(row,s,'Result confirmation did not agree. No rank points changed.');else await finish(row,s,ct===t?.5:ct>t?1:0,'Both players confirmed the result.')}else{row.status='confirming';s.reportedAt=now}
  }
  await db.prepare('UPDATE prism_ranked_matches SET status=?,state=?,updated=? WHERE id=?').run(row.status,JSON.stringify(s),now,row.id);return{match:serial(row,s),profile:publicPrismProfile(await profile(uid))};
 },{lockKey:'prism:ranked'});
 if(rankSchema>=3)return response;const legacy=legacyRankResponse(response);if(legacy.ranks)legacy.ranks=PRISM_BASE_RANKS;return legacy;
}
