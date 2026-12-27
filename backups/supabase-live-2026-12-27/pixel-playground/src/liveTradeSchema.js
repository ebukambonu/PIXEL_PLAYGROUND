/** Separate state keeps existing completed trades readable during the upgrade. */
export async function ensureLiveTradeSchema(db){
 await db.exec(`CREATE TABLE IF NOT EXISTS live_trade_state(
  trade_id TEXT PRIMARY KEY REFERENCES trades(id),
  revision INTEGER NOT NULL DEFAULT 0,
  from_locked INTEGER NOT NULL DEFAULT 0,to_locked INTEGER NOT NULL DEFAULT 0,
  from_confirmed INTEGER NOT NULL DEFAULT 0,to_confirmed INTEGER NOT NULL DEFAULT 0,
  review_at BIGINT,from_seen BIGINT NOT NULL,to_seen BIGINT NOT NULL
 );`);
 await db.exec(`CREATE TABLE IF NOT EXISTS trade_history_hidden(
  trade_id TEXT NOT NULL REFERENCES trades(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at BIGINT NOT NULL,
  PRIMARY KEY(trade_id,user_id)
 );
 CREATE INDEX IF NOT EXISTS trade_history_hidden_user ON trade_history_hidden(user_id);`);
 // Trades without a state row retain the original immutable, asynchronous
 // offer protocol. Existing requests remain available when someone is offline.
}
