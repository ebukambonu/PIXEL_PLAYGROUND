import {createHash,randomBytes} from 'node:crypto';
import {collectionCatalog,searchCollectionSections} from './backpackCollection.js';
export const RELIABILITY_SCHEMA=`
CREATE TABLE IF NOT EXISTS app_errors(id TEXT PRIMARY KEY,fingerprint TEXT UNIQUE NOT NULL,origin TEXT NOT NULL,category TEXT NOT NULL,path TEXT NOT NULL,source TEXT NOT NULL,first_seen BIGINT NOT NULL,last_seen BIGINT NOT NULL,occurrences INTEGER NOT NULL DEFAULT 1,request_id TEXT,status TEXT NOT NULL DEFAULT 'open');
CREATE INDEX IF NOT EXISTS app_errors_recent ON app_errors(last_seen DESC,id);
CREATE TABLE IF NOT EXISTS backup_runs(id TEXT PRIMARY KEY,created_at BIGINT NOT NULL,status TEXT NOT NULL,object_name TEXT,bytes BIGINT NOT NULL DEFAULT 0,checksum TEXT,table_count INTEGER NOT NULL DEFAULT 0,row_count BIGINT NOT NULL DEFAULT 0,restore_verified_at BIGINT);
CREATE INDEX IF NOT EXISTS backup_runs_recent ON backup_runs(created_at DESC);
`;
export function pageLimit(value,fallback=25,max=60){const n=value===null||value===undefined?fallback:Number(value);if(!Number.isInteger(n)||n<1||n>max)throw Object.assign(new Error('Invalid page size.'),{status:400});return n;}
export function cleanDiagnostic(body={}){
 const origin=body.origin==='server'?'server':'client';
 const category=['runtime','promise','api','render','network','timeout','TypeError','RangeError','ReferenceError','SyntaxError','Error'].includes(body.category)?body.category:'Error';
 const path=typeof body.path==='string'&&/^\/(?:api\/)?[a-z0-9/-]{0,90}$/i.test(body.path)?body.path:'/';
 const source=typeof body.source==='string'&&/^[a-z0-9_.:-]{0,120}$/i.test(body.source)?body.source:'';
 const requestId=typeof body.requestId==='string'&&/^[a-f0-9]{16}$/.test(body.requestId)?body.requestId:null;
 return {origin,category,path,source,requestId};
}
export async function recordDiagnostic(db,body,now=Date.now()){return db.transaction(async()=>{
 const value=cleanDiagnostic(body),fingerprint=createHash('sha256').update(JSON.stringify({...value,requestId:null})).digest('hex');
 const existing=await db.prepare('SELECT id FROM app_errors WHERE fingerprint=?').get(fingerprint);
 if(existing){await db.prepare("UPDATE app_errors SET last_seen=?,occurrences=occurrences+1,request_id=?,status='open' WHERE fingerprint=?").run(now,value.requestId,fingerprint);return;}
 await db.prepare('INSERT OR IGNORE INTO app_errors(id,fingerprint,origin,category,path,source,first_seen,last_seen,request_id) VALUES (?,?,?,?,?,?,?,?,?)').run(randomBytes(12).toString('hex'),fingerprint,value.origin,value.category,value.path,value.source,now,now,value.requestId);
});}
export async function collectionPage({db,user,items,query,fail}){
 const limit=pageLimit(query.get('limit'),4,8),search=(query.get('q')||'').trim().slice(0,100),cursor=query.get('after');
 const catalog=collectionCatalog(items,user?(await db.prepare('SELECT item_id FROM inventory WHERE user_id=? AND quantity>0').all(user.id)).map(row=>row.item_id):[]),sections=searchCollectionSections(catalog,search),index=cursor?sections.findIndex(s=>s.id===cursor)+1:0;
 if(cursor&&!index)fail('Invalid collection page.');
 const page=sections.slice(index,index+limit),ids=page.flatMap(s=>s.items.map(i=>i.id));
 const rows=user&&ids.length?await db.prepare('SELECT item_id,quantity FROM inventory WHERE user_id=? AND item_id IN ('+ids.map(()=>'?').join(',')+')').all(user.id,...ids):[];
 return {sections:page,counts:Object.fromEntries(rows.map(r=>[r.item_id,r.quantity])),nextCursor:index+limit<sections.length?page.at(-1)?.id:null,totalSections:sections.length};
}
export async function adminPlayerPage({db,query,safeUsers,fail}){
 const limit=pageLimit(query.get('limit'),25,50),before=query.get('before'),search=(query.get('query')||'').trim().slice(0,60);
 if(before!==null&&(!/^[1-9]\d*$/.test(before)||!Number.isSafeInteger(Number(before))))fail('Invalid player page.');
 const where=[],args=[];if(before){where.push('id<?');args.push(Number(before));}if(search){if(query.get('exact')==='1'){where.push('LOWER(username)=?');args.push(search.toLowerCase());}else{where.push("LOWER(username) LIKE ? ESCAPE '!'");args.push('%'+search.toLowerCase().replace(/[!%_]/g,'!$&')+'%');}}
 const rows=await db.prepare('SELECT * FROM users'+(where.length?' WHERE '+where.join(' AND '):'')+' ORDER BY id DESC LIMIT ?').all(...args,limit+1);
 return {players:await safeUsers(rows.slice(0,limit)),nextCursor:rows.length>limit?String(rows[limit-1].id):null};
}
