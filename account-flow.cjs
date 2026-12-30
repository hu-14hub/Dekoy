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
const startPath='/google/start/'
function openBrowser(url,localAppData=process.env.LOCALAPPDATA){
 if(process.platform!=='win32'||!/^http:\/\/127\.0\.0\.1:4180\/google\/start\/[a-f0-9]{48}$/.test(url))fail('browser')
 return new Promise((resolve,reject)=>{
  // Use the registered HTTP handler. No dynamic shell commands or renderer URLs.
  const command="$ErrorActionPreference='Stop'; $p=New-Object System.Diagnostics.ProcessStartInfo; $p.FileName=[Console]::In.ReadToEnd(); $p.UseShellExecute=$true; [void][System.Diagnostics.Process]::Start($p)"
  const child=spawn(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
   ['-NoProfile','-NonInteractive','-Command',command],{env:{...process.env,LOCALAPPDATA:localAppData},windowsHide:true,stdio:['pipe','ignore','ignore'],shell:false,timeout:8000})
  const failed=()=>reject(Object.assign(Error('Browser unavailable'),{kind:'browser'}))
  child.once('error',failed)
  child.once('exit',code=>code===0?resolve():failed())
  child.stdin.on('error',failed)
  child.stdin.end(url)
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
 function start(pathname){
  if(!active||active.kind!=='google'||!active.path||active.path!==pathname||
     active.expires<=now()||active.code||active.exchanging||active.result)return null
  active.opened=true
  return active.authorize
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
    flow.path=startPath+randomBytes(24).toString('hex')
    flow.authorize=url.href
    const link=new URL(flow.path,redirect).href
    try{await browse(link)}catch{ /* A manual visit uses the same verifier. */ }
    return {state:'waiting',link,opened:!!flow.opened}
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
   if(!flow.code)return {state:'waiting',opened:!!flow.opened}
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
 return {start,callback,begin,poll,take,cancel}
}
module.exports={openBrowser,flows,redirect,proof,emailAddress}
