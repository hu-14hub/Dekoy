const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {once}=require('node:events'),{chromium}=require('playwright-core')
;(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dekoy-account-'))
 process.argv.push('--desktop')
 process.env.LOCALAPPDATA=root
 const user={id:'00000000-0000-4000-8000-000000000001',email:'user@example.invalid'}
 const config={project:'x'.repeat(20),publishableKey:'sb_publishable_fixture'}
 let row,refresh=0,clock=Date.now(),signedOut=0
 const request=async(url,options)=>{
  const u=new URL(url),v=options.body?JSON.parse(options.body):null
  assert.equal(u.hostname,config.project+'.supabase.co');assert.equal(options.redirect,'error')
  if(u.pathname==='/auth/v1/signup'){
   assert.equal(u.searchParams.get('redirect_to'),'http://127.0.0.1:4180/account-confirmed')
   assert.equal(v.code_challenge_method,'s256');assert.match(v.code_challenge,/^[\w-]{43}$/)
   return Response.json({id:user.id})
  }
  if(['/auth/v1/verify','/auth/v1/token'].includes(u.pathname)){
   if(v.refresh_token){assert.equal(v.refresh_token,'test-refresh');refresh++}
   if(v.token)assert.equal(v.token,'12345678')
   return Response.json({access_token:'test-access',refresh_token:'test-refresh',expires_in:3600,user})
  }
  assert.equal(options.headers.Authorization,'Bearer test-access')
  if(u.pathname==='/auth/v1/user')return Response.json(user)
  if(u.pathname==='/auth/v1/logout'){signedOut++;return new Response(null,{status:204})}
  if(u.pathname==='/rest/v1/dekoy_profiles')return Response.json(row?[row]:[])
  assert.equal(u.pathname,'/rest/v1/rpc/save_dekoy_profile')
  if(v.expected!==(row?.revision||0))return Response.json(null)
  row={owner:user.id,revision:v.expected+1,data:v.body};return Response.json(row.revision)
 }
 const browser=await chromium.launch({channel:'msedge'})
 const servers=new Map(),errors=[],origin='http://127.0.0.1:4180'
 async function serve(id){
  const dir=path.join(root,id);fs.mkdirSync(dir,{recursive:true});process.env.LOCALAPPDATA=dir
  const s=require('../serve.cjs').createDekoyServer(undefined,{config,request,now:()=>clock})
  s.listen(0,'127.0.0.1');await once(s,'listening');servers.set(id,s)
 }
 async function close(id){
  const s=servers.get(id),done=once(s,'close')
  s.close();s.closeAllConnections();await done;servers.delete(id)
 }
 async function open(id){
  await serve(id)
  const p=await browser.newPage()
  p.setDefaultTimeout(12000)
  p.on('pageerror',err=>errors.push(err.message))
  await p.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url())
   if(u.origin!==origin)return route.abort()
   const base='http://127.0.0.1:'+servers.get(id).address().port
   const r=await route.fetch({url:base+u.pathname,headers:{...req.headers(),origin:base,host:new URL(base).host}})
   if(u.pathname==='/profile')assert(!/test-access|test-refresh/.test(await r.text()))
   return route.fulfill({response:r})
  })
  await p.goto(origin+'#my-list')
  await p.click('#db-settings');await p.click('.studio-side [data-page="10"]')
  await p.locator('#settings-account input[type=email]').waitFor()
  return p
 }
 const signed=p=>p.waitForFunction(()=>typeof ProfileMirror!=='undefined'&&ProfileMirror.status.state==='synced')
 const button=(p,name)=>p.getByRole('button',{name,exact:true}).click()
 async function login(p,signup){
  if(signup)await button(p,'Create account')
  await p.fill('#settings-account [name=email]',user.email)
  await p.fill('#settings-account [name=password]','test-password')
  await button(p,signup?'Create account':'Sign in')
  if(signup){
   await p.getByText(/Open the confirmation link/).waitFor()
   const response=await fetch('http://127.0.0.1:'+servers.get('a').address().port+'/account-confirmed?code=inert-test')
   assert.equal(response.status,200);assert(!(await response.text()).includes('inert-test'))
   await button(p,'Back to sign in')
   await login(p,false)
  }
 }
 try{
  const a=await open('a')
  const password=a.locator('#settings-account [name=password]')
  await button(a,'Show password')
  assert.equal(await password.getAttribute('type'),'text')
  await button(a,'Show password')
  assert.equal(await password.getAttribute('type'),'password')
  await a.click('#settings-account .link')
  await a.getByText('Backup preview',{exact:true}).waitFor()
  assert.equal(await a.locator('#settings-backup .covers').count(),0)
  await a.click('.studio-side [data-page="10"]')
  await a.evaluate(()=>{persist('dekoy:profile',{name:'GuestOnly'})})
  await login(a,true);await signed(a)
  assert(!row)
  await a.evaluate(()=>{
   persist('dekoy:profile',{name:'Signed in',goal:7})
   persist('dekoy:activity',{'2026-12-30':45})
   save(0)
   WatchHistory.save({i:0,aniId:21,episode:892,arc:true},83.125,1234)
  })
  await a.waitForFunction(()=>ProfileMirror.status.state==='pending')
  await signed(a)
  assert.deepEqual(row.data.list,[21]);assert.equal(row.data.profile.name,'Signed in')
  const b=await open('b');await login(b,false);await signed(b)
  const data=await b.evaluate(()=>LibraryTransfer.snapshot())
  assert.deepEqual(data.list,[21]);assert.equal(data.progress[0].episodes[892].position,83.125)
  assert.equal(data.profile.goal,7)
  // Device B edits while A stays signed in. Reconnection should pull without another login.
  await b.evaluate(()=>persist('dekoy:profile',{name:'From B',goal:11}))
  await b.waitForFunction(()=>ProfileMirror.status.state==='pending')
  await signed(b)
  assert.equal(row.data.profile.name,'From B')
  await Promise.all([a.waitForEvent('load'),a.evaluate(()=>window.dispatchEvent(new Event('online')))])
  await a.waitForFunction(()=>typeof ProfileMirror!=='undefined'&&ProfileMirror.status.state==='synced'&&LibraryTransfer.snapshot().profile?.goal===11)
  assert.equal(await a.evaluate(()=>LibraryTransfer.snapshot().progress[0].episodes[892].position),83.125)
  await close('b');clock+=3700000;await serve('b')
  await b.reload();await signed(b);assert(refresh>0)
  const dir=path.join(root,'b','Dekoy','Sessions')
  assert(!fs.readFileSync(path.join(dir,fs.readdirSync(dir)[0])).includes('test-refresh'))
  await b.click('#db-settings');await b.click('.studio-side [data-page="10"]')
  assert.equal(await b.locator('#settings-account .profile-cover b').textContent(),'From B')
  await button(b,'Sign out')
  await b.waitForFunction(()=>typeof ProfileMirror!=='undefined'&&ProfileMirror.status.state==='guest')
  assert.equal(await b.evaluate(()=>LibraryTransfer.snapshot().list.length),0)
  assert.equal(fs.readdirSync(dir).length,0);assert.equal(signedOut,1)
  await a.click('#db-settings');await a.click('.studio-side [data-page="10"]');await button(a,'Sign out')
  await a.waitForFunction(()=>typeof ProfileMirror!=='undefined'&&ProfileMirror.status.state==='guest')
  assert.equal(await a.evaluate(()=>LibraryTransfer.snapshot().profile.name),'GuestOnly')
  assert.deepEqual(errors,[])
  console.log('PASS simulated Auth signup, confirmation, login, two-way replication on edit and reconnect, Windows DPAPI restart and refresh, sign-out and guest isolation')
 }finally{
  await browser.close()
  for(const id of servers.keys())await close(id)
  fs.rmSync(root,{recursive:true,force:true,maxRetries:3})
 }
})()
