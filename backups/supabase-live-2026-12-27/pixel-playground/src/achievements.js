import {PACK_COMPLETION_BADGES} from './packCompletion.js';
export const ACHIEVEMENTS=Object.freeze([
 {id:'collector',name:'Collector',description:'Collect 10 different avatars.',icon:'🎒',metric:'collectionCount',target:10},
 {id:'curator',name:'Curator',description:'Collect 50 different avatars.',icon:'💎',metric:'collectionCount',target:50},
 {id:'regular',name:'Arcade Regular',description:'Play actively for one hour.',icon:'⏱️',metric:'playtimeSeconds',target:3600},
 {id:'explorer',name:'Game Explorer',description:'Record scores in three different games.',icon:'🧭',metric:'gamesPlayed',target:3},
 {id:'high-score',name:'High Scorer',description:'Record a score of at least 1,000.',icon:'🏆',metric:'bestScore',target:1000},
 {id:'social',name:'Good Company',description:'Make five friends.',icon:'🤝',metric:'friendCount',target:5},
]);
export async function profileAchievements(db,id,stats,now=Date.now()){
 const scores=await db.prepare('SELECT COUNT(DISTINCT game) AS games,MAX(score) AS best FROM scores WHERE user_id=?').get(id);
 const metrics={...stats,gamesPlayed:Number(scores?.games||0),bestScore:Number(scores?.best||0)};
 return db.transaction(async()=>{
  if(!await db.prepare('SELECT id FROM users WHERE id=?').get(id))return [];
  for(const badge of ACHIEVEMENTS)if(metrics[badge.metric]>=badge.target)await db.prepare('INSERT OR IGNORE INTO player_achievements(user_id,badge_id,earned_at) VALUES (?,?,?)').run(id,badge.id,now);
  const earned=await db.prepare('SELECT badge_id,earned_at FROM player_achievements WHERE user_id=? ORDER BY earned_at,badge_id').all(id);
  const badges=new Map([...ACHIEVEMENTS,...PACK_COMPLETION_BADGES].map(badge=>{const {items,...visible}=badge;return [badge.id,visible];}));
  return earned.filter(row=>badges.has(row.badge_id)).map(row=>({...badges.get(row.badge_id),earnedAt:Number(row.earned_at)}));
 });
}
