'use strict'
// Node only. Accept an authenticated user session from a trusted host, never a renderer account ID.
const {clean,maxBytes}=require('../profile-format.js')
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
function ensure(ok){if(!ok)throw Error('Account sync unavailable')}
const {preferenceBase}=require('../profile-store.cjs')
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
function combine(base,local,remote,choice){
 const left=preferenceBase(local),right=preferenceBase(remote)
 function resolve(a,b,prior){
  if(equal(a,b)||b===undefined)return a
  if(a===undefined)return b
  if(base&&equal(a,prior))return b
  if(base&&equal(b,prior))return a
  return choice==='device'?a:choice==='cloud'?b:undefined
 }
 // A clear invalidates only viewing data, even when resolving a library conflict.
 const reset=local.historyGeneration!==remote.historyGeneration
 const field=reset?'identity':'library'
 const selected=resolve(left[field],right[field],base?.[field])
 if(!selected)return null
 const data={...(selected===left[field]?local:remote),settings:{}}
 if(reset){
  const history=(local.historyGeneration||0)>(remote.historyGeneration||0)?local:remote
  data.historyGeneration=history.historyGeneration
  data.recent=history.recent
  data.progress=history.progress
  data.activity=history.activity
  const needed=new Set([...data.list,...data.recent,...data.progress.map(r=>r.id)])
  data.cards=[...new Map([...history.cards,...data.cards].filter(c=>needed.has(c.id)).map(c=>[c.id,c])).values()]
 }
 const keys=new Set([...Object.keys(left.preferences),...Object.keys(right.preferences)])
 for(const k of keys){
  const a=left.preferences[k],b=right.preferences[k]
  if(a===undefined&&b===undefined)continue
  const v=resolve(a,b,base?.preferences[k])
  if(v===undefined)return null
  if(['autoplay','providers','playback'].includes(k))data[k]=v
  else data.settings[k]=v
 }
 return clean(data)
}
function account(store,remote){
 ensure(uuid.test(remote.user))
 const owner='account:'+remote.user
 const load=()=>store.get(owner)
 const save=(revision,profile)=>store.put(owner,revision,clean(profile))
 const conflict=()=>({state:'conflict'})
 async function sync(choice,expected,deferPull=false){
  const local=load()
  const other=await remote.read(local.remote)
  const revision=other?.revision??0
  ensure(!other||(Number.isSafeInteger(revision)&&revision>0&&(revision===local.remote||other.data?.version===2)))
  if(revision!==local.remote){
   if(!other||revision<local.remote)return conflict()
   if(deferPull)return {state:'waiting'}
   const cloud=clean(other.data)
   // Missing fields in older backups are not instructions to reset settings.
   const data=local.data?combine(store.base(owner),local.data,cloud,expected===revision?choice:null):cloud
   if(!data)return {state:'conflict',remote:revision}
   let next=revision
   if(!equal(data,cloud)){
    next=await remote.write(revision,data)
    if(next===null)return conflict()
    ensure(next===revision+1)
   }
   const row=save(local.revision,data)
   store.acknowledge(owner,row.revision,next)
   if(next!==revision&&row.revision===local.revision)return {state:'uploaded'}
   return {state:'downloaded'}
  }
  if(!local.data||local.synced)return {state:'current'}
  const next=await remote.write(revision,local.data)
  if(next===null)return conflict()
  ensure(next===revision+1)
  store.acknowledge(owner,local.revision,next)
  return {state:'uploaded'}
 }
 return {load,save,sync}
}
// Only the project ID and publishable key ship. Session tokens stay in Node.
async function connect({project,publishableKey,accessToken},request=fetch){
 ensure(/^[a-z0-9]{20}$/.test(project)&&/^sb_publishable_[\w-]+$/.test(publishableKey)&&typeof accessToken==='string'&&accessToken.length>0)
 async function call(path,body){
  const res=await request('https://'+project+'.supabase.co/'+path,{method:body?'POST':'GET',redirect:'error',
   credentials:'omit',signal:AbortSignal.timeout(15000),headers:{apikey:publishableKey,Authorization:'Bearer '+accessToken,
   'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined})
  if(res.status===401)throw Object.assign(Error('Session expired'),{kind:'expired'})
  ensure(res.ok)
  const chunks=[];let n=0
  for await(const chunk of res.body){n+=chunk.length;ensure(n<=maxBytes*2);chunks.push(chunk)}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
 }
 const {id:user}=await call('auth/v1/user')
 ensure(uuid.test(user))
 return {user,async read(revision){
  if(revision){
   const meta=await call('rest/v1/dekoy_profiles?select=owner,revision&owner=eq.'+user)
   ensure(Array.isArray(meta)&&meta.length<=1&&(!meta.length||meta[0].owner===user))
   if(meta[0]?.revision===revision)return meta[0]
  }
  const rows=await call('rest/v1/dekoy_profiles?select=owner,revision,data&owner=eq.'+user)
  ensure(Array.isArray(rows)&&rows.length<=1&&(!rows.length||rows[0].owner===user))
  return rows[0]??null
 },write:(expected,data)=>call('rest/v1/rpc/save_dekoy_profile',{expected,body:clean(data)})}
}
module.exports={account,connect}
