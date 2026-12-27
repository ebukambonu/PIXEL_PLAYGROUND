import {RARITIES} from './avatarPacks.js';

const classicColour = '#91dfff';

// Keep the catalog order familiar, with OP collectibles gathered in one place.
export function collectionCatalog(items,ownedIds=null) {
  if(ownedIds){const owned=new Set(ownedIds);const heldPacks=new Set(items.filter(i=>owned.has(i.id)).map(i=>i.packId));items=items.filter(i=>!i.event||!i.hidden||owned.has(i.id)||i.type==='pack'&&heldPacks.has(i.id));}
  const byId = new Map(items.map(item=>[item.id,item]));
  const avatars = items.filter(item=>item.type==='avatar');
  const packs = items.filter(item=>item.type==='pack');
  const classic = {id:'classic',name:'Classic Avatars',value:'🎒',color:classicColour,items:[],special:false};
  const op = {id:'op',name:'OP Avatars',value:'⚡',color:RARITIES.op.color,items:[],special:true};
  const packSections = new Map(packs.map(pack=>[pack.id,{
    id:pack.id,name:pack.name,value:pack.value||'📦',color:pack.color||classicColour,items:[],special:false,
  }]));
  const otherSections = new Map();
  for(const item of avatars) {
    if(item.rarity==='op'){op.items.push(item);continue;}
    if(!item.packId){classic.items.push(item);continue;}
    let section = packSections.get(item.packId);
    if(!section) {
      if(!otherSections.has(item.packId)) otherSections.set(item.packId,{
        id:item.packId,name:'Other collection',value:'📦',color:classicColour,items:[],special:false,
      });
      section = otherSections.get(item.packId);
    }
    section.items.push(item);
  }
  const sections = [classic,...packSections.values(),...otherSections.values(),op].filter(section=>section.items.length);
  return {byId,avatars,sections};
}

export function searchCollectionSections(catalog,query='') {
  const words = String(query??'').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if(!words.length)return catalog.sections;
  return catalog.sections.flatMap(section=>{
    const items = section.items.filter(item=>{
      const text = `${item.name||''} ${item.description||''} ${RARITIES[item.rarity]?.label||'Classic'} ${catalog.byId.get(item.packId)?.name||''} ${section.name}`.toLowerCase();
      return words.every(word=>text.includes(word));
    });
    return items.length?[{...section,items}]:[];
  });
}
