export const RESERVED_ACCOUNT_NAMES=new Set(['somkene','kamneto']);
export const RESERVED_ACCOUNT_SCHEMA=`CREATE TABLE IF NOT EXISTS reserved_account_names(
  username TEXT PRIMARY KEY,claimed_user_id INTEGER NOT NULL,claimed_at BIGINT NOT NULL
);`;

// No foreign key: deleting an owner must not free their reserved identity.
export async function reserveAccountName(db,user,now=Date.now()) {
  const name=user.username.toLowerCase();
  if(RESERVED_ACCOUNT_NAMES.has(name))await db.prepare('INSERT OR IGNORE INTO reserved_account_names(username,claimed_user_id,claimed_at) VALUES (?,?,?)').run(name,user.id,now);
}
export async function migrateReservedAccountNames(db) {
  // Existing accounts remain authoritative; never reassign their identities.
  const rows=await db.prepare('SELECT id,username FROM users WHERE LOWER(username) IN (?,?)').all(...RESERVED_ACCOUNT_NAMES);
  for(const user of rows)await reserveAccountName(db,user);
  // Preserve identities that had already been deleted before this upgrade.
  const deleted=await db.prepare("SELECT details FROM audit WHERE action='account deleted' ORDER BY id").all();
  for(const row of deleted){
    let account;try{account=JSON.parse(row.details);}catch{continue;}
    if(typeof account?.username==='string'&&Number.isSafeInteger(account.id)&&account.id>0)await reserveAccountName(db,account);
  }
}
