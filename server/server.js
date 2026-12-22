import { siteConfiguration } from './site-config.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import * as XLSX from 'xlsx';
import { URL } from 'node:url';
import { loadEnv } from './env.js';
loadEnv();
import { db, initDb } from './db.js';
import { snapshot as makeSnapshot } from './snapshot.js';
import { initWorkspace, workspaceRoute } from './workspace.js';
initDb();
initWorkspace(db);

const root = path.resolve('.');
const port = Number(process.env.PORT || 3000);
const adminKey = process.env.ADMIN_KEY || '';
const sessionTtlMs = Number(process.env.SESSION_TTL_HOURS || 12) * 3600_000;
const secureCookie = process.env.NODE_ENV === 'production' ? '; Secure' : '';
const sessions = new Map();
const gzipBody = promisify(gzip);

function json(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}
async function compressedJson(req, res, data, headers = {}) {
  const json = JSON.stringify(data);
  const acceptsGzip = (req.headers['accept-encoding'] || '').split(',').some(encoding => {
    const [name, quality] = encoding.trim().toLowerCase().split(';').map(value => value.trim());
    return name === 'gzip' && (quality === undefined || /^q\s*=\s*(?:0\.\d*[1-9]\d*|1(?:\.0*)?)$/.test(quality));
  });
  const body = acceptsGzip ? await gzipBody(json, { level: 1 }) : Buffer.from(json);
  res.writeHead(200, {
    'Cache-Control': 'no-store', Vary: 'Accept-Encoding', ...headers,
    ...(acceptsGzip ? { 'Content-Encoding': 'gzip' } : {}),
    'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length,
  });
  res.end(body);
}
function sessionCookies(token, csrf, maxAge) {
  const attributes = `SameSite=Strict; Path=/; Max-Age=${maxAge}${secureCookie}`;
  return [`gis_session=${token}; HttpOnly; ${attributes}`, `gis_csrf=${csrf}; ${attributes}`];
}
function parseCookies(req) { return Object.fromEntries((req.headers.cookie || '').split(';').map(x=>x.trim()).filter(Boolean).map(x=>{const i=x.indexOf('='); return [x.slice(0,i), decodeURIComponent(x.slice(i+1))]})); }
function safeEqual(a,b){ const aa=Buffer.from(String(a)); const bb=Buffer.from(String(b)); return aa.length===bb.length && crypto.timingSafeEqual(aa,bb); }
function makeToken(){ return crypto.randomBytes(32).toString('hex'); }
function sessionFrom(req){ const c=parseCookies(req); const s=sessions.get(c.gis_session); if(!s || s.expires < Date.now()){ if(c.gis_session) sessions.delete(c.gis_session); return null; } return s; }
function mutationAllowed(req){
  const origin=req.headers.origin;
  if(!origin) return false;
  const host=req.headers.host;
  try { return new URL(origin).host===host; } catch { return false; }
}
async function body(req){ let s=''; for await(const chunk of req) s+=chunk; return s ? JSON.parse(s) : {}; }
function rowRecord(x){ return {...x}; }
function snapshot(){ return makeSnapshot(db); }
async function publicBootstrap(req, res) {
  const release = db.prepare('SELECT id,snapshot_json FROM releases ORDER BY id DESC LIMIT 1').get();
  const headers = { 'Cache-Control': 'no-store', Vary: 'Accept-Encoding' };
  if (release) {
    const hash = crypto.createHash('sha256').update(release.snapshot_json).digest('hex');
    const tag = `"node-bootstrap-1-${release.id}-${hash}"`;
    headers.ETag = 'W/' + tag;
    headers['Cache-Control'] = 'public, no-cache';
    const validators = (req.headers['if-none-match'] || '').split(',').map(value => value.trim());
    if (validators.some(value => value === '*' || value === tag || value === headers.ETag)) {
      res.writeHead(304, headers).end();
      return;
    }
  }
  const data = release ? JSON.parse(release.snapshot_json) : snapshot();
  await compressedJson(req, res, { ...data, releaseId: release?.id ?? null, site: siteConfiguration(data) }, headers);
}
function adminStats(){ return {records:db.prepare("SELECT COUNT(*) n FROM records WHERE status='active'").get().n,plots:db.prepare("SELECT COUNT(*) n FROM plots WHERE status='active'").get().n,settlements:db.prepare("SELECT COUNT(*) n FROM settlements WHERE active=1").get().n,releases:db.prepare('SELECT COUNT(*) n FROM releases').get().n}; }

