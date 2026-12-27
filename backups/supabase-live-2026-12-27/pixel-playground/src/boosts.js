export const BOOST_DEFAULTS = { coinMultiplier: 1, luckMultiplier: 1, packDiscount: 0, duplicateRefund: 0, freePacks: false };
export const MAX_BOOST_MULTIPLIER = 500;
export function multiplierLimit(user) {
  return user?.admin || user?.protected || user?.role==='admin' || ['dev','admin','owner'].includes(user?.displayRole??user?.display_role) ? MAX_BOOST_MULTIPLIER : 10;
}
export function validBoosts(value, user) {
  return value && typeof value === 'object' && !Array.isArray(value) && Object.entries(value).every(([key, n]) =>
    key === 'freePacks' ? typeof n === 'boolean' :
    ['coinMultiplier','luckMultiplier'].includes(key) ? Number.isInteger(n) && n >= 1 && n <= multiplierLimit(user) :
    key === 'packDiscount' ? Number.isInteger(n) && n >= 0 && n <= 75 :
    key === 'duplicateRefund' ? Number.isInteger(n) && n >= 0 && n <= 100 : false);
}
export function effectiveBoosts(global = {}, personal = {}) {
  global=resolveBoosts(global);personal=resolveBoosts(personal);
  return Object.fromEntries(Object.entries(BOOST_DEFAULTS).map(([key, fallback]) => [key,
    key === 'freePacks' ? Boolean(global[key] || personal[key]) : Math.max(global[key] ?? fallback, personal[key] ?? fallback)
  ]));
}
export function packCost(price, boosts) {
  return boosts.freePacks ? 0 : Math.ceil(price * (100 - boosts.packDiscount) / 100);
}

export function activeBoosts(values = {}) {
  values=resolveBoosts(values);
  const labels = {coinMultiplier:'Daily coins', luckMultiplier:'Luck', packDiscount:'Pack discount', duplicateRefund:'Cashback', freePacks:'Free packs'};
  return Object.entries(BOOST_DEFAULTS).filter(([key, fallback]) => key === 'freePacks' ? values[key] === true : (values[key] ?? fallback) > fallback).map(([key]) => ({key, label:labels[key], value:key === 'freePacks' ? 'On' : `${values[key]}${key.endsWith('Multiplier') ? '×' : '%'}`}));
}

export function resolveBoosts(values = {}, now = Date.now()) {
 const result={...values};
 for(const [key,fallback] of Object.entries(BOOST_DEFAULTS))if(values.boostExpires?.[key] && values.boostExpires[key]<=now)result[key]=fallback;
 return result;
}
export function setBoostTimers(existing, updates, durationSeconds, now=Date.now()) {
 const next={...existing};
 for(const [key,value] of Object.entries(updates)){
  if(durationSeconds>0 && value!==BOOST_DEFAULTS[key])next[key]=now+durationSeconds*1000;
  else delete next[key];
 }
 return next;
}

export const DAILY_COIN_LIMIT=750;
export function dailyRewardAmount(boosts={},alreadyPaid=0){return Math.max(0,Math.min(100*(boosts.coinMultiplier||1),DAILY_COIN_LIMIT-Math.max(0,alreadyPaid)));}

// Moderator powers never inherit stronger boosts from a former admin role.
export function moderatorBoosts(values={}){
 const active=resolveBoosts(values);
 const limit=value=>Number.isFinite(Number(value))?Math.max(1,Math.min(10,Math.floor(Number(value)))):1;
 return {...BOOST_DEFAULTS,coinMultiplier:limit(active.coinMultiplier??1),luckMultiplier:limit(active.luckMultiplier??1),boostExpires:Object.fromEntries(Object.entries(active.boostExpires||{}).filter(([key])=>['coinMultiplier','luckMultiplier'].includes(key)))};
}
