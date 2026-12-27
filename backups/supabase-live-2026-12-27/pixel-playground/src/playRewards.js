import {coinBalanceAfter} from './coins.js';
import {MAX_BOOST_MULTIPLIER} from './boosts.js';

export const PLAY_COINS_PER_MINUTE = 20;

/** Credit only a short server-observed interval after the previous active beat. */
export async function recordActivePlay({db, user, body, playableGames, boosts = {}, fail, now = Date.now()}) {
  if (!user) fail('Sign in to earn coins.', 401);
  if (typeof body?.active !== 'boolean' || !playableGames.includes(body.game))
    fail('Invalid playtime event.');

  return db.transaction(async () => {
    if(body.active){
      await db.prepare('INSERT OR IGNORE INTO player_presence(user_id,last_seen,game_id,game_seen) VALUES (?,?,?,?)').run(user.id,now,body.game,now);
      await db.prepare('UPDATE player_presence SET last_seen=?,game_id=?,game_seen=? WHERE user_id=?').run(now,body.game,now,user.id);
    }else await db.prepare('UPDATE player_presence SET game_id=NULL,game_seen=0 WHERE user_id=? AND game_id=?').run(user.id,body.game);
    const old = await db.prepare('SELECT * FROM playtime WHERE user_id=?').get(user.id);
    const elapsed = old ? now - Number(old.last_seen) : 0;
    const credit = old?.active && elapsed >= 0 && elapsed <= 45_000 ? Math.floor(elapsed / 1000) : 0;
    await db.prepare('INSERT OR IGNORE INTO playtime(user_id,seconds,last_seen,active) VALUES (?,?,?,?)').run(user.id, 0, now, 0);
    await db.prepare('UPDATE playtime SET seconds=seconds+?,last_seen=?,active=? WHERE user_id=?').run(credit, now, body.active ? 1 : 0, user.id);

    // This separate counter starts empty; historical playtime is never paid again.
    await db.prepare('INSERT OR IGNORE INTO play_earnings(user_id,seconds,total_coins) VALUES (?,?,?)').run(user.id, 0, 0);
    const earning = await db.prepare('SELECT * FROM play_earnings WHERE user_id=?').get(user.id);
    const seconds = earning.seconds + credit;
    const minutes = Math.floor(seconds / 60);
    const multiplier = Number.isInteger(boosts.coinMultiplier) && boosts.coinMultiplier >= 1 && boosts.coinMultiplier <= MAX_BOOST_MULTIPLIER ? boosts.coinMultiplier : 1;
    const account = await db.prepare('SELECT coins FROM users WHERE id=?').get(user.id);
    if (!account) fail('Account not found.', 404);
    const awarded = minutes * PLAY_COINS_PER_MINUTE * multiplier;
    const balance = coinBalanceAfter(account.coins, awarded, fail);
    coinBalanceAfter(earning.total_coins, awarded, fail);
    if (awarded) await db.prepare('UPDATE users SET coins=coins+? WHERE id=?').run(awarded, user.id);
    await db.prepare('UPDATE play_earnings SET seconds=?,total_coins=total_coins+? WHERE user_id=?').run(seconds % 60, awarded, user.id);
    const playtime = await db.prepare('SELECT seconds FROM playtime WHERE user_id=?').get(user.id);
    return {ok:true, coins:balance, awarded, seconds:playtime.seconds,
      earning:{secondsToNext:60 - seconds % 60, baseRate:PLAY_COINS_PER_MINUTE}};
  });
}
