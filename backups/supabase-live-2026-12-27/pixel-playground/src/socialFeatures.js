import {createHash,randomUUID} from 'node:crypto';
export const SOCIAL_DEFAULTS=Object.freeze({sharePlaying:false,messageRequests:false,notifyMessages:true,notifyRequests:true,notifyFriends:true,notifyTrades:true,notifyAnnouncements:true});
export function socialPreferences(value){let parsed=value;try{if(typeof value==='string')parsed=JSON.parse(value);}catch{parsed={};}return Object.fromEntries(Object.entries(SOCIAL_DEFAULTS).map(([key,fallback])=>[key,typeof parsed?.[key]==='boolean'?parsed[key]:fallback]));}
export const SOCIAL_FEATURE_SCHEMA=`
CREATE TABLE IF NOT EXISTS contact_controls(owner_id INTEGER NOT NULL REFERENCES users(id),target_id INTEGER NOT NULL REFERENCES users(id),blocked INTEGER NOT NULL DEFAULT 0,muted INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(owner_id,target_id),CHECK(owner_id<>target_id));
CREATE INDEX IF NOT EXISTS contact_controls_target ON contact_controls(target_id,blocked);
CREATE TABLE IF NOT EXISTS chat_requests(id TEXT PRIMARY KEY,user_low INTEGER NOT NULL REFERENCES users(id),user_high INTEGER NOT NULL REFERENCES users(id),requester_id INTEGER NOT NULL REFERENCES users(id),request_id TEXT NOT NULL,note TEXT NOT NULL,note_hash TEXT NOT NULL,status TEXT NOT NULL,created_at BIGINT NOT NULL,updated_at BIGINT NOT NULL,UNIQUE(requester_id,request_id),CHECK(status IN ('pending','accepted','declined','cancelled')));
CREATE INDEX IF NOT EXISTS chat_requests_pair_status ON chat_requests(user_low,user_high,status);
CREATE INDEX IF NOT EXISTS chat_requests_recipient ON chat_requests(status,user_low,user_high,created_at);
CREATE TABLE IF NOT EXISTS direct_message_deliveries(user_low INTEGER NOT NULL REFERENCES users(id),user_high INTEGER NOT NULL REFERENCES users(id),recipient_id INTEGER NOT NULL REFERENCES users(id),through_id INTEGER NOT NULL DEFAULT 0,updated_at BIGINT NOT NULL,PRIMARY KEY(user_low,user_high,recipient_id));
CREATE TABLE IF NOT EXISTS player_achievements(user_id INTEGER NOT NULL REFERENCES users(id),badge_id TEXT NOT NULL,earned_at BIGINT NOT NULL,PRIMARY KEY(user_id,badge_id));`;
export async function ensureSocialFeatureColumns(db){
 for(const [table,columns] of [['users',[['social_preferences',"TEXT NOT NULL DEFAULT '{}'"],['guide_seen','INTEGER NOT NULL DEFAULT 0']]],['player_presence',[['game_id','TEXT'],['game_seen','BIGINT NOT NULL DEFAULT 0']]],['profile_reports',[['evidence',"TEXT NOT NULL DEFAULT ''"],['resolution',"TEXT NOT NULL DEFAULT ''"]]],['profile_report_receipts',[['evidence',"TEXT NOT NULL DEFAULT ''"]]]]){
  const existing=db.postgres?null:await db.prepare(`PRAGMA table_info(${table})`).all();
  for(const [name,type]of columns)if(db.postgres||!existing.some(column=>column.name===name))await db.exec(`ALTER TABLE ${table} ADD COLUMN ${db.postgres?'IF NOT EXISTS ':''}${name} ${type}`);
 }
}
export const contactBlocked=async(db,a,b)=>!!await db.prepare('SELECT 1 AS blocked FROM contact_controls WHERE ((owner_id=? AND target_id=?) OR (owner_id=? AND target_id=?)) AND blocked=1').get(a,b,b,a);
export async function canChat(db,a,b){
 if(a===b||await contactBlocked(db,a,b))return false;const low=Math.min(a,b),high=Math.max(a,b);
 return !!await db.prepare("SELECT 1 AS allowed FROM social_connections WHERE user_low=? AND user_high=? AND status='accepted' UNION ALL SELECT 1 AS allowed FROM chat_requests WHERE user_low=? AND user_high=? AND status='accepted' LIMIT 1").get(low,high,low,high);
}

