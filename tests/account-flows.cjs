const {test}=require('node:test')
const assert=require('node:assert/strict')
const {createHash}=require('node:crypto')
const {createAccounts}=require('../account-service.cjs')
const {flows,redirect}=require('../account-flow.cjs')
const project='x'.repeat(20),config={project,publishableKey:'sb_publishable_fixture'}
const user={id:'00000000-0000-4000-8000-000000000002',email:'one@example.invalid',email_confirmed_at:'verified',identities:[{provider:'google'}]}
const code='fixture-code-123456789'
const token={access_token:'test-access',refresh_token:'test-refresh',expires_in:3600,user}
test('callback is single use, bound to a local device, expiring and cancelable',async()=>{
 let time=0,link
 const auth=async r=>r==='settings'?{external:{google:true}}:token
 const f=flows({project,auth,now:()=>time,browse:v=>{link=new URL(v)}})
 assert.equal(f.callback(new URLSearchParams({code})),false)
 const pending=await f.begin('a','google')
 assert.equal(pending.link,link.href)
 assert.equal(link.origin,'http://127.0.0.1:4180')
 assert.equal(f.start(link.pathname+'?x'),null)
 const url=new URL(f.start(link.pathname))
 assert.equal(url.origin,'https://'+project+'.supabase.co')
 assert.equal(url.searchParams.get('redirect_to'),redirect)
 assert.equal(url.searchParams.get('provider'),'google')
 assert(!url.searchParams.has('code_verifier'))
 await assert.rejects(f.poll('b'),{kind:'timeout'})
 assert.equal(f.callback(new URLSearchParams('code='+code+'&code='+code)),false)
 assert.equal(f.callback(new URLSearchParams({code})),true)
 assert.equal(f.callback(new URLSearchParams({code})),false)
 assert.deepEqual(await f.poll('a'),{state:'confirmGoogle',email:user.email})
 assert.throws(()=>f.take('a','recover'))
 assert.equal(f.take('a','google'),token)
 assert.equal(f.start(link.pathname),null)
 assert.throws(()=>f.take('a','google'))
 await f.begin('a','google');time+=610000
 await assert.rejects(f.poll('a'),{kind:'timeout'})
 await f.begin('a','google');f.cancel('a')
 assert(!f.callback(new URLSearchParams({code})))
})
test('disabled Google or mismatched recovery address fails closed',async()=>{
 const f=flows({project,now:Date.now,auth:async r=>r==='settings'?{external:{google:false}}:token,browse:()=>assert.fail()})
 await assert.rejects(f.begin('a','google'),{kind:'googleDisabled'})
 await f.begin('a','recover','other@example.invalid')
 f.callback(new URLSearchParams({code}))
 await assert.rejects(f.poll('a'),{kind:'denied'})
 assert.throws(()=>f.take('a','recover'))
})
test('PKCE, consent, identity checks, email update, recent login, and confirmed self-deletion',async()=>{
 let challenge,session,deleted,remove=false,emailChange=false,exchange=0
 const storage=()=>({read:async()=>session,write:async s=>{session=s}})
 const request=async(target,opts)=>{
  const url=new URL(target)
  assert.equal(url.origin,'https://'+project+'.supabase.co')
  const payload=opts.body?JSON.parse(opts.body):null
  if(url.pathname==='/auth/v1/settings')return Response.json({external:{google:true}})
  if(url.pathname==='/auth/v1/token'){
   exchange++
   assert.equal(url.searchParams.get('grant_type'),'pkce')
   assert.equal(payload.auth_code,code)
   assert.equal(createHash('sha256').update(payload.code_verifier).digest('base64url'),challenge)
   return Response.json(token)
  }
  assert.equal(opts.headers.Authorization,'Bearer test-access')
  if(url.pathname==='/auth/v1/user'){
   if(opts.method==='PUT'){
    assert.equal(payload.email,'changed@example.invalid')
    assert.equal(url.searchParams.get('redirect_to'),redirect);emailChange=true
   }
   return Response.json(user)
  }
  assert.equal(url.pathname,'/functions/v1/delete-self')
  assert.equal(opts.headers['X-Dekoy-Confirm'],'DELETE')
  assert.equal(payload,null)
  return new Response(null,{status:remove?204:403})
 }
 const run=createAccounts('',{forget:id=>{deleted=id}},{config,storage,request,browse:url=>{challenge=new URL(run.start(new URL(url).pathname)).searchParams.get('code_challenge')}})
 const call=(action,data={})=>run('a',{action,scope:session?.scope,...data})
 await call('google')
 assert.equal((await call('poll')).state,'waiting')
 run.callback(new URLSearchParams({code}))
 assert.equal((await call('poll')).state,'confirmGoogle')
 assert(!session);assert.equal(exchange,1)
 const info=await call('confirmGoogle')
 assert.equal(info.email,user.email);assert(!JSON.stringify(info).includes('test-access'))
 await call('changeEmail',{email:'changed@example.invalid'});assert(emailChange)
 await assert.rejects(call('deleteAccount',{confirmation:'no'}),{kind:'invalid'})
 await assert.rejects(call('deleteAccount',{confirmation:'DELETE'}),{kind:'recent'})
 assert(session);assert(!deleted)
 remove=true
 await call('deleteAccount',{confirmation:'DELETE'})
 assert.equal(session,null);assert.equal(deleted,'account:'+user.id)
})
test('local deletion removes the matching account only',t=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dekoy-delete-test-'))
 const store=require('../profile-store.cjs').openProfiles(dir)
 t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true})})
 const owner='account:'+user.id
 const data={version:2,list:[21],recent:[],progress:[],cards:[]}
 store.put(owner,0,data);store.acknowledge(owner,1,1)
 store.put(owner,1,{...data,list:[]})
 store.put('guest:fixture',0,data)
 assert.throws(()=>store.forget('guest:fixture'))
 store.forget(owner)
 assert.equal(store.get(owner).data,null)
 assert.equal(store.base(owner),null)
 assert.deepEqual(store.get('guest:fixture').data.list,[21])
})

test('failed browser launch offers a temporary local redirect, expiring without a callback',async()=>{
 let t=0
 const f=flows({project,now:()=>t,auth:async()=>({external:{google:true}}),browse:()=>{throw Error('no browser')}})
 const {link,opened}=await f.begin('a','google')
 assert.equal(opened,false)
 const path=new URL(link).pathname
 assert.equal(f.start(path+'0'),null)
 assert.equal((await f.poll('a')).opened,false)
 assert.equal(new URL(f.start(path)).hostname,project+'.supabase.co')
 assert.equal((await f.poll('a')).opened,true)
 t=600000
 assert.equal(f.start(path),null)
})
