const CATEGORIES={bans:"(audit.action LIKE '%ban%' OR (audit.action='user update' AND audit.details LIKE '%\"banned\"%'))",deletions:"(audit.action LIKE '%deleted%' OR audit.action LIKE '%removed%')",coins:"(audit.action LIKE '%coin%' OR (audit.action='user update' AND audit.details LIKE '%\"coins\"%') OR (audit.action='developer cheat' AND audit.details LIKE '%\"coins\"%'))",boosts:"(audit.action LIKE '%boost%' OR audit.action LIKE '%cheat%' OR audit.action LIKE '%daily%')"};
const SAFE_KEYS=new Set(['id','username','coins','banned','durationSeconds','banUntil','scope','action','amount','boosts','boostExpires','requestId','status','report','count','affectedPlayers','resetClaims','reason','roomId']);
export async function readAdminAudit({db,user,query,fail,isAdmin}){
 const actor=await db.prepare('SELECT * FROM users WHERE id=?').get(user.id);if(!actor||actor.banned||!isAdmin(actor))fail('Administrator access required.',403);
 const category=query.get('category')||'all',before=query.get('before');
 if(!['all',...Object.keys(CATEGORIES)].includes(category)||before!==null&&(!/^[1-9]\d*$/.test(before)||!Number.isSafeInteger(Number(before))))fail('Invalid audit filter.');
 const where=[...(category==='all'?[]:[CATEGORIES[category]]),...(before?['audit.id<?']:[])];
 const rows=await db.prepare('SELECT audit.id,audit.action,audit.details,audit.created,users.username AS actor FROM audit LEFT JOIN users ON users.id=audit.actor'+(where.length?' WHERE '+where.join(' AND '):'')+' ORDER BY audit.id DESC LIMIT 51').all(...(before?[Number(before)]:[]));
 const entries=rows.slice(0,50).map(row=>{let details={};try{const parsed=JSON.parse(row.details);details=Object.fromEntries(Object.entries(parsed).filter(([key])=>SAFE_KEYS.has(key)));}catch{}return {id:row.id,action:row.action.replace(/\bblook\b/gi,'avatar'),actor:row.actor||'Deleted account / system',created:row.created,details};});
 return {entries,hasMore:rows.length>50,nextBefore:entries.at(-1)?.id||null};
}
