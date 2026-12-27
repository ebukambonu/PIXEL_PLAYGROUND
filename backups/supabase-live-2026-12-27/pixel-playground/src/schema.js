import {EXPANSION_SCHEMA} from './communityExpansion.js';
import {RELIABILITY_SCHEMA} from './reliability.js';
import {SOCIAL_FEATURE_SCHEMA,ensureSocialFeatureColumns} from './socialFeatures.js';
import {ensureLiveTradeSchema} from './liveTradeSchema.js';
import {PROFILE_REPORT_SCHEMA_SQL} from './profileReports.js';
import {RESERVED_ACCOUNT_SCHEMA} from './reservedAccounts.js';

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, username TEXT UNIQUE NOT NULL, password TEXT NOT NULL, verified INTEGER DEFAULT 0, banned INTEGER DEFAULT 0, ban_until BIGINT, coins INTEGER DEFAULT 500, avatar TEXT DEFAULT '👾', theme TEXT DEFAULT 'midnight', role TEXT DEFAULT 'player', display_role TEXT DEFAULT 'gamer', earned_op INTEGER DEFAULT 0, description TEXT NOT NULL DEFAULT '', profile_banner TEXT NOT NULL DEFAULT 'arcade', created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS starter_blook_grants(user_id INTEGER PRIMARY KEY REFERENCES users(id),item_id TEXT NOT NULL,previous_avatar TEXT NOT NULL,previous_quantity INTEGER NOT NULL DEFAULT 0,created_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS social_connections(user_low INTEGER NOT NULL REFERENCES users(id),user_high INTEGER NOT NULL REFERENCES users(id),requested_by INTEGER NOT NULL REFERENCES users(id),status TEXT NOT NULL,created_at BIGINT NOT NULL,updated_at BIGINT NOT NULL,PRIMARY KEY(user_low,user_high),CHECK(user_low<user_high),CHECK(requested_by=user_low OR requested_by=user_high),CHECK(status IN ('pending','accepted')));
CREATE INDEX IF NOT EXISTS social_connections_high_status ON social_connections(user_high,status);
CREATE INDEX IF NOT EXISTS social_connections_low_status ON social_connections(user_low,status);
CREATE TABLE IF NOT EXISTS direct_messages(id INTEGER PRIMARY KEY,user_low INTEGER NOT NULL REFERENCES users(id),user_high INTEGER NOT NULL REFERENCES users(id),sender_id INTEGER NOT NULL REFERENCES users(id),content TEXT NOT NULL,created_at BIGINT NOT NULL,request_id TEXT NOT NULL,UNIQUE(sender_id,request_id),CHECK(user_low<user_high),CHECK(sender_id=user_low OR sender_id=user_high));
CREATE INDEX IF NOT EXISTS direct_messages_pair_id ON direct_messages(user_low,user_high,id);
CREATE TABLE IF NOT EXISTS direct_message_reads(user_low INTEGER NOT NULL REFERENCES users(id),user_high INTEGER NOT NULL REFERENCES users(id),reader_id INTEGER NOT NULL REFERENCES users(id),through_id INTEGER NOT NULL DEFAULT 0,cleared_through_id INTEGER NOT NULL DEFAULT 0,updated_at BIGINT NOT NULL,PRIMARY KEY(user_low,user_high,reader_id),CHECK(user_low<user_high),CHECK(reader_id=user_low OR reader_id=user_high),CHECK(through_id>=0),CHECK(cleared_through_id>=0));
CREATE INDEX IF NOT EXISTS direct_messages_created ON direct_messages(created_at,id);
CREATE INDEX IF NOT EXISTS direct_messages_pair_created ON direct_messages(user_low,user_high,created_at,id);
CREATE TABLE IF NOT EXISTS direct_message_state(user_low INTEGER NOT NULL REFERENCES users(id),user_high INTEGER NOT NULL REFERENCES users(id),revision INTEGER NOT NULL DEFAULT 0,updated_at BIGINT NOT NULL,PRIMARY KEY(user_low,user_high),CHECK(user_low<user_high));
CREATE TABLE IF NOT EXISTS direct_message_sequence(id INTEGER PRIMARY KEY,high_watermark BIGINT NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS direct_message_tombstones(sender_id INTEGER NOT NULL REFERENCES users(id),request_id TEXT NOT NULL,user_low INTEGER NOT NULL REFERENCES users(id),user_high INTEGER NOT NULL REFERENCES users(id),message_id INTEGER NOT NULL,expires_at BIGINT NOT NULL,PRIMARY KEY(sender_id,request_id));
CREATE INDEX IF NOT EXISTS direct_message_tombstones_expiry ON direct_message_tombstones(expires_at);
CREATE TABLE IF NOT EXISTS playtime(user_id INTEGER NOT NULL UNIQUE REFERENCES users(id), seconds INTEGER DEFAULT 0, last_seen BIGINT NOT NULL, active INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS blook_styles(user_id INTEGER REFERENCES users(id), avatar TEXT NOT NULL, style TEXT NOT NULL, PRIMARY KEY(user_id,avatar));
CREATE TABLE IF NOT EXISTS developer_boosts(user_id INTEGER NOT NULL UNIQUE REFERENCES users(id), boosts TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id), expires INTEGER);
CREATE TABLE IF NOT EXISTS verifications(token TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id), expires INTEGER);
CREATE TABLE IF NOT EXISTS rooms(id INTEGER PRIMARY KEY, name TEXT UNIQUE, description TEXT);
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, room_id INTEGER REFERENCES rooms(id), user_id INTEGER REFERENCES users(id), content TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS inventory(user_id INTEGER REFERENCES users(id), item_id TEXT, quantity INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(user_id,item_id));
CREATE TABLE IF NOT EXISTS blook_preferences(user_id INTEGER NOT NULL REFERENCES users(id),item_id TEXT NOT NULL,favourite INTEGER NOT NULL DEFAULT 0,locked INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(user_id,item_id));
CREATE TABLE IF NOT EXISTS purchases(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), item_id TEXT, cost INTEGER, created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS pack_openings(request_id TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id), pack_id TEXT NOT NULL, item_id TEXT NOT NULL, cost INTEGER NOT NULL, duplicate INTEGER DEFAULT 0, refund INTEGER DEFAULT 0, created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS pack_batches(request_id TEXT PRIMARY KEY,user_id INTEGER REFERENCES users(id),pack_id TEXT NOT NULL,count INTEGER NOT NULL,results TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS avatar_sales(request_id TEXT PRIMARY KEY,user_id INTEGER REFERENCES users(id),item_id TEXT NOT NULL,coins INTEGER NOT NULL,quantity INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS poll_votes(poll_id TEXT NOT NULL,user_id INTEGER REFERENCES users(id),choice INTEGER NOT NULL,PRIMARY KEY(poll_id,user_id));
CREATE TABLE IF NOT EXISTS daily_reward_totals(user_id INTEGER NOT NULL REFERENCES users(id),day TEXT NOT NULL,coins INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(user_id,day));
CREATE TABLE IF NOT EXISTS rewards(user_id INTEGER REFERENCES users(id), day TEXT, PRIMARY KEY(user_id,day));
CREATE TABLE IF NOT EXISTS daily_login_streaks(user_id INTEGER PRIMARY KEY REFERENCES users(id),last_day TEXT NOT NULL,current_streak INTEGER NOT NULL DEFAULT 0,best_streak INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS scores(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), game TEXT, score INTEGER, created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS laser_rooms(code TEXT PRIMARY KEY,owner_id TEXT NOT NULL,state TEXT NOT NULL,updated_at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS laser_rooms_updated_at ON laser_rooms(updated_at);
CREATE INDEX IF NOT EXISTS laser_rooms_owner_updated_at ON laser_rooms(owner_id,updated_at);
CREATE TABLE IF NOT EXISTS trades(id TEXT PRIMARY KEY,request_id TEXT NOT NULL,from_user INTEGER NOT NULL REFERENCES users(id),to_user INTEGER NOT NULL REFERENCES users(id),offer TEXT NOT NULL,request TEXT NOT NULL,status TEXT NOT NULL,created_at BIGINT NOT NULL,expires_at BIGINT NOT NULL,completed_at BIGINT,UNIQUE(from_user,request_id));
CREATE INDEX IF NOT EXISTS trades_recipient_status ON trades(to_user,status);
CREATE INDEX IF NOT EXISTS trades_sender_status ON trades(from_user,status);
CREATE TABLE IF NOT EXISTS player_presence(user_id INTEGER PRIMARY KEY REFERENCES users(id),last_seen BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS player_presence_last_seen ON player_presence(last_seen);
CREATE TABLE IF NOT EXISTS play_earnings(user_id INTEGER PRIMARY KEY REFERENCES users(id),seconds INTEGER NOT NULL DEFAULT 0,total_coins INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS rate_limits(key TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS rate_limits_key_expires ON rate_limits(key, expires);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, actor INTEGER REFERENCES users(id), action TEXT, details TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP);
${PROFILE_REPORT_SCHEMA_SQL}
${RESERVED_ACCOUNT_SCHEMA}
${SOCIAL_FEATURE_SCHEMA}`;

export const PERFORMANCE_INDEX_SQL=`
CREATE INDEX IF NOT EXISTS messages_room_recent ON messages(room_id,id DESC);
CREATE INDEX IF NOT EXISTS users_coin_ranking ON users(banned,coins DESC,username);
CREATE INDEX IF NOT EXISTS inventory_item_quantities ON inventory(item_id,quantity);
CREATE INDEX IF NOT EXISTS scores_game_user_score ON scores(game,user_id,score DESC);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
CREATE INDEX IF NOT EXISTS verifications_expiry ON verifications(expires);
CREATE INDEX IF NOT EXISTS users_username_lookup ON users(LOWER(username));
CREATE INDEX IF NOT EXISTS rate_limits_expiry ON rate_limits(expires);`;

export async function ensureSchema(db) {
  await db.exec(SCHEMA_SQL);
  await db.exec(RELIABILITY_SCHEMA);
  await db.exec(EXPANSION_SCHEMA);
  await ensureLiveTradeSchema(db);
  if (db.postgres) {
    await db.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS ban_until BIGINT');
    await db.exec("ALTER TABLE direct_message_reads ADD COLUMN IF NOT EXISTS cleared_through_id INTEGER NOT NULL DEFAULT 0");
    await db.exec("ALTER TABLE users ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT ''");
    await db.exec("ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_banner TEXT NOT NULL DEFAULT 'arcade'");
    // Existing wallets and receipts were PostgreSQL INTEGER (32-bit). Retain
    // their values while allowing balances above both one million and 2^31.
    for (const [table, columns] of [
      ['users', ['coins']],
      ['purchases', ['cost']],
      ['pack_openings', ['cost', 'refund']],
      ['avatar_sales', ['coins']],
      ['play_earnings', ['total_coins']],
    ]) for (const column of columns)
      await db.exec(`ALTER TABLE ${table} ALTER COLUMN ${column} TYPE BIGINT`);
    await db.exec("ALTER TABLE avatar_sales ADD COLUMN IF NOT EXISTS quantity INTEGER NOT NULL DEFAULT 1");
    await db.exec("ALTER TABLE inventory ADD COLUMN IF NOT EXISTS quantity INTEGER NOT NULL DEFAULT 1");
    await db.exec(
      "ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT DEFAULT 'player'",
    );
    await db.exec(
      "ALTER TABLE users ADD COLUMN IF NOT EXISTS display_role TEXT DEFAULT 'gamer'",
    );
    const hadEarnedOP = await db
      .prepare(
        "SELECT 1 AS present FROM information_schema.columns WHERE table_schema='pixel_playground' AND table_name='users' AND column_name='earned_op'",
      )
      .get();
    await db.exec(
      "ALTER TABLE users ADD COLUMN IF NOT EXISTS earned_op INTEGER DEFAULT 0",
    );
    if (!hadEarnedOP)
      await db
        .prepare("UPDATE users SET display_role='owner' WHERE role='admin'")
        .run();
  } else {
    const directReadColumns=await db.prepare("PRAGMA table_info(direct_message_reads)").all();
    if(!directReadColumns.some(column=>column.name==='cleared_through_id'))await db.exec("ALTER TABLE direct_message_reads ADD COLUMN cleared_through_id INTEGER NOT NULL DEFAULT 0");
    const saleColumns=await db.prepare("PRAGMA table_info(avatar_sales)").all();
    if(!saleColumns.some(column=>column.name==='quantity'))await db.exec("ALTER TABLE avatar_sales ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1");
    const inventoryColumns=await db.prepare("PRAGMA table_info(inventory)").all();
    if(!inventoryColumns.some(column=>column.name==='quantity'))await db.exec("ALTER TABLE inventory ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1");
    const columns = await db.prepare("PRAGMA table_info(users)").all();
    if (!columns.some((column) => column.name === 'ban_until'))
      await db.exec('ALTER TABLE users ADD COLUMN ban_until BIGINT');
    if (!columns.some((column) => column.name === "profile_banner"))
      await db.exec("ALTER TABLE users ADD COLUMN profile_banner TEXT NOT NULL DEFAULT 'arcade'");
    if (!columns.some((column) => column.name === "description"))
      await db.exec("ALTER TABLE users ADD COLUMN description TEXT NOT NULL DEFAULT ''");
    if (!columns.some((column) => column.name === "earned_op"))
      await db.exec("ALTER TABLE users ADD COLUMN earned_op INTEGER DEFAULT 0");
    if (!columns.some((column) => column.name === "display_role"))
      await db.exec(
        "ALTER TABLE users ADD COLUMN display_role TEXT DEFAULT 'gamer'",
      );
    if (!columns.some((column) => column.name === "role")) {
      await db.exec("ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'player'");
      // Upgrade only existing legacy owners, never newly registered email claims.
      await db
        .prepare(
          "UPDATE users SET role='admin' WHERE email=? OR (email=? AND verified=1)",
        )
        .run(
          "somkene.ebukambonu@millburnacademy.org.uk",
          "kamneto.ebukambonu@millburnacademy.org.uk",
        );
    }
    if (!columns.some((column) => column.name === "earned_op"))
      await db
        .prepare("UPDATE users SET display_role='owner' WHERE role='admin'")
        .run();
  }
  // A legacy users table needs the column before this index can be created.
  await db.exec('CREATE INDEX IF NOT EXISTS users_ban_expiry ON users(ban_until) WHERE banned=1 AND ban_until IS NOT NULL');
  // Legacy inventory tables need their quantity column before its index.
  await db.exec(PERFORMANCE_INDEX_SQL);
  await ensureSocialFeatureColumns(db);
}
