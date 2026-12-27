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
