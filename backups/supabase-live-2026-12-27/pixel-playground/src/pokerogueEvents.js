export const POKEROGUE_EVENT_KEY='pokerogueEventsV1';
export const POKEROGUE_EVENT_FIELDS=['wildShinyMultiplier','eggShinyMultiplier','ticketMultiplier','expMultiplier'];
export const DEFAULT_POKEROGUE_EVENT={enabled:false,title:'Pixel bonus event',wildShinyMultiplier:1,eggShinyMultiplier:1,ticketMultiplier:1,expMultiplier:1,expiresAt:null};
export const canManagePokerogueEvents=user=>Number(user?.id)===1;
export function validatePokerogueEvent(input,now){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['revision',...Object.keys(DEFAULT_POKEROGUE_EVENT)].includes(k)))throw Error('Send a valid event configuration.');
 if(!Number.isSafeInteger(input.revision)||input.revision<0||typeof input.enabled!=='boolean'||typeof input.title!=='string'||!input.title.trim()||input.title.trim().length>60)throw Error('Choose an event title and valid revision.');
 const values={wildShinyMultiplier:[1,2,4,8,16],eggShinyMultiplier:[1,2,4,8,16],ticketMultiplier:[1,2,3,4],expMultiplier:[1,1.5,2,3,4]};
 for(const[key,allowed]of Object.entries(values))if(!allowed.includes(input[key]))throw Error('Choose a supported '+key+'.');
 if(input.expiresAt!==null&&(!Number.isSafeInteger(input.expiresAt)||input.expiresAt<=now||input.expiresAt>now+7*86400000))throw Error('Choose an end time within the next seven days, or no expiry.');
 return Object.fromEntries(Object.keys(DEFAULT_POKEROGUE_EVENT).map(k=>[k,k==='title'?input.title.trim():input[k]]));
}
export function publicPokerogueEvent(saved,now=Date.now()){
 const config={...DEFAULT_POKEROGUE_EVENT,...saved?.config},active=config.enabled&&(config.expiresAt===null||config.expiresAt>now);
 return {enabled:active,title:config.title,...Object.fromEntries(POKEROGUE_EVENT_FIELDS.map(k=>[k,active?config[k]:1])),expiresAt:config.expiresAt,revision:saved?.revision||0,serverNow:now,leaseUntil:now+120000};
}
export async function pokerogueEvents({db,user,method,input={},fail,rate,audit,now=Date.now()}){
 const read=async()=>{const r=await db.prepare('SELECT value FROM settings WHERE key=?').get(POKEROGUE_EVENT_KEY);return r?JSON.parse(r.value):{revision:0,config:{...DEFAULT_POKEROGUE_EVENT},updated:null}};
 const result=saved=>({event:publicPokerogueEvent(saved,now),canManage:canManagePokerogueEvents(user),...(canManagePokerogueEvents(user)?{config:saved.config,revision:saved.revision,updated:saved.updated}:{})});
 if(method==='GET')return result(await read());
 if(method!=='POST')fail('Method not allowed.',405);
 if(!canManagePokerogueEvents(user))fail('Only Somkene can edit PokéRogue events.',403);
 await rate('pokerogue-events:'+user.id,12,60000);
 let config;try{config=validatePokerogueEvent(input,now)}catch(e){fail(e.message,400)}
 return db.transaction(async()=>{
  const actor=await db.prepare('SELECT id,banned,ban_until FROM users WHERE id=?').get(user.id);
  if(!actor||actor.banned&&(!actor.ban_until||actor.ban_until>now))fail('Only Somkene can edit PokéRogue events.',403);
  const old=await read();if(input.revision!==old.revision)fail('The event changed in another tab. Refresh before applying.',409);
  const saved={revision:old.revision+1,config,updated:now};
  await db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(POKEROGUE_EVENT_KEY,JSON.stringify(saved));
  await audit?.(user.id,'pokerogue event changed',{before:old.config,after:config,revision:saved.revision});
  return result(saved);
 },{lockKey:'pokerogue-events'});
}
