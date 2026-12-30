'use strict'
const {randomBytes,createHash}=require('node:crypto')
const {account,connect}=require('./account/sync.cjs')
const {vault}=require('./account-vault.cjs')
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
function fail(kind){throw Object.assign(Error('Account request failed'),{kind})}
function createAccounts(root,store,{config=require('./supabase-config.cjs'),request=fetch,storage=vault,now=Date.now}={}){
 const {project,publishableKey}=config
 const enabled=/^[a-z0-9]{20}$/.test(project)&&/^sb_publishable_[\w-]+$/.test(publishableKey)
 const sessions=new Map()
 async function auth(route,body,access){
  const res=await request('https://'+project+'.supabase.co/auth/v1/'+route,{method:'POST',redirect:'error',credentials:'omit',
   signal:AbortSignal.timeout(12000),headers:{apikey:publishableKey,'Content-Type':'application/json',
    ...(access?{Authorization:'Bearer '+access}:{})},body:JSON.stringify(body)})
  if(!res.ok){
   const code=(await res.json().catch(()=>({})))?.error_code
   if(res.status===429)fail('rate')
   if(res.status>=500)fail('offline')
   if(route.includes('refresh_token'))fail('expired')
   if(code==='email_not_confirmed')fail('confirm')
   if(code==='email_address_not_authorized'||code==='email_provider_disabled')fail('sender')
   if(code==='weak_password')fail('weak')
   fail('denied')
  }
  return res.status===204?null:res.json()
 }
 function channel(device){
  const disk=storage(root,device)
  let session,transport,queue=Promise.resolve()
  async function set(next){
   await disk.write(next)
   session=next;transport=null
  }
  async function bind(result,prior){
   if(typeof result?.access_token!=='string'||typeof result.refresh_token!=='string'||!uuid.test(result.user?.id))fail('denied')
   const remote=await connect({...config,accessToken:result.access_token},request)
   if(remote.user!==result.user.id||prior&&prior.user!==remote.user)fail('expired')
   const expires=Number(result.expires_at)*1000||now()+Number(result.expires_in)*1000
   if(!Number.isFinite(expires))fail('denied')
   await set({project,user:remote.user,email:result.user.email,scope:prior?.scope??randomBytes(16).toString('hex'),
    access:result.access_token,refresh:result.refresh_token,expires})
   transport=remote
  }
  async function client(){
   if(session.expires<=now()+90000){
    const result=await auth('token?grant_type=refresh_token',{refresh_token:session.refresh})
    await bind(result,session)
   }
   transport??=await connect({...config,accessToken:session.access},request)
   if(transport.user!==session.user)fail('expired')
   return account(store,transport)
  }
  const info=()=>session?{enabled,scope:session.scope,email:session.email}:{enabled,scope:''}
  async function run(q){
   if(session===undefined)session=await disk.read()
   if(session&&session.project!==project)fail('configuration')
   if(q.action==='status')return info()
   if((q.scope||'')!==(session?.scope||''))fail('changed')
   if(q.action==='logout'){
    if(session){
     const access=session.access
     await set(null)
     await auth('logout?scope=local',{},access).catch(()=>{})
    }
    return info()
   }
   if(['signup','login','verify'].includes(q.action)){
    if(session)fail('changed')
    const email=q.email?.trim()
    if(typeof email!=='string'||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail('invalid')
    let result
    if(q.action==='verify'){
     if(!/^\d{6,10}$/.test(q.code))fail('invalid')
     result=await auth('verify',{email,token:q.code,type:'email'})
    }else{
     if(typeof q.password!=='string'||!q.password||q.password.length>1024)fail('invalid')
     if(q.action==='signup'&&q.password.length<8)fail('weak')
     if(q.action==='login')result=await auth('token?grant_type=password',{email,password:q.password})
     else{
      // Confirmation only. Discard the verifier so the browser cannot obtain a session.
      const challenge=createHash('sha256').update(randomBytes(48).toString('base64url')).digest('base64url')
      const redirect=encodeURIComponent('http://127.0.0.1:4180/account-confirmed')
      result=await auth('signup?redirect_to='+redirect,{email,password:q.password,code_challenge:challenge,code_challenge_method:'s256'})
     }
     if(q.action==='signup'&&!result?.access_token)return {...info(),state:'confirm'}
    }
    await bind(result)
    return info()
   }
   if(!session)fail('expired')
   const owner='account:'+session.user
   if(q.action==='read')return {...info(),...store.get(owner)}
   if(q.action==='save'){
    if(q.data?.version!==2||!Number.isSafeInteger(q.revision)||q.revision<0)fail('invalid')
    return {...info(),revision:store.put(owner,q.revision,q.data).revision}
   }
   if(q.action!=='sync')fail('invalid')
   const current=store.get(owner)
   if(q.choice&&q.revision!==current.revision)fail('changed')
   try{
    const c=await client()
    const sync=await c.sync(q.choice,q.expected,q.deferPull===true)
    const state=c.load()
    return {...info(),...sync,revision:state.revision,...(q.revision!==state.revision?{data:state.data}:{})}
   }catch(error){
    if(error.kind==='expired'){await set(null);fail('expired')}
    throw error
   }
  }
  return q=>{
   const result=queue.then(()=>run(q))
   queue=result.catch(()=>{})
   return result
  }
 }
 return (device,q)=>{
  if(!enabled)return {enabled:false,scope:''}
  if(!sessions.has(device)){
   if(sessions.size>=16)fail('busy')
   sessions.set(device,channel(device))
  }
  return sessions.get(device)(q)
 }
}
module.exports={createAccounts}
