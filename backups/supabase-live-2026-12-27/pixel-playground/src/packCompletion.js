import {PACKS,PACK_AVATARS} from './avatarPacks.js';
import {EVENT_PACKS,EVENT_AVATARS} from './eventCatalog.js';
const avatars=[...PACK_AVATARS,...EVENT_AVATARS];
export const PACK_COMPLETION_BADGES=Object.freeze([...PACKS,...EVENT_PACKS].map(pack=>({id:'pack-complete:'+pack.id,packId:pack.id,name:pack.name+' Master',description:'Collect every avatar in '+pack.name+', including OP. Permanent once claimed.',icon:pack.value,kind:'pack-completion',items:avatars.filter(item=>item.packId===pack.id).map(item=>item.id)})));
export function packCompletionProgress(ownedIds=[],claimed=[]){
 const owned=new Set(ownedIds),earned=new Map(claimed.map(row=>[row.badge_id??row.id,Number(row.earned_at??row.earnedAt)]));
 return PACK_COMPLETION_BADGES.map(badge=>{const collected=badge.items.filter(id=>owned.has(id)).length;const earnedAt=earned.get(badge.id)||null;return {packId:badge.packId,badge:{id:badge.id,name:badge.name,description:badge.description,icon:badge.icon,kind:badge.kind},collected,total:badge.items.length,complete:collected===badge.items.length,claimed:earned.has(badge.id),earnedAt};});
}
