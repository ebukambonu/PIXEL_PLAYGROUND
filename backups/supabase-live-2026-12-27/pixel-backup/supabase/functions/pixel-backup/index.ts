import {Buffer} from 'node:buffer';
import {openPostgres} from '../../../src/postgres.js';
import {exportSnapshot} from '../../../src/backups.js';
import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
Deno.serve(async request=>{
 const expected=Deno.env.get('PIXEL_BACKUP_JOB_SECRET')||'',given=request.headers.get('Authorization')?.replace(/^Bearer /,'')||'';
 if(!expected||given.length!==expected.length||!timingSafeEqual(Buffer.from(given),Buffer.from(expected)))return json({error:'Unauthorized'},401);
 if(request.method!=='POST')return json({error:'Method not allowed'},405);
 const url=Deno.env.get('PIXEL_DATABASE_URL')||Deno.env.get('SUPABASE_DB_URL');
 const service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),base=Deno.env.get('SUPABASE_URL');
 if(!url||!service||!base)return json({error:'Backup configuration unavailable'},503);
 const db=openPostgres(url),id=randomBytes(12).toString('hex'),now=Date.now();
 const storage=async(path:string,method='GET',body?:unknown,contentType='application/json')=>{
  const response=await fetch(base+'/storage/v1'+path,{method,headers:{apikey:service,Authorization:'Bearer '+service,'Content-Type':contentType},body:body instanceof Uint8Array?body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(60000)});
  if(!response.ok)throw new Error('Storage operation failed: '+response.status);return response;
 };
 try{
  await db.exec('CREATE TABLE IF NOT EXISTS backup_runs(id TEXT PRIMARY KEY,created_at BIGINT NOT NULL,status TEXT NOT NULL,object_name TEXT,bytes BIGINT NOT NULL DEFAULT 0,checksum TEXT,table_count INTEGER NOT NULL DEFAULT 0,row_count BIGINT NOT NULL DEFAULT 0,restore_verified_at BIGINT)');
  await db.prepare("INSERT INTO backup_runs(id,created_at,status) VALUES (?,?,'running')").run(id,now);
  await db.prepare('UPDATE friend_group_message_meta SET reply_to=NULL WHERE reply_to IN (SELECT id FROM friend_group_messages WHERE created_at<?)').run(now-14*86400000);
  for(const table of ['friend_group_reactions','friend_group_message_meta'])await db.prepare('DELETE FROM '+table+' WHERE message_id IN (SELECT id FROM friend_group_messages WHERE created_at<?)').run(now-14*86400000);
  await db.prepare('DELETE FROM friend_group_typing WHERE expires_at<?').run(now);
  await db.prepare('DELETE FROM friend_group_messages WHERE created_at<?').run(now-14*86400000);
  const snapshot=await exportSnapshot(db),raw=new TextEncoder().encode(JSON.stringify(snapshot));
  const packed=new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  const checksum=createHash('sha256').update(packed).digest('hex'),object='daily/'+new Date(now).toISOString().replace(/[:.]/g,'-')+'-'+id+'.json.gz';
  await storage('/object/pixel-backups/'+object,'POST',packed,'application/gzip');
  const rowCount=Object.values(snapshot.tables).reduce((total:number,rows:any)=>total+rows.length,0);
  await db.prepare("UPDATE backup_runs SET status='complete',object_name=?,bytes=?,checksum=?,table_count=?,row_count=? WHERE id=?").run(object,packed.length,checksum,Object.keys(snapshot.tables).length,rowCount,id);
  const old=await db.prepare("SELECT object_name FROM backup_runs WHERE created_at<? AND status='complete' AND object_name IS NOT NULL").all(now-7*86400000);
  if(old.length)await storage('/object/pixel-backups','DELETE',{prefixes:old.map((r:any)=>r.object_name)});
  await db.prepare('DELETE FROM backup_runs WHERE created_at<?').run(now-7*86400000);
  return json({ok:true,id,bytes:packed.length,tables:Object.keys(snapshot.tables).length,rows:rowCount,checksum});
 }catch{
  try{await db.prepare("UPDATE backup_runs SET status='failed' WHERE id=?").run(id);}catch{}
  return json({error:'Backup failed',id},500);
 }finally{await db.close();}
});
