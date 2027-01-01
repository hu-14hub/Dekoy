'use strict'
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto')
const {clean,maxBytes}=require('./profile-format.js')
const digest=value=>crypto.createHash('sha256').update(value).digest('hex')
// The entire library stays a single conflict domain. Settings merge independently.
function preferenceBase(data){
 const {settings={},autoplay,playback,providers,...library}=data
 return {identity:digest(JSON.stringify([library.list,library.profile])),library:digest(JSON.stringify(library)),preferences:{...settings,autoplay,playback,providers}}
}
function openProfiles(root){
 if(!root||!path.isAbsolute(root))throw Error('Missing user storage')
 const dir=path.join(root,'Dekoy','Profiles')
 fs.mkdirSync(dir,{recursive:true})
 const file=path.join(dir,'library.sqlite')
 for(const item of [path.dirname(dir),dir,file,file+'-wal',file+'-shm']){
  if(fs.lstatSync(item,{throwIfNoEntry:false})?.isSymbolicLink())throw Error('Unexpected profile link')
 }
 const {DatabaseSync}=require('node:sqlite')
 const db=new DatabaseSync(file)
 try{
  if(db.prepare('PRAGMA user_version').get().user_version>1)throw Error('Profile format too new')
  db.exec('PRAGMA busy_timeout=2500; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;')
  db.exec('BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS profiles(owner TEXT PRIMARY KEY,revision INTEGER NOT NULL,current TEXT NOT NULL,previous TEXT,changed INTEGER NOT NULL,cloud_rev INTEGER NOT NULL DEFAULT 0,cloud_hash TEXT) STRICT; PRAGMA user_version=1; COMMIT;')
 }catch(e){db.close();throw e}
 // Keep a compact three-way merge base. Older SQLite files remain readable.
 db.exec('CREATE TABLE IF NOT EXISTS preference_base(owner TEXT PRIMARY KEY, remote INTEGER NOT NULL, base TEXT NOT NULL) STRICT')
 const row=db.prepare('SELECT * FROM profiles WHERE owner=?')
 const baseRow=db.prepare('SELECT * FROM preference_base WHERE owner=?')
 const setBase=db.prepare('INSERT OR REPLACE INTO preference_base(owner,remote,base) VALUES(?,?,?)')
 function base(owner){
  const r=row.get(owner)
  if(!r?.cloud_rev)return null
  if(r.cloud_hash===digest(r.current))return preferenceBase(clean(JSON.parse(r.current)))
  const prior=baseRow.get(owner)
  if(prior?.remote===r.cloud_rev)return JSON.parse(prior.base)
  if(r.previous&&digest(r.previous)===r.cloud_hash)return preferenceBase(clean(JSON.parse(r.previous)))
  return null
 }
 function get(owner){
  const r=row.get(owner)
  return r?{revision:r.revision,data:clean(JSON.parse(r.current)),remote:r.cloud_rev,synced:r.cloud_hash===digest(r.current)}:
   {revision:0,data:null,remote:0,synced:false}
 }
 function put(owner,revision,data){
  const payload=JSON.stringify(clean(data))
  db.exec('BEGIN IMMEDIATE')
  try{
   const old=row.get(owner)
   if(old?.current!==payload){
    const before=old?JSON.parse(old.current).historyGeneration||0:0
    const after=JSON.parse(payload).historyGeneration||0
    if(after<before||(old?.revision??0)!==revision)throw Object.assign(Error('Version conflict'),{status:409})
    if(old?.cloud_rev&&old.cloud_hash===digest(old.current)){
     setBase.run(owner,old.cloud_rev,JSON.stringify(preferenceBase(clean(JSON.parse(old.current)))))
    }
    if(!old)db.prepare('INSERT INTO profiles(owner,revision,current,changed) VALUES(?,1,?,?)').run(owner,payload,Date.now())
    else db.prepare('UPDATE profiles SET previous=CASE WHEN ? THEN NULL ELSE current END,current=?,revision=revision+1,changed=? WHERE owner=?').run(Number(after>before),payload,Date.now(),owner)
   }
   const result=get(owner)
   db.exec('COMMIT')
   return result
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 function acknowledge(owner,revision,remote){
  if(!Number.isSafeInteger(remote)||remote<=0)throw Error('Invalid revision')
  const r=row.get(owner)
  if(!r||r.revision!==revision||!db.prepare('UPDATE profiles SET cloud_rev=?,cloud_hash=? WHERE owner=? AND revision=? AND cloud_rev<=?')
    .run(remote,digest(r.current),owner,revision,remote).changes)throw Error('Concurrent profile edit')
 }
 function forget(owner){
  if(!/^account:[a-f0-9-]{36}$/.test(owner))throw Error('Invalid account')
  db.exec('BEGIN IMMEDIATE')
  try{
   db.prepare('DELETE FROM preference_base WHERE owner=?').run(owner)
   db.prepare('DELETE FROM profiles WHERE owner=?').run(owner)
   db.exec('COMMIT')
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 return {get,put,base,acknowledge,forget,close:()=>db.close()}
}
function endpoint(root,options){
 let store,accounts
 const reply=(res,status,data={})=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}).end(JSON.stringify(data))
 async function handle(req,res){
  const h=req.headers
  if(req.method!=='POST'||h.origin!=='http://127.0.0.1:'+req.socket.localPort||h['content-type']!=='application/json'||
   !/^[0-9a-f]{64}$/.test(h['x-dekoy-profile']||'')||h['sec-fetch-site']&&h['sec-fetch-site']!=='same-origin')return reply(res,403)
  const limit=maxBytes+1024
  if(!h['content-length']||Number(h['content-length'])>limit)return reply(res,413)
  try{
   const chunks=[];let n=0
   for await(const chunk of req){n+=chunk.length;if(n>limit)return reply(res,413);chunks.push(chunk)}
   const input=JSON.parse(Buffer.concat(chunks).toString('utf8'))
   // The renderer can address only its own random guest capability, never an account.
   const owner='guest:'+digest(h['x-dekoy-profile'])
   store??=openProfiles(root)
   if(input.account===true){
    accounts??=require('./account-service.cjs').createAccounts(root,store,options)
    const result=await accounts(digest(h['x-dekoy-profile']),input)
    return reply(res,200,result)
   }
   if(input.action==='read')return reply(res,200,store.get(owner))
   if(input.action!=='save'||input.data?.version!==2||!Number.isSafeInteger(input.revision)||input.revision<0)return reply(res,400)
   const {revision}=store.put(owner,input.revision,input.data)
   reply(res,200,{revision})
  }catch(e){
   if(e.kind)return reply(res,400,{error:e.kind})
   reply(res,e.status===409?409:e instanceof SyntaxError||e.message==='Invalid library record'?400:503)}
 }
 return {handle,start:path=>accounts?.start(path),callback:query=>accounts?.callback(query),close:()=>store?.close()}
}
module.exports={openProfiles,endpoint,preferenceBase}
