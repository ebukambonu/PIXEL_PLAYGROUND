import {randomUUID} from 'node:crypto';

export const PROFILE_REPORT_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS profile_reports(id TEXT PRIMARY KEY,reporter_id INTEGER REFERENCES users(id),target_id INTEGER REFERENCES users(id),reporter_name TEXT NOT NULL,target_name TEXT NOT NULL,request_id TEXT NOT NULL,reason TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',created_at BIGINT NOT NULL,reviewed_at BIGINT,reviewed_by INTEGER REFERENCES users(id),UNIQUE(reporter_id,request_id),CHECK(status IN ('pending','resolved','dismissed')));
CREATE INDEX IF NOT EXISTS profile_reports_status_created ON profile_reports(status,created_at);
CREATE INDEX IF NOT EXISTS profile_reports_pair_status ON profile_reports(reporter_id,target_id,status);
CREATE TABLE IF NOT EXISTS profile_report_receipts(reporter_id INTEGER NOT NULL REFERENCES users(id),request_id TEXT NOT NULL,report_id TEXT NOT NULL REFERENCES profile_reports(id),target_id INTEGER NOT NULL,reason TEXT NOT NULL,PRIMARY KEY(reporter_id,request_id));
CREATE INDEX IF NOT EXISTS profile_report_receipts_report ON profile_report_receipts(report_id);`;

const isReviewer = user => user.role === 'admin' || ['admin', 'owner','moderator'].includes(user.display_role);
const validId = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
const validRequest = value => typeof value === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(value);

/** Profile reports are delivered only to the site's privileged moderation inbox.
 * Current database roles are checked inside the same lock as each action. */
export async function handleProfileReportRequest({db,user,path,method,body={},query=new URLSearchParams(),fail,now=Date.now()}) {
  if(!['/profile-reports','/admin/profile-reports'].includes(path))return null;
  const moderation = path === '/admin/profile-reports';
  if(moderation ? !['GET','PATCH'].includes(method) : method !== 'POST')fail('Method not allowed.',405);
  if(!user)fail('Please sign in first.',401);
  if([...query.keys()].length)fail('Invalid report query.');
  if(method!=='GET') {
    const fields=moderation?['id','status','resolution']:['userId','reason','requestId','evidence'];
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!fields.includes(key)))fail('Invalid profile report request.');
    if(moderation) {
      if(!validId(body.id))fail('Choose a valid report.');
      if(!['resolved','dismissed'].includes(body.status))fail('Choose a valid report status.');
    } else {
      if(!Number.isSafeInteger(body.userId)||body.userId<1)fail('Choose a valid player.');
      if(body.userId===user.id)fail('You cannot report your own profile.');
      if(typeof body.reason!=='string'||body.reason.length>500||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(body.reason))fail('Explain the report in 10–500 characters.');
      if(body.reason.trim().length<10)fail('Explain the report in 10–500 characters.');
      if(!validRequest(body.requestId))fail('Invalid report request ID.');
    }
  }

  for(const [key,max]of [['evidence',2000],['resolution',500]])if(body[key]!==undefined&&(typeof body[key]!=='string'||body[key].length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(body[key])))fail('Invalid '+key+'.');

  return db.transaction(async()=>{
    const current=await db.prepare('SELECT id,username,banned,role,display_role FROM users WHERE id=?').get(user.id);
    if(!current)fail('Please sign in first.',401);
    if(current.banned)fail('This account has been banned.',403);
    if(moderation) {
      if(!isReviewer(current))fail('Administrator access required.',403);
      if(method==='GET') {
        const rows=await db.prepare(`SELECT profile_reports.id,profile_reports.reporter_id,profile_reports.target_id,
          COALESCE(reporter.username,profile_reports.reporter_name) AS reporter_name,
          COALESCE(target.username,profile_reports.target_name) AS target_name,
          profile_reports.reason,profile_reports.evidence,profile_reports.resolution,profile_reports.status,profile_reports.created_at,profile_reports.reviewed_at,reviewer.username AS reviewer_name,target.role AS target_role,target.display_role AS target_display_role
          FROM profile_reports LEFT JOIN users AS reporter ON reporter.id=profile_reports.reporter_id
          LEFT JOIN users AS target ON target.id=profile_reports.target_id LEFT JOIN users AS reviewer ON reviewer.id=profile_reports.reviewed_by
          ORDER BY CASE WHEN profile_reports.status='pending' THEN 0 ELSE 1 END,profile_reports.created_at DESC,profile_reports.id LIMIT 100`).all();
        const count=await db.prepare("SELECT COUNT(*) AS count FROM profile_reports WHERE status='pending'").get();
        return {reports:rows.map(row=>({id:row.id,reporter:{id:row.reporter_id??null,username:row.reporter_name},player:{id:row.target_id??null,username:row.target_name},reason:row.reason,...(row.evidence?{evidence:row.evidence}:{}),...(row.resolution?{resolution:row.resolution}:{}),...(row.reviewer_name?{reviewer:row.reviewer_name}:{}),canReview:current.display_role!=='moderator'||(row.target_id!==current.id&&row.reporter_id!==current.id&&row.target_role!=='admin'&&!['admin','owner','dev','moderator'].includes(row.target_display_role)),status:row.status,createdAt:row.created_at,reviewedAt:row.reviewed_at??null})),pendingCount:Number(count.count)};
      }
      const report=await db.prepare('SELECT id,status,target_id,reporter_id FROM profile_reports WHERE id=?').get(body.id);
      if(!report)fail('Report not found.',404);
      if(current.display_role==='moderator'){const target=report.target_id?await db.prepare('SELECT role,display_role FROM users WHERE id=?').get(report.target_id):null;if(report.target_id===current.id||report.reporter_id===current.id||target&&(target.role==='admin'||['admin','owner','dev','moderator'].includes(target.display_role)))fail('An admin must review reports involving staff or your own account.',403);}
      // Repeated status acknowledgements are harmless; the first review is final.
      if(report.status!=='pending') {
        if(report.status!==body.status)fail('This report has already been reviewed.',409);
        return {ok:true};
      }
      await db.prepare('UPDATE profile_reports SET status=?,reviewed_at=?,reviewed_by=?,resolution=? WHERE id=?').run(body.status,now,current.id,(body.resolution||'').trim(),report.id);
      await db.prepare('INSERT INTO audit(actor,action,details) VALUES (?,?,?)').run(current.id,'report reviewed',JSON.stringify({report:report.id,status:body.status}));
      return {ok:true};
    }

    const reason=body.reason.trim(),evidence=(body.evidence||'').trim();
    const previous=await db.prepare('SELECT report_id,target_id,reason,evidence FROM profile_report_receipts WHERE reporter_id=? AND request_id=?').get(current.id,body.requestId);
    if(previous) {
      if(previous.target_id!==body.userId||previous.reason!==reason||(previous.evidence||'')!==evidence)fail('This report request ID has already been used.',409);
      return {ok:true,reportId:previous.report_id};
    }
    const target=await db.prepare('SELECT id,username FROM users WHERE id=? AND banned=0').get(body.userId);
    if(!target)fail('Player not found.',404);
    const pending=await db.prepare("SELECT id FROM profile_reports WHERE reporter_id=? AND target_id=? AND status='pending'").get(current.id,target.id);
    const key='profile-report:'+current.id;
    await db.prepare('DELETE FROM rate_limits WHERE key=? AND expires<=?').run(key,now);
    const limit=await db.prepare('SELECT COUNT(*) AS count,MIN(expires) AS earliest FROM rate_limits WHERE key=?').get(key);
    if(Number(limit.count)>=5)throw Object.assign(new Error('You can submit up to five profile reports each day. Please try again later.'),{status:429,retryAfter:Math.max(1,Math.ceil((limit.earliest-now)/1000))});
    const id=pending?.id||randomUUID();
    if(!pending)await db.prepare('INSERT INTO profile_reports(id,reporter_id,target_id,reporter_name,target_name,request_id,reason,evidence,status,created_at) VALUES (?,?,?,?,?,?,?,?,\'pending\',?)').run(id,current.id,target.id,current.username,target.username,body.requestId,reason,evidence,now);
    // Every acknowledgement gets a durable receipt, including an alias of an
    // already-pending report. Reviewing that report must not change retry results.
    // New aliases count toward the same daily limit so receipts cannot be spammed.
    await db.prepare('INSERT INTO profile_report_receipts(reporter_id,request_id,report_id,target_id,reason,evidence) VALUES (?,?,?,?,?,?)').run(current.id,body.requestId,id,target.id,reason,evidence);
    await db.prepare('INSERT INTO rate_limits(key,expires) VALUES (?,?)').run(key,now+86400000);
    return {ok:true,reportId:id,...(pending?{alreadyPending:true}:{})};
  });
}
