'use strict'
const {randomBytes,createHash}=require('node:crypto')
const {spawn}=require('node:child_process')
const path=require('node:path')

const redirect='http://127.0.0.1:4180/account-confirmed'
function proof(){
 const verifier=randomBytes(48).toString('base64url')
 return {verifier,challenge:{code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'s256'}}
}
function fail(kind){throw Object.assign(Error('Account flow unavailable'),{kind})}
function emailAddress(value){
 if(typeof value!=='string'||value.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()))fail('invalid')
 return value.trim()
}
function openBrowser(url){
 if(process.platform!=='win32')fail('browser')
 return new Promise((resolve,reject)=>{
  const child=spawn(path.join(process.env.SystemRoot,'explorer.exe'),[url],{windowsHide:true,stdio:'ignore',shell:false})
  child.once('error',()=>reject(Object.assign(Error('Browser unavailable'),{kind:'browser'})))
  child.once('spawn',()=>{child.unref();resolve()})
 })
}
// One outstanding flow per local server. The callback can deliver a code, never
// select a session, request an action, launch a program or supply a return URL.
function flows({project,auth,now,browse=openBrowser}){
 let active,timer
 function clear(){
  clearTimeout(timer)
  active=null
 }
 function callback(query){
  const codes=query.getAll('code')
  if(!active||active.expires<=now()||active.code||active.result||active.exchanging)return false
  if(codes.length!==1||!/^[a-zA-Z0-9_-]{16,256}$/.test(codes[0])||query.has('error'))return false
  active.code=codes[0]
  return true
 }
 async function begin(device,kind,email){
  if(active&&active.expires>now()&&active.device!==device)fail('busy')
  clear()
  const {verifier,challenge}=proof()
  const flow=active={device,kind,verifier,expires:now()+600000}
  timer=setTimeout(clear,600000);timer.unref()
  try{
   if(kind==='google'){
    const settings=await auth('settings',undefined,undefined,'GET')
    if(settings?.external?.google!==true)fail('googleDisabled')
    const url=new URL('https://'+project+'.supabase.co/auth/v1/authorize')
    url.search=new URLSearchParams({provider:'google',redirect_to:redirect,...challenge,prompt:'select_account'})
    await browse(url.href)
   }else{
    flow.email=emailAddress(email)
    await auth('recover?redirect_to='+encodeURIComponent(redirect),{email:flow.email,...challenge})
   }
   return {state:'waiting'}
  }catch(e){clear();throw e}
 }
 function owned(device){
  if(!active||active.expires<=now()||active.device!==device)fail('timeout')
  return active
 }
 async function poll(device){
  const flow=owned(device)
  if(!flow.result){
   if(!flow.code)return {state:'waiting'}
   flow.exchanging=true
   try{
    const result=await auth('token?grant_type=pkce',{auth_code:flow.code,code_verifier:flow.verifier})
    const user=result?.user
    if(!user?.id||!user.email_confirmed_at||!user.email||!result.access_token)fail('denied')
    if(flow.kind==='recover'&&user.email.toLowerCase()!==flow.email.toLowerCase())fail('denied')
    if(flow.kind==='google'&&!user.identities?.some(x=>x.provider==='google'))fail('denied')
    if(active!==flow)fail('timeout')
    flow.result=result
    delete flow.code;delete flow.verifier
   }catch(e){if(flow===active)clear();throw e}
  }
  return {state:flow.kind==='google'?'confirmGoogle':'newPassword',email:flow.result.user.email}
 }
 function take(device,kind){
  const flow=owned(device)
  if(flow.kind!==kind||!flow.result)fail('denied')
  clear()
  return flow.result
 }
 function cancel(device){if(active?.device===device)clear()}
 return {callback,begin,poll,take,cancel}
}
module.exports={flows,redirect,proof,emailAddress}