function requireAuth(req,res){ const s=sessionFrom(req); if(!s){ json(res,401,{error:'AUTH_REQUIRED'}); return null; } return s; }
function requireMutation(req,res){ if(!mutationAllowed(req)){ json(res,403,{error:'BAD_ORIGIN'}); return false; } return true; }

const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.svg':'image/svg+xml','.pbf':'application/x-protobuf'};
function serveFile(req, res, file) {
  const type = mime[path.extname(file).toLowerCase()];
  if (!type) return false;
  const filename = path.join(root, file);
  const stat = fs.statSync(filename, { throwIfNoEntry: false });
  if (!stat?.isFile()) return false;
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': stat.size,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': type === mime['.html'] ? 'no-cache' : 'public, max-age=3600',
  });
  if (req.method === 'HEAD') res.end();
  else fs.createReadStream(filename).on('error', () => res.destroy()).pipe(res);
  return true;
}


function parseCsv(text){
  const rows=[]; let row=[], cell='', quoted=false;
  for(let i=0;i<text.length;i++){const c=text[i];
    if(quoted){if(c==='\"'&&text[i+1]==='\"'){cell+='\"';i++;}else if(c==='\"')quoted=false;else cell+=c;}
    else if(c==='\"')quoted=true; else if(c===','){row.push(cell);cell='';}
    else if(c==='\n'){row.push(cell);rows.push(row);row=[];cell='';} else if(c!=='\r')cell+=c;
  }
  if(cell!==''||row.length){row.push(cell);rows.push(row);} if(!rows.length)return [];
  const headers=rows.shift().map(x=>x.trim()); return rows.filter(r=>r.some(Boolean)).map(r=>Object.fromEntries(headers.map((h,i)=>[h,r[i]??''])));
}
function validateGeometry(g){
  if(!g||g.type!=='Polygon'||!Array.isArray(g.coordinates)||g.coordinates.length!==1) throw new Error('Нужен Polygon с одним внешним кольцом');
  const ring=g.coordinates[0]; if(ring.length<4)throw new Error('Кольцо должно содержать минимум 4 точки');
  for(const p of ring){if(!Array.isArray(p)||p.length<2||!Number.isFinite(Number(p[0]))||!Number.isFinite(Number(p[1]))||Math.abs(Number(p[0]))>180||Math.abs(Number(p[1]))>90)throw new Error('Некорректные координаты');}
  const a=ring[0],z=ring[ring.length-1]; if(Number(a[0])!==Number(z[0])||Number(a[1])!==Number(z[1]))throw new Error('Кольцо не замкнуто');
}
function normalizeRecord(b){return {id:b.id==null?null:Number(b.id),num:String(b.num??''),settlementId:b.settlementId||b.settlement||'',street:b.street||'',buildingType:b.buildingType||'',surname:b.surname||'',name:b.name||'',patronymic:b.patronymic||'',soslovie:b.soslovie||'',familyStatus:b.familyStatus||'',sex:b.sex||'',serviceType:b.serviceType||'',rank:b.rank||'',position:b.position||'',servicePlace:b.servicePlace||'',registrationPlace:b.registrationPlace||'',area_sazh:b.area_sazh===''||b.area_sazh==null?null:Number(b.area_sazh),source:b.source||'',scanUrl:b.scanUrl||'',lat:b.lat===''||b.lat==null?null:Number(b.lat),lng:b.lng===''||b.lng==null?null:Number(b.lng),plotId:b.plotId===''||b.plotId==null?null:Number(b.plotId)};}
function validateImportRows(rows,mode,settlementId){
 const errors=[], actions={create:0,update:0,archive:0,skip:0}, valid=[]; const settlements=new Set(db.prepare('SELECT id FROM settlements').all().map(x=>x.id));
 rows.forEach((raw,i)=>{try{const r=normalizeRecord(raw); if(!r.num||!r.settlementId)throw new Error('Нужны num и settlementId'); if(!settlements.has(r.settlementId))throw new Error('Неизвестное поселение'); if(settlementId&&r.settlementId!==settlementId)throw new Error('Другая область'); if(r.area_sazh!=null&&!Number.isFinite(r.area_sazh))throw new Error('Некорректная площадь'); let ex=r.id?db.prepare("SELECT id FROM records WHERE id=? AND status='active'").get(r.id):null; if(!ex)ex=db.prepare("SELECT id FROM records WHERE settlement_id=? AND num=? AND status='active'").get(r.settlementId,r.num); if(mode==='add'&&ex){actions.skip++;throw new Error('Конфликт существующей записи');} if(ex)actions.update++;else actions.create++; valid.push(r);}catch(e){errors.push({row:i+2,message:e.message});}});
 if(mode==='replace'&&settlementId){const ids=new Set(valid.map(r=>r.id).filter(Boolean));actions.archive=db.prepare("SELECT id FROM records WHERE settlement_id=? AND status='active'").all(settlementId).filter(x=>!ids.has(x.id)).length;}
 return {total:rows.length,valid:valid.length,errors,actions};
}

