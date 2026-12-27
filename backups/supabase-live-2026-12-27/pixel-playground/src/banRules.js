import {createHash} from 'node:crypto';
export const MAX_BAN_DURATION_SECONDS = 365 * 24 * 60 * 60;

// Keep permanent bans represented by NULL so existing banned accounts retain
// their original behavior when the expiry column is added.
export function parseBanUpdate(body, fail) {
  if (Object.keys(body).some(key => !['id', 'banned', 'durationSeconds','reason'].includes(key)))
    fail('Ban changes require only an account id, ban status and optional duration.');
  if (!Number.isInteger(Number(body.id)) || Number(body.id) < 1)
    fail('Choose a valid account.');
  if (typeof body.banned !== 'boolean') fail('Invalid ban status.');
  const durationSeconds = body.durationSeconds === undefined ? 0 : body.durationSeconds;
  if (!Number.isInteger(durationSeconds) || durationSeconds < 0 || durationSeconds > MAX_BAN_DURATION_SECONDS)
    fail('Ban duration must be a whole number of seconds from 0 to 31536000.');
  if (!body.banned && durationSeconds !== 0) fail('Unbanning an account cannot include a duration.');
  if(body.reason!==undefined&&(typeof body.reason!=='string'||body.reason.trim().length<5||body.reason.trim().length>300||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(body.reason)))fail('Enter a moderation reason of 5–300 characters.');
  return {id:Number(body.id),banned:body.banned,durationSeconds,...body.reason!==undefined?{reason:body.reason.trim()}:{} };
}

export function isBanActive(user, now = Date.now()) {
  if (!user?.banned) return false;
  return user.ban_until == null || !Number.isFinite(Number(user.ban_until)) || Number(user.ban_until) > now;
}

export function banErrorMessage(user) { return 'This account is unavailable. Contact a site administrator.'; }

export async function releaseExpiredBans(db, now = Date.now()) {
  return db.prepare('UPDATE users SET banned=0,ban_until=NULL WHERE banned=1 AND ban_until IS NOT NULL AND ban_until<=?').run(now);
}

// Random browser profile IDs, never IP addresses or device fingerprints.
export const BROWSER_PROFILE_SCHEMA=`CREATE TABLE IF NOT EXISTS browser_profiles(browser_hash TEXT NOT NULL,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,created BIGINT NOT NULL,PRIMARY KEY(browser_hash,user_id));
CREATE INDEX IF NOT EXISTS browser_profiles_user ON browser_profiles(user_id);
CREATE TABLE IF NOT EXISTS deleted_browser_blocks(browser_hash TEXT NOT NULL,deleted_user_id INTEGER NOT NULL,deleted_username TEXT NOT NULL,blocked_at BIGINT NOT NULL,blocked_by INTEGER REFERENCES users(id) ON DELETE SET NULL,PRIMARY KEY(browser_hash,deleted_user_id));
CREATE INDEX IF NOT EXISTS deleted_browser_blocks_user ON deleted_browser_blocks(deleted_user_id);`;
export function browserProfileHash(req){
 const token=req.headers['x-pixel-browser'];
 return typeof token==='string'&&/^[a-f0-9]{64}$/.test(token)?createHash('sha256').update('pixel-browser-v1:'+token).digest('hex'):null;
}
export async function rememberBrowserProfile(db,hash,userId){
 if(hash)await db.prepare('INSERT OR IGNORE INTO browser_profiles(browser_hash,user_id,created) VALUES (?,?,?)').run(hash,userId,Date.now());
}
export async function browserBlock(db,hash,now=Date.now()){
 if(!hash)return null;
 const deleted=await db.prepare('SELECT deleted_user_id FROM deleted_browser_blocks WHERE browser_hash=? LIMIT 1').get(hash);
 if(deleted)return {ban_until:null,deleted:true,deleted_user_id:deleted.deleted_user_id};
 return await db.prepare('SELECT users.id AS source_user_id,users.ban_until FROM browser_profiles JOIN users ON browser_profiles.user_id=users.id WHERE browser_hash=? AND banned=1 AND (ban_until IS NULL OR ban_until>?) ORDER BY CASE WHEN ban_until IS NULL THEN 0 ELSE 1 END,ban_until DESC LIMIT 1').get(hash,now)||null;
}
export function browserBlockMessage(block){ return 'This account is unavailable. Contact a site administrator.'; }
