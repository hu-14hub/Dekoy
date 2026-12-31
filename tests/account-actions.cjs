'use strict'
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {once}=require('node:events'),{createHash}=require('node:crypto')
const {chromium}=require('playwright-core')
;(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dekoy-account-controls-'))
 process.argv.push('--desktop')
 process.env.LOCALAPPDATA=root
 const user={id:'10000000-0000-4000-8000-000000000001',email:'test@example.invalid',identities:[{provider:'google'}],email_confirmed_at:'yes'}
 const config={project:'x'.repeat(20),publishableKey:'sb_publishable_fixture'}
 let challenge,reset=false,updated=false,deleted=0,launches=0
 const request=async (target,opts)=>{
  const u=new URL(target),body=opts.body&&JSON.parse(opts.body)
  assert.equal(u.hostname,config.project+'.supabase.co')
  if(u.pathname==='/auth/v1/settings')return Response.json({external:{google:true}})
  if(u.pathname==='/auth/v1/recover'){
   challenge=body.code_challenge
   assert.equal(body.email,user.email)
   return Response.json({})
  }
  if(u.pathname==='/auth/v1/token'){
   assert.equal(createHash('sha256').update(body.code_verifier).digest('base64url'),challenge)
   assert.equal(body.auth_code,'synthetic-grant-12345')
   return Response.json({user,access_token:'mock-access',refresh_token:'mock-refresh',expires_in:3600})
  }
  assert.equal(opts.headers.Authorization,'Bearer mock-access')
  if(u.pathname==='/auth/v1/user'){
   if(opts.method==='PUT'){
    if(body.password)reset=body.password==='new-secret-1234'
    if(body.email)updated=body.email==='next@example.invalid'
   }
   return Response.json(user)
  }
  if(u.pathname==='/auth/v1/logout')return new Response(null,{status:204})
  if(u.pathname==='/rest/v1/dekoy_profiles')return Response.json([])
  if(u.pathname==='/functions/v1/delete-self'){
   assert.equal(opts.headers['X-Dekoy-Confirm'],'DELETE')
   deleted++;return new Response(null,{status:204})
  }
  throw Error('unexpected request')
 }
 let failed=true
 const server=require('../serve.cjs').createDekoyServer(undefined,{request,config,browse:async href=>{
  if(failed)throw Error('No default browser')
  const redirect=await fetch('http://127.0.0.1:'+server.address().port+new URL(href).pathname,{redirect:'manual'})
  assert.equal(redirect.status,302)
  const u=new URL(redirect.headers.get('location'))
  assert.equal(u.searchParams.get('provider'),'google')
  challenge=u.searchParams.get('code_challenge');launches++
 }})
 const browser=await chromium.launch({channel:'msedge'})
 try{
  server.listen(0,'127.0.0.1');await once(server,'listening')
  const base='http://127.0.0.1:'+server.address().port,origin='http://127.0.0.1:4180'
  const p=await browser.newPage(),errors=[]
  p.on('pageerror',err=>errors.push(err.message))
  p.setDefaultTimeout(13000)
  await p.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url())
   if(u.origin!==origin)return route.abort()
   const r=await route.fetch({url:base+u.pathname,headers:{...req.headers(),origin:base,host:new URL(base).host}})
   if(u.pathname==='/profile')assert(!/mock-access|mock-refresh|new-secret|synthetic-grant/.test(await r.text()))
   return route.fulfill({response:r})
  })
  const callback=async()=>{
   const r=await fetch(base+'/account-confirmed?code=synthetic-grant-12345')
   const html=await r.text()
   assert.match(html,/Continue in the Account panel/)
   assert(!html.includes('synthetic-grant'))
  }
  const open=async()=>{await p.click('#db-settings');await p.click('.studio-side [data-page="10"]')}
  const btn=name=>p.getByRole('button',{name,exact:true}).click()
  const fill=(name,value)=>p.fill('#settings-account [name='+name+']',value)
  await p.goto(origin+'#my-list');await open()
  await fill('email',user.email)
  await p.locator('.password-heading').getByRole('button',{name:'Forgot password?'}).click()
  assert.equal(await p.locator('#settings-account [name=email]').inputValue(),user.email)
  await btn('Send reset link')
  await p.getByText(/If an account exists/).waitFor();await callback()
  await fill('password','new-secret-1234');await fill('repeat','mismatch-1234');await btn('Save password')
  await p.getByText(/passwords do not match/).waitFor();assert(!reset)
  await fill('password','new-secret-1234');await fill('repeat','new-secret-1234');await btn('Save password')
  await p.getByText(/Password changed/).waitFor();assert(reset)
  const button=p.locator('.google-signin')
  await button.locator('img').waitFor()
  for(const width of [1440,390,1280]){
   await p.setViewportSize({width,height:850})
   await p.waitForTimeout(350)
   const metrics=await button.evaluate(b=>{
    const rect=b.getBoundingClientRect(),r=b.parentElement.getBoundingClientRect(),img=b.querySelector('img')
    return [Math.abs(rect.x-r.x),Math.abs(rect.width-r.width),img.naturalWidth,img.getBoundingClientRect().width]
   })
   assert(metrics[0]<1&&metrics[1]<1&&metrics[2]===20&&metrics[3]===22,JSON.stringify({width,metrics}))
  }
  await btn('Continue with Google')
  await p.getByText(/Waiting for your browser/).waitFor()
  const link=await p.locator('.signin-fallback input').inputValue()
  assert.match(link,/^http:\/\/127\.0\.0\.1:4180\/google\/start\/[0-9a-f]{48}$/)
  const visit=()=>fetch(base+new URL(link).pathname,{redirect:'manual'})
  assert.equal((await visit()).status,302)
  await p.getByText(/Choose your account/).waitFor()
  await btn('Cancel')
  await button.waitFor()
  assert.equal((await visit()).status,410)
  failed=false
  console.log('PASS centered Google icon at three widths, browser fallback, redirect and cancellation')
  await btn('Continue with Google');await p.getByText(/Choose your account/).waitFor()
  assert.equal(launches,1);await callback()
  await p.getByText(/Continue as test@example.invalid/).waitFor()
  assert.equal(await p.evaluate(()=>ProfileCache.scope),'')
  await btn('Confirm sign-in')
  await p.waitForFunction(()=>typeof ProfileMirror!=='undefined'&&ProfileMirror.status.state==='synced')
  await open()
  await btn('Change email');await fill('email','next@example.invalid');await btn('Send confirmation')
  await p.getByText(/Check both inboxes and follow/).waitFor();assert(updated)
  await btn('Delete account');await fill('confirmation','wrong');await btn('Permanently delete account')
  await p.getByText(/Type DELETE exactly/).waitFor();assert.equal(deleted,0)
  await fill('confirmation','DELETE');await btn('Permanently delete account')
  await p.waitForFunction(()=>typeof ProfileMirror!=='undefined'&&ProfileMirror.status.state==='guest')
  assert.equal(deleted,1);assert.deepEqual(errors,[])
  console.log('PASS simulated link recovery, mismatched password refusal, Google confirmation, email update, deletion confirmation and guest return')
 }finally{
  await browser.close()
  const done=once(server,'close')
  server.close();server.closeAllConnections();await done
  fs.rmSync(root,{recursive:true,force:true,maxRetries:3})
 }
})()