const server=http.createServer(async (req,res)=>{
  try {
    const url=new URL(req.url, `http://${req.headers.host}`);
    if(url.pathname==='/api/health' && req.method==='GET'){ json(res,200,{ok:true,service:'gis-ekb-admin'}); return; }
    if(url.pathname==='/api/admin/login' && req.method==='POST'){
      if(!adminKey){ json(res,503,{error:'ADMIN_KEY_NOT_CONFIGURED'}); return; }
      const b=await body(req); if(!safeEqual(b.key || '',adminKey)){ json(res,401,{error:'INVALID_KEY'}); return; }
      const token=makeToken(), csrf=makeToken(); sessions.set(token,{expires:Date.now()+sessionTtlMs,csrf});
      json(res,200,{ok:true},{'Set-Cookie':sessionCookies(token,csrf,Math.floor(sessionTtlMs/1000))}); return;
    }
    if(url.pathname==='/api/admin/session' && req.method==='GET'){ const s=sessionFrom(req); json(res,200,{authenticated:Boolean(s),expires:s?.expires||null}); return; }
    if(url.pathname==='/api/admin/logout' && req.method==='POST'){
      if(!requireMutation(req,res)) return; const c=parseCookies(req); sessions.delete(c.gis_session); json(res,200,{ok:true},{'Set-Cookie':sessionCookies('','',0)}); return;
    }
    if(url.pathname.startsWith('/api/admin/')){
      const s=requireAuth(req,res); if(!s)return;
      if(['POST','PATCH','DELETE'].includes(req.method)) { const c=parseCookies(req); if(!mutationAllowed(req) || c.gis_csrf !== s.csrf || req.headers['x-csrf-token'] !== s.csrf){ json(res,403,{error:'CSRF'}); return; } }
      if(await workspaceRoute(req,res,url,{db,json,snapshot,compressedJson})) return;
      if(url.pathname==='/api/admin/stats' && req.method==='GET'){ json(res,200,adminStats()); return; }
      if(url.pathname==='/api/admin/records' && req.method==='GET'){
        const q=(url.searchParams.get('q')||'').trim(); const settlement=url.searchParams.get('settlement')||''; const limit=Math.min(Number(url.searchParams.get('limit')||100),500); const offset=Math.max(Number(url.searchParams.get('offset')||0),0);
        const status=url.searchParams.get('status')||'active'; const where=[status==='archived'?"r.status='archived'":status==='all'?"r.status IN ('active','archived')":"r.status='active'"]; const args=[]; if(q){where.push("(CAST(r.id AS TEXT) LIKE ? OR r.num LIKE ? OR r.surname LIKE ? OR r.name LIKE ? OR r.patronymic LIKE ?)"); args.push(...Array(5).fill(`%${q}%`));} if(settlement){where.push('r.settlement_id=?');args.push(settlement);}
        const sql=`SELECT r.*,s.name settlement FROM records r JOIN settlements s ON s.id=r.settlement_id WHERE ${where.join(' AND ')} ORDER BY r.id LIMIT ? OFFSET ?`; args.push(limit,offset); const rows=db.prepare(sql).all(...args); const total=db.prepare(`SELECT COUNT(*) n FROM records r WHERE ${where.join(' AND ')}`).get(...args.slice(0,-2)).n; json(res,200,{items:rows,total,limit,offset}); return;
      }
      if(url.pathname==='/api/admin/records' && req.method==='POST'){
        const b=await body(req); if(!b.num || !b.settlementId){json(res,422,{error:'num and settlementId required'});return;} const max=db.prepare('SELECT COALESCE(MAX(id),0)+1 id FROM records').get().id;
        db.prepare(`INSERT INTO records(id,num,settlement_id,street,building_type,surname,name,patronymic,soslovie,family_status,sex,service_type,rank,position,service_place,registration_place,area_sazh,source,scan_url,lat,lng,plot_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(max,String(b.num),b.settlementId,b.street||'',b.buildingType||'',b.surname||'',b.name||'',b.patronymic||'',b.soslovie||'',b.familyStatus||'',b.sex||'',b.serviceType||'',b.rank||'',b.position||'',b.servicePlace||'',b.registrationPlace||'',b.area_sazh ?? null,b.source||'',b.scanUrl||'',b.lat ?? null,b.lng ?? null,b.plotId ?? null);
        json(res,201,{id:max}); return;
      }
      const rm=url.pathname.match(/^\/api\/admin\/records\/(\d+)$/);
      if(rm){ const id=Number(rm[1]); if(req.method==='GET'){const r=db.prepare('SELECT * FROM records WHERE id=?').get(id); if(!r){json(res,404,{error:'NOT_FOUND'});return;} json(res,200,r);return;} if(req.method==='PATCH'){const b=await body(req); const allowed=['num','settlementId','street','buildingType','surname','name','patronymic','soslovie','familyStatus','sex','serviceType','rank','position','servicePlace','registrationPlace','area_sazh','source','scanUrl','lat','lng','plotId']; const map={settlementId:'settlement_id',buildingType:'building_type',familyStatus:'family_status',serviceType:'service_type',servicePlace:'service_place',registrationPlace:'registration_place',scanUrl:'scan_url',area_sazh:'area_sazh',plotId:'plot_id'}; const parts=[],args=[]; for(const k of allowed) if(Object.prototype.hasOwnProperty.call(b,k)){parts.push(`${map[k]||k}=?`);args.push(b[k] === '' ? '' : b[k]);} if(!parts.length){json(res,422,{error:'NO_FIELDS'});return;} parts.push('updated_at=CURRENT_TIMESTAMP'); args.push(id); db.prepare(`UPDATE records SET ${parts.join(',')} WHERE id=?`).run(...args); json(res,200,{ok:true});return;} if(req.method==='DELETE'){db.prepare("UPDATE records SET status='archived',updated_at=CURRENT_TIMESTAMP WHERE id=?").run(id);json(res,200,{ok:true});return;} }
      const restoreMatch=url.pathname.match(/^\/api\/admin\/records\/(\d+)\/restore$/);
      if(restoreMatch && req.method==='POST'){const id=Number(restoreMatch[1]);const r=db.prepare("UPDATE records SET status='active',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='archived'").run(id);if(!r.changes){json(res,404,{error:'ARCHIVED_RECORD_NOT_FOUND'});return;}json(res,200,{ok:true,id});return;}
      if(url.pathname==='/api/admin/plots' && req.method==='GET'){ const rows=db.prepare("SELECT p.*,s.name settlement FROM plots p JOIN settlements s ON s.id=p.settlement_id WHERE p.status='active' ORDER BY p.id").all(); json(res,200,{items:rows.map(x=>({...x,geometry:JSON.parse(x.geometry_json),record_ids:db.prepare("SELECT id FROM records WHERE plot_id=? AND status=\'active\' ORDER BY id").all(x.id).map(r=>r.id)}))}); return; }
      if(url.pathname==='/api/admin/plots' && req.method==='POST'){const b=await body(req);try{validateGeometry(b.geometry);if(!b.settlementId||!b.legacyKey)throw new Error('settlementId и legacyKey обязательны');const r=db.prepare('INSERT INTO plots(settlement_id,legacy_key,geometry_json,focus_lat,focus_lng) VALUES(?,?,?,?,?)').run(b.settlementId,String(b.legacyKey),JSON.stringify(b.geometry),b.focusLat??null,b.focusLng??null);json(res,201,{id:Number(r.lastInsertRowid)});}catch(e){json(res,422,{error:e.message});}return;}
      const pm=url.pathname.match(/^\/api\/admin\/plots\/(\d+)$/); if(pm){const id=Number(pm[1]); if(req.method==='GET'){const p=db.prepare("SELECT p.*,s.name settlement FROM plots p JOIN settlements s ON s.id=p.settlement_id WHERE p.id=?").get(id);if(!p){json(res,404,{error:'NOT_FOUND'});return;}p.geometry=JSON.parse(p.geometry_json);p.record_ids=db.prepare("SELECT id FROM records WHERE plot_id=? AND status='active' ORDER BY id").all(id).map(x=>x.id);json(res,200,p);return;} if(req.method==='PATCH'){const b=await body(req);try{if(b.geometry)validateGeometry(b.geometry);const map={settlementId:'settlement_id',legacyKey:'legacy_key',geometry:'geometry_json',focusLat:'focus_lat',focusLng:'focus_lng'},parts=[],args=[];for(const k of Object.keys(map))if(Object.prototype.hasOwnProperty.call(b,k)){parts.push(map[k]+'=?');args.push(k==='geometry'?JSON.stringify(b[k]):b[k]);}if(!parts.length){json(res,422,{error:'NO_FIELDS'});return;}args.push(id);db.prepare('UPDATE plots SET '+parts.join(',')+' WHERE id=?').run(...args);json(res,200,{ok:true});}catch(e){json(res,422,{error:e.message});}return;} if(req.method==='DELETE'){const used=db.prepare("SELECT COUNT(*) n FROM records WHERE plot_id=? AND status='active'").get(id).n;if(used){json(res,409,{error:'PLOT_IN_USE',records:used});return;}db.prepare("UPDATE plots SET status='archived' WHERE id=?").run(id);json(res,200,{ok:true});return;}}
      if(url.pathname==='/api/admin/settlements' && req.method==='GET'){json(res,200,db.prepare("SELECT id,slug,name,color,bounds_json as bounds,sort_order as sortOrder FROM settlements WHERE active=1 ORDER BY sort_order").all().map(x=>({...x,bounds:JSON.parse(x.bounds)})));return;}
      if(url.pathname==='/api/admin/imports' && req.method==='POST'){const b=await body(req);try{
 let rows;
 if(b.kind==='xlsx'||b.kind==='xls'){
   const workbook=XLSX.read(Buffer.from(b.base64||'', 'base64'),{type:'buffer',cellDates:false});
   const dataSheets=workbook.SheetNames.map(name=>({name,rows:XLSX.utils.sheet_to_json(workbook.Sheets[name],{defval:'',raw:false})}))
     .filter(x=>x.rows.length && x.rows.some(row=>Object.keys(row).some(k=>['№ усадьбы','№ Усадьбы','num','номер','номер усадьбы'].includes(String(k).trim().toLowerCase()))));
   if(!dataSheets.length) throw new Error('Не найден лист с таблицей усадеб. Проверьте заголовок «№ усадьбы» или «num».');
   rows=dataSheets.flatMap(x=>x.rows.map(row=>({...row,__sheetName:x.name})));
 } else rows=b.kind==='csv'?parseCsv(b.content||''):JSON.parse(b.content||'[]');
 if(!Array.isArray(rows))throw new Error('Файл должен содержать таблицу/массив строк');
 const aliases={
   'id':'id','ид':'id','идентификатор':'id',
   'num':'num','номер':'num','№':'num','номер записи':'num','№ усадьбы':'num','№ усадьбы':'num','номер усадьбы':'num', 'порядковый номер строки в таблице':'id',
   'settlementid':'settlementId','settlement':'settlementId','поселение':'settlementId','населённый пункт':'settlementId','населенный пункт':'settlementId',
   'street':'street','улица':'street','улица / район':'street',
   'buildingtype':'buildingType','тип постройки':'buildingType','постройка':'buildingType','материал постройки':'buildingType','обывательское / казенное строение':'buildingType','обывательское / казённое строение':'buildingType',
   'surname':'surname','фамилия':'surname','name':'name','имя':'name','patronymic':'patronymic','отчество':'patronymic',
   'soslovie':'soslovie','сословие':'soslovie','сословно-профессиональная группа':'soslovie','family status':'familyStatus','семейное положение':'familyStatus','семейное положение (для женщин)':'familyStatus',
   'sex':'sex','пол':'sex','servicetype':'serviceType','род службы':'serviceType','принадлежность к службе':'serviceType','принадлежность к службе (только для мужчин)':'serviceType','принадлежность к службе (толко для мужчин)':'serviceType','rank':'rank','чин':'rank','чин (для жен и вдов - чин супруга)':'rank',
   'position':'position','должность':'position','должность / род занятий (для жен и вдов - должность супруга)':'position','должность / род занятий (для жен и вдов - должность супруга)':'position','должность / род занятий (для жен и вдов - должность супруга)':'position','serviceplace':'servicePlace','место службы':'servicePlace','место службы (для жен и вдов - место службы супруга)':'servicePlace',
   'registrationplace':'registrationPlace','место приписки':'registrationPlace','населенный пункт/ место приписки':'registrationPlace','area_sazh':'area_sazh','площадь':'area_sazh','площадь, саж²':'area_sazh','площадь (кв. саж.)':'area_sazh','сажень':'area_sazh',
   'source':'source','источник':'source','scanurl':'scanUrl','ссылка на скан':'scanUrl','ссылка':'scanUrl','ссылки':'scanUrl','скриншот':'scanUrl','примечание':'source','примечания':'source',
   'lat':'lat','широта':'lat','lng':'lng','lon':'lng','долгота':'lng','plotid':'plotId','id контура':'plotId','фамилия владельца':'surname','имя владельца':'name','отчество владельца':'patronymic'
 };
 rows=rows.map(row=>{const out={};const sheetName=String(row.__sheetName||'').toLowerCase();for(const [key,value] of Object.entries(row)){if(key==='__sheetName')continue;const clean=String(key).trim().toLowerCase().replace(/\\s+/g,' ');const target=aliases[clean]||key;out[target]=value;}const inferred=sheetName.includes('нижне-исетск')||sheetName.includes('нижне-исет')?'ni':sheetName.includes('уктус')?'uktus':sheetName.includes('екатеринбург')?'ekb':'';if(!out.settlementId)out.settlementId=b.settlementId||inferred;return out;});
 const report=validateImportRows(rows,b.mode||'add',b.settlementId||null);const r=db.prepare('INSERT INTO imports(kind,mode,status,report_json,payload_json) VALUES(?,?,?,?,?)').run(b.kind||'json',b.mode||'add',report.errors.length?'invalid':'validated',JSON.stringify(report),JSON.stringify({rows,settlementId:b.settlementId||null}));json(res,200,{id:Number(r.lastInsertRowid),canApply:!report.errors.length&&report.valid>0,report});}catch(e){json(res,422,{error:e.message});}return;}
      const im=url.pathname.match(/^\/api\/admin\/imports\/(\d+)\/apply$/); if(im&&req.method==='POST'){const rec=db.prepare('SELECT * FROM imports WHERE id=?').get(Number(im[1]));if(!rec){json(res,404,{error:'NOT_FOUND'});return;}if(rec.status!=='validated'){json(res,409,{error:'IMPORT_NOT_VALIDATED'});return;}const payload=JSON.parse(rec.payload_json);const rows=payload.rows.map(normalizeRecord);const applied={created:0,updated:0,skipped:0,archived:0};db.exec('BEGIN');try{for(const r of rows){let ex=r.id?db.prepare("SELECT id FROM records WHERE id=? AND status='active'").get(r.id):null;if(!ex)ex=db.prepare("SELECT id FROM records WHERE settlement_id=? AND num=? AND status='active'").get(r.settlementId,r.num);if(rec.mode==='add'&&ex){applied.skipped++;continue;}if(ex){applied.updated++;db.prepare('UPDATE records SET num=?,settlement_id=?,street=?,building_type=?,surname=?,name=?,patronymic=?,soslovie=?,family_status=?,sex=?,service_type=?,rank=?,position=?,service_place=?,registration_place=?,area_sazh=?,source=?,scan_url=?,lat=?,lng=?,plot_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(r.num,r.settlementId,r.street,r.buildingType,r.surname,r.name,r.patronymic,r.soslovie,r.familyStatus,r.sex,r.serviceType,r.rank,r.position,r.servicePlace,r.registrationPlace,r.area_sazh,r.source,r.scanUrl,r.lat,r.lng,r.plotId,ex.id);}else{applied.created++;const id=r.id||db.prepare('SELECT COALESCE(MAX(id),0)+1 id FROM records').get().id;db.prepare('INSERT INTO records(id,num,settlement_id,street,building_type,surname,name,patronymic,soslovie,family_status,sex,service_type,rank,position,service_place,registration_place,area_sazh,source,scan_url,lat,lng,plot_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,r.num,r.settlementId,r.street,r.buildingType,r.surname,r.name,r.patronymic,r.soslovie,r.familyStatus,r.sex,r.serviceType,r.rank,r.position,r.servicePlace,r.registrationPlace,r.area_sazh,r.source,r.scanUrl,r.lat,r.lng,r.plotId);}}if(rec.mode==='replace'&&payload.settlementId){const ids=new Set(rows.map(r=>r.id).filter(Boolean));for(const x of db.prepare("SELECT id FROM records WHERE settlement_id=? AND status='active'").all(payload.settlementId))if(!ids.has(x.id)){db.prepare("UPDATE records SET status='archived',updated_at=CURRENT_TIMESTAMP WHERE id=?").run(x.id);applied.archived++;}}db.prepare("UPDATE imports SET status='applied' WHERE id=?").run(rec.id);db.exec('COMMIT');json(res,200,{ok:true,report:{total:rows.length,valid:rows.length,actions:{create:applied.created,update:applied.updated,skip:applied.skipped,archive:applied.archived},errors:[]}});}catch(e){db.exec('ROLLBACK');json(res,500,{error:e.message});}return;}
      if(url.pathname==='/api/admin/releases' && req.method==='GET'){json(res,200,db.prepare('SELECT id,created_at as createdAt,note FROM releases ORDER BY id DESC').all());return;}
      if(url.pathname==='/api/admin/releases' && req.method==='POST'){const b=await body(req);const snap=snapshot();const r=db.prepare('INSERT INTO releases(snapshot_json,note) VALUES(?,?)').run(JSON.stringify(snap),b.note||'');json(res,201,{id:Number(r.lastInsertRowid)});return;}
      if(url.pathname==='/api/admin/preview' && req.method==='GET'){json(res,200,snapshot());return;}
      json(res,404,{error:'ADMIN_ROUTE_NOT_FOUND'}); return;
    }
    if (url.pathname === '/api/public/bootstrap' && req.method === 'GET') {
      await publicBootstrap(req, res);
      return;
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (url.pathname === '/admin/import-worker.js') {
        const file = path.join(root, 'server/admin/import-worker.js.gz');
        res.writeHead(200, {'Content-Type':'application/javascript', 'Content-Encoding':'gzip'});
        if (req.method === 'HEAD') res.end();
        else fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
        return;
      }
      if (url.pathname === '/admin' || url.pathname === '/admin/') {
        if (serveFile(req, res, 'server/admin/index.html')) return;
      } else if (/^\/admin\/(?:admin\.(?:js|css)|import-policy\.js|site-editor\.(?:js|css)|editor-(?:dom|table|glossary|filters|excel|tools)\.js)$/.test(url.pathname)) {
        if (serveFile(req, res, `server${url.pathname}`)) return;
      } else {
        const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
        const publicAsset = /^(?:js|css|assets|vendor)\/(?:[\w-]+\/)*[\w.-]+$/.test(rel) &&
          !path.posix.basename(rel).startsWith('.');
        const uploadedImage = /^data\/uploads\/[a-zA-Z0-9-]+\/[a-zA-Z0-9-]+\.(?:webp|png|jpe?g)$/.test(rel);
        if ((rel === 'index.html' || publicAsset || uploadedImage) && serveFile(req, res, rel)) return;
      }
    }
    json(res,404,{error:'NOT_FOUND'});
  } catch(e){ console.error(e); json(res,500,{error:'INTERNAL_ERROR',message:process.env.NODE_ENV==='development'?e.message:undefined}); }
});

server.listen(port,process.env.HOST || '127.0.0.1',()=>console.log(`GIS-EKB server: http://localhost:${port}`));
