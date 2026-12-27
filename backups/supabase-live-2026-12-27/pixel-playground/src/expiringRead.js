// Cache public aggregate reads only. Coalesce concurrent misses, never failures.
export function createExpiringRead(load,{ttlMs=10000,now=Date.now}={}){
  let value,expires=0,pending=null,generation=0;
  return {async read(){
    if(value!==undefined&&now()<expires)return value;
    if(pending)return pending.promise;
    const current=generation,entry={};
    entry.promise=Promise.resolve().then(load).then(result=>{
      if(current===generation){value=result;expires=now()+ttlMs;}
      return result;
    }).finally(()=>{if(pending===entry)pending=null;});
    pending=entry;return entry.promise;
  },invalidate(){generation++;value=undefined;expires=0;pending=null;}};
}
