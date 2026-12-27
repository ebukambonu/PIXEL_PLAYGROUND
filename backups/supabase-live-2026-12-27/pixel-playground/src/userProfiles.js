import {displayRole as resolveDisplayRole,canCustomizeBlooks} from './roles.js';
import {socialPreferences} from './socialFeatures.js';
import {resolveBoosts,moderatorBoosts} from './boosts.js';
import {getProfileBanner} from './profileBanners.js';
import {isBanActive} from './banRules.js';
import {previousUtcDay} from './dailyStreak.js';

// Bound SQL parameters; private results are never shared across requests.
const BATCH_SIZE=250;
const parseJSON=(value,fallback)=>{try{return JSON.parse(value);}catch{return fallback;}};
export function createUserProfiles({db,isAdmin}) {
  async function safeUsers(users) {
    const profiles=[];
    for(let offset=0;offset<users.length;offset+=BATCH_SIZE){
      const batch=users.slice(offset,offset+BATCH_SIZE),ids=batch.map(user=>user.id);
      const marks=ids.map(()=>'?').join(','),day=new Date().toISOString().slice(0,10);
      const admins=batch.filter(user=>isAdmin(user)||user.display_role==='moderator').map(user=>user.id);
      const [inventory,playtime,styles,boosts]=await Promise.all([
        db.prepare(`SELECT inventory.user_id,inventory.item_id,inventory.quantity,prefs.favourite,prefs.locked FROM inventory LEFT JOIN blook_preferences prefs ON prefs.user_id=inventory.user_id AND prefs.item_id=inventory.item_id WHERE inventory.user_id IN (${marks})`).all(...ids),
        db.prepare(`SELECT users.id AS user_id,COALESCE(playtime.seconds,0) AS seconds,COALESCE(daily_reward_totals.coins,0) AS daily_paid,rewards.user_id AS daily_claimed,COALESCE(streak.current_streak,0) AS daily_streak,COALESCE(streak.best_streak,0) AS best_daily_streak,streak.last_day AS streak_last_day FROM users LEFT JOIN playtime ON playtime.user_id=users.id LEFT JOIN daily_reward_totals ON daily_reward_totals.user_id=users.id AND daily_reward_totals.day=? LEFT JOIN rewards ON rewards.user_id=users.id AND rewards.day=? LEFT JOIN daily_login_streaks streak ON streak.user_id=users.id WHERE users.id IN (${marks})`).all(day,day,...ids),
        db.prepare('SELECT user_id,style FROM blook_styles WHERE '+batch.map(()=>'(user_id=? AND avatar=?)').join(' OR ')).all(...batch.flatMap(user=>[user.id,user.avatar])),
        admins.length?db.prepare('SELECT user_id,boosts FROM developer_boosts WHERE user_id IN ('+admins.map(()=>'?').join(',')+')').all(...admins):[],
      ]);
      const inventories=new Map(ids.map(id=>[id,[]]));
      for(const row of inventory)inventories.get(row.user_id)?.push(row);
      const timeById=new Map(playtime.map(row=>[row.user_id,row.seconds]));
      const styleById=new Map(styles.map(row=>[row.user_id,parseJSON(row.style,null)]));
      const boostsById=new Map(boosts.map(row=>[row.user_id,resolveBoosts(parseJSON(row.boosts,{}))]));
      for(const user of batch){
        const owned=inventories.get(user.id)||[];
        profiles.push({
          id:user.id,email:user.email,username:user.username,guideSeen:Boolean(user.guide_seen),
          dailyReward:(()=>{const row=playtime.find(r=>r.user_id===user.id);const paid=Number(row?.daily_paid||0),lastDay=row?.streak_last_day;const streak=lastDay===day||lastDay===previousUtcDay(day)?Number(row?.daily_streak||0):0;return {day,loginDay:lastDay||null,claimed:!!row?.daily_claimed,paid,remaining:Math.max(0,750-paid),streak,bestStreak:Number(row?.best_daily_streak||0)};})(),
          socialPreferences:socialPreferences(user.social_preferences),
          description:user.description||'',bannerTheme:getProfileBanner(user.profile_banner).id,
          created:user.created,displayRole:resolveDisplayRole(user),
          verified:Boolean(user.verified),banned:isBanActive(user),
          banUntil:user.ban_until==null?null:Number(user.ban_until),coins:user.coins,
          playtime:timeById.get(user.id)||0,avatar:user.avatar,
          avatarStyle:canCustomizeBlooks(user)?styleById.get(user.id)||null:null,theme:user.theme,admin:isAdmin(user),moderator:user.display_role==='moderator'&&!isAdmin(user),
          protected:user.role==='admin',boosts:isAdmin(user)?boostsById.get(user.id)||{}:user.display_role==='moderator'?moderatorBoosts(boostsById.get(user.id)||{}):{},earnedOP:Boolean(user.earned_op),
          avatarCounts:Object.fromEntries(owned.map(row=>[row.item_id,row.quantity])),
          inventory:owned.map(row=>row.item_id),
          favouriteBlooks:owned.filter(row=>row.favourite).map(row=>row.item_id),
          lockedBlooks:owned.filter(row=>row.locked).map(row=>row.item_id),
        });
      }
    }
    return profiles;
  }
  return {safeUsers,safeUser:async user=>user?(await safeUsers([user]))[0]:null};
}
