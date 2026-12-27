import {MIGRATION_TABLES} from './migration.js';
import {ensureSchema} from './schema.js';
import {createHash} from 'node:crypto';
export const BACKUP_FORMAT='pixel-application-backup-v1';
export const BACKUP_EXCLUDED=new Set(['sessions','verifications','rate_limits','player_presence','backup_runs','friend_group_typing']);
const name=value=>typeof value==='string'&&/^[a-z_][a-z_0-9]*$/.test(value);
export const snapshotHash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export async function exportSnapshot(db,now=Date.now()){
 if(!db.postgres)throw new Error('Backups require PostgreSQL.');
 return db.readTransaction(async()=>{
  const present=new Set((await db.prepare("SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname='pixel_playground'").all()).map(row=>row.tablename));
  const tables={};
  for(const table of MIGRATION_TABLES){
   if(BACKUP_EXCLUDED.has(table)||!present.has(table))continue;
   const rows=await db.prepare(`SELECT * FROM ${table}`).all();
   if(table==='playtime')for(const row of rows)row.active=0;
   tables[table]=rows;
  }
  return {format:BACKUP_FORMAT,createdAt:new Date(now).toISOString(),excluded:[...BACKUP_EXCLUDED],tables};
 });
}
export function validateSnapshot(snapshot){
 if(snapshot?.format!==BACKUP_FORMAT||!snapshot.tables||typeof snapshot.tables!=='object'||Array.isArray(snapshot.tables)||!Array.isArray(snapshot.tables.users))throw new Error('Invalid application backup.');
 for(const [table,rows] of Object.entries(snapshot.tables)){
  if(!MIGRATION_TABLES.includes(table)||BACKUP_EXCLUDED.has(table)||!name(table)||!Array.isArray(rows))throw new Error('Unexpected backup table.');
  for(const row of rows)if(!row||typeof row!=='object'||Array.isArray(row)||!Object.keys(row).every(name))throw new Error('Invalid backup row.');
 }
 return snapshot;
}
export async function restoreSnapshot(db,snapshot){
 validateSnapshot(snapshot);if(!db.postgres)throw new Error('Restore destination must be PostgreSQL.');
 await ensureSchema(db);
 return db.transaction(async()=>{
  for(const table of MIGRATION_TABLES){const count=await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get();if(Number(count.n))throw new Error('Restore destination is not empty. No records were replaced.');}
  const counts={};
  for(const table of MIGRATION_TABLES){
   const rows=snapshot.tables[table]||[];
   if(rows.length){
    const allowed=new Set((await db.prepare("SELECT column_name FROM information_schema.columns WHERE table_schema='pixel_playground' AND table_name=?").all(table)).map(row=>row.column_name));
    const columns=Object.keys(rows[0]);if(columns.some(column=>!allowed.has(column)))throw new Error('Backup schema is newer than the restore application.');
    for(let i=0;i<rows.length;i+=100){const chunk=rows.slice(i,i+100);await db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES ${chunk.map(()=>`(${columns.map(()=>'?').join(',')})`).join(',')}`).run(...chunk.flatMap(row=>columns.map(column=>row[column]??null)));}
   }
   const count=Number((await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).n);if(count!==rows.length)throw new Error('Restore row-count verification failed.');counts[table]=count;
   if(['users','rooms','messages','direct_messages','purchases','scores','audit'].includes(table))await db.prepare(`SELECT setval(pg_get_serial_sequence('pixel_playground.${table}', 'id'),COALESCE(MAX(id),1),COUNT(*)>0) FROM ${table}`).get();
  }
  return counts;
 });
}