// One shared policy for new chat messages. Links are intentionally allowed.
export const CHAT_FILTER_SCHEMA=`CREATE TABLE IF NOT EXISTS chat_filter_events(id TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,fingerprint TEXT NOT NULL,created BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS chat_filter_events_user_created ON chat_filter_events(user_id,created);`;
const FILTER_WORDS=['fuck','fucks','fucked','fucking','fucker','fuckers','motherfucker','motherfuckers','shit','shits','shitty','shitting','bullshit','bitch','bitches','bitching','ass','asshole','assholes','bastard','bastards','dick','dicks','dickhead','cock','cocks','cunt','cunts','piss','pissed','pussy','wanker','wankers','bollocks','twat','damn','crap','fag','fags','faggot','faggots','nigger','niggers','nigga','niggas','retard','retarded','tranny','chink','kike'];
const FILTER_SEPARATOR='[\\s._*~\\-]*';
const FILTER_PATTERN=new RegExp('(?<![\\p{L}\\p{N}])(?:'+FILTER_WORDS.map(word=>[...word].map(c=>c+'+').join(FILTER_SEPARATOR)).join('|')+')(?![\\p{L}\\p{N}])','iu');
export function normalizedChat(value){return String(value).normalize('NFKC').normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu,'').toLowerCase();}
export function validateChatContent(content,fail,policy=defaultChatFilterPolicy()){
 const normal=normalizedChat(content);if(!normal.trim())fail('Please write a message.');
 const mapped=normal.replace(/[013457@$]/g,c=>({'0':'o','1':'i','3':'e','4':'a','5':'s','7':'t','@':'a','$':'s'}[c])).replace(/!(?=[a-z])/g,'i').replace(/([a-z])\1{2,}/g,'$1$1');
 const masked=normal.replace(/f[*#]{2,}k?/g,'fuck').replace(/sh[*#]+t/g,'shit').replace(/b[*#]+tch/g,'bitch');
 const pattern=chatWordPattern(policy);
 if(policy.profanityEnabled&&(pattern?.test(normal.replace(/\b\d+|\d+\b/g,''))||pattern?.test(mapped)||pattern?.test(masked)))fail('Please edit your message. Swearing and slurs are not allowed.');
 if(policy.spamEnabled&&(/(.)\1{19,}/u.test(normal)||/\b([\p{L}\p{N}]{2,})(?:[\s,.!?]+\1){7,}\b/iu.test(normal)))fail('Please shorten the repeated text in your message.');
}
export async function checkChatSpam(db,{userId,content,channel,requestId,now=Date.now()},fail){
 const policy=await getChatFilterPolicy(db);validateChatContent(content,fail,policy);if(!policy.spamEnabled)return;
 const id=requestId?createHash('sha256').update(userId+'|'+channel+'|'+requestId).digest('hex'):randomUUID();
 await db.prepare('DELETE FROM chat_filter_events WHERE created<?').run(now-120000);
 if(await db.prepare('SELECT id FROM chat_filter_events WHERE id=?').get(id))return;
 const fingerprint=createHash('sha256').update(normalizedChat(content).replace(/[\p{P}\p{Z}\s]+/gu,'')).digest('hex');
 const rows=await db.prepare('SELECT fingerprint,created FROM chat_filter_events WHERE user_id=? AND created>? ORDER BY created ASC').all(userId,now-120000);
 const same=rows.filter(row=>row.fingerprint===fingerprint&&Number(row.created)>now-policy.duplicateWindowSeconds*1000),burst=rows.filter(row=>Number(row.created)>now-policy.burstWindowSeconds*1000);
 const minute=rows.filter(row=>Number(row.created)>now-60000);
 if(same.length>=policy.duplicateLimit||burst.length>=policy.burstLimit||minute.length>=policy.minuteLimit)throw Object.assign(new Error('Please slow down. Repeated messages and chat flooding are not allowed.'),{status:429,retryAfter:same.length>=policy.duplicateLimit?policy.duplicateWindowSeconds:burst.length>=policy.burstLimit?policy.burstWindowSeconds:60});
 await db.prepare('INSERT INTO chat_filter_events(id,user_id,fingerprint,created) VALUES (?,?,?,?)').run(id,userId,fingerprint,now);
}

export function defaultChatFilterPolicy(){return {profanityEnabled:true,spamEnabled:true,blockedWords:[...FILTER_WORDS],allowedWords:[],duplicateLimit:2,duplicateWindowSeconds:30,burstLimit:5,burstWindowSeconds:5,minuteLimit:20};}
export function validateChatFilterPolicy(value,fail){
 const defaults=defaultChatFilterPolicy();if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!Object.hasOwn(defaults,key)))fail('Invalid filter settings.');
 const result={...defaults,...value};
 for(const key of ['profanityEnabled','spamEnabled'])if(typeof result[key]!=='boolean')fail('Choose a valid filter switch.');
 for(const key of ['blockedWords','allowedWords']){if(!Array.isArray(result[key])||result[key].length>200||result[key].some(word=>typeof word!=='string'||!(/^[a-zA-Z ]{1,30}$/).test(word)||!word.trim()))fail('Use up to 200 words or short phrases, with letters and spaces only.');result[key]=[...new Set(result[key].map(word=>word.trim().toLowerCase().replace(/ +/g,' ')))];}
 for(const[key,min,max]of [['duplicateLimit',1,10],['duplicateWindowSeconds',10,120],['burstLimit',2,20],['burstWindowSeconds',1,10],['minuteLimit',5,120]])if(!Number.isInteger(result[key])||result[key]<min||result[key]>max)fail('Spam limits are outside the supported range.');
 return result;
}
export async function getChatFilterPolicy(db){const row=await db.prepare("SELECT value FROM settings WHERE key='chatFilterPolicy'").get();try{return row?validateChatFilterPolicy(JSON.parse(row.value),message=>{throw Error(message)}):defaultChatFilterPolicy()}catch{return defaultChatFilterPolicy()}}
let wordPolicyKey='',wordPolicyPattern=null;
function chatWordPattern(policy){const allow=new Set(policy.allowedWords.map(word=>word.replace(/ /g,'')));const words=policy.blockedWords.map(word=>word.replace(/ /g,'')).filter(word=>!allow.has(word));const key=JSON.stringify(words);if(key!==wordPolicyKey){wordPolicyKey=key;wordPolicyPattern=words.length?new RegExp('(?<![\\p{L}\\p{N}])(?:'+words.map(word=>[...word].map(c=>c+'+').join(FILTER_SEPARATOR)).join('|')+')(?![\\p{L}\\p{N}])','iu'):null;}return wordPolicyPattern;}
