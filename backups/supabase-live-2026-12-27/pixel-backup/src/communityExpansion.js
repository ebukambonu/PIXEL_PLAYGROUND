import {GROUP_CHAT_SCHEMA,handleGroupChat} from './groupChatsBackend.js';
import {randomUUID} from 'node:crypto';
import {contactBlocked} from './socialFeatures.js';
import {coinBalanceAfter} from './coins.js';
export const EXPANSION_SCHEMA=`
CREATE TABLE IF NOT EXISTS friend_groups(id TEXT PRIMARY KEY,name TEXT NOT NULL,owner_id INTEGER REFERENCES users(id),created_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS friend_group_members(group_id TEXT REFERENCES friend_groups(id),user_id INTEGER REFERENCES users(id),status TEXT NOT NULL,read_at BIGINT NOT NULL DEFAULT 0,PRIMARY KEY(group_id,user_id));
CREATE INDEX IF NOT EXISTS friend_group_member_user ON friend_group_members(user_id,status);
CREATE TABLE IF NOT EXISTS friend_group_messages(id TEXT PRIMARY KEY,group_id TEXT REFERENCES friend_groups(id),sender_id INTEGER REFERENCES users(id),content TEXT NOT NULL,created_at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS challenge_scores_date ON scores(user_id,created);
CREATE INDEX IF NOT EXISTS challenge_packs_date ON pack_openings(user_id,created);
CREATE INDEX IF NOT EXISTS friend_group_message_page ON friend_group_messages(group_id,created_at,id);
CREATE TABLE IF NOT EXISTS daily_challenge_claims(user_id INTEGER REFERENCES users(id),day TEXT NOT NULL,challenge_id TEXT NOT NULL,PRIMARY KEY(user_id,day,challenge_id));
${GROUP_CHAT_SCHEMA}`;
import {seasonAt} from './communityExpansionCatalog.js';
const definitions=[{id:'play',title:'Arcade warm-up',description:'Finish a game and submit a score.',target:1,reward:50},{id:'explore',title:'Try something different',description:'Submit scores in three different games.',target:3,reward:100},{id:'collect',title:'Fresh discoveries',description:'Open three packs.',target:3,reward:75}];
export async function handleExpansion({db,user,path,method,body={},query,fail,rate,safeUser,now=Date.now()}){
 if(!path.startsWith('/groups')&&path!='/daily-challenges')return null;
 if(!user)fail('Sign in first.',401);
 if(path.startsWith('/groups'))return handleGroupChat({db,user,path,method,body,query,fail,rate,now});
 const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=max?v.trim():fail('Enter valid text.');
 if(path==='/daily-challenges'){
  if(!['GET','POST'].includes(method))fail('Method not allowed.',405);
  const day=new Date(now).toISOString().slice(0,10);
  const progress=async()=>{
   const score=await db.prepare('SELECT COUNT(*) AS played,COUNT(DISTINCT game) AS games FROM scores WHERE user_id=? AND created>=? AND created<?').get(user.id,day, new Date(Date.parse(day)+86400000).toISOString().slice(0,10));
   const packs=await db.prepare('SELECT COUNT(*) AS count FROM pack_openings WHERE user_id=? AND created>=? AND created<?').get(user.id,day,new Date(Date.parse(day)+86400000).toISOString().slice(0,10));
   const claimed=await db.prepare('SELECT challenge_id FROM daily_challenge_claims WHERE user_id=? AND day=?').all(user.id,day);
   return definitions.map(d=>({...d,progress:Math.min(d.target,Number(d.id==='play'?score.played:d.id==='explore'?score.games:packs.count)),claimed:claimed.some(c=>c.challenge_id===d.id)}));
  };
  if(method==='POST')await db.transaction(async()=>{
   const challenge=(await progress()).find(c=>c.id===body.id);if(!challenge||challenge.progress<challenge.target)fail('Complete this challenge first.',409);
   const inserted=await db.prepare('INSERT OR IGNORE INTO daily_challenge_claims(user_id,day,challenge_id) VALUES (?,?,?)').run(user.id,day,challenge.id);
   if(inserted.changes){const account=await db.prepare('SELECT coins FROM users WHERE id=?').get(user.id);coinBalanceAfter(account.coins,challenge.reward,fail);await db.prepare('UPDATE users SET coins=coins+? WHERE id=?').run(challenge.reward,user.id);}
  });
  return {day,resetsAt:Date.parse(day)+86400000,season:seasonAt(now),challenges:await progress(),...(method==='POST'?{user:await safeUser(await db.prepare('SELECT * FROM users WHERE id=?').get(user.id))}:{})};
 }
 if(!['GET','POST','PATCH','DELETE'].includes(method))fail('Method not allowed.',405);
 if(method!=='GET')await rate('groups:'+user.id,30,60000);
 return null;
}
