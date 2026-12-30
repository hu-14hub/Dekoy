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
  // Exercise real settings controls independently of library changes.
  const tab=(p,i)=>p.click('.studio-side [data-page="'+i+'"]')
  await a.click('#db-settings');await tab(a,7)
  await tab(a,10)
  await a.click('#settings-account .edit-identity')
  for(const [id,kind,art] of [['photo','avatar','21'],['banner','banner','21519']]){
   await a.setInputFiles('#upload-'+id+' + input',path.join(process.cwd(),'art',art+'.jpg'))
   await button(a,'Adjust '+kind)
   const canvas=a.locator('dialog.db-crop canvas')
   await canvas.waitFor()
   const before=await canvas.evaluate(c=>c.toDataURL())
   await a.locator('.db-crop input').press('PageUp')
   await canvas.press('ArrowDown')
   assert(await canvas.evaluate((c,value)=>c.toDataURL()!==value,before))
   const box=await canvas.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2
   const zoomed=await canvas.evaluate(c=>c.toDataURL())
   await a.mouse.move(x,y);await a.mouse.down();await a.mouse.move(x-18,y-22);await a.mouse.up()
   assert(await canvas.evaluate((c,value)=>c.toDataURL()!==value,zoomed))
   await button(a,'Apply crop')
   await canvas.waitFor({state:'detached'})
  }
  await a.locator('.db-position input').press('End')
  assert(await a.locator('.db-halo .avatar').evaluateAll(els=>els.length===3&&els.every(el=>el.closest('button').disabled&&getComputedStyle(el,':before').animationName==='db-spin')))
  await button(a,'Save changes')
  await a.locator('#settings-account .edit-identity').waitFor()
  // An edit immediately after the initial upload is coalesced for up to 30 s.
  await a.waitForFunction(()=>ProfileMirror.status.state==='synced',null,{timeout:45000})
  const pictures=row.data.profile
  assert.equal(pictures.goal,7)
  assert.equal(pictures.bannerY,100)
  assert.deepEqual(Object.keys(pictures).sort(),['avatar','banner','bannerY','goal','name'])
  for(const k of ['banner','avatar'])assert(pictures[k].startsWith('data:image/jpeg;base64,'))
  assert(await a.locator('.profile-cover .avatar').evaluate(el=>el.style.backgroundImage.includes('data:image/jpeg')))
  await tab(a,7)
  await a.selectOption('#idtop','Trending')
  await tab(a,0);await a.selectOption('#idskip','30 seconds');await a.uncheck('#idauto')
  await tab(a,1);await a.check('#idhdr');await a.selectOption('#idquality','720p')
  await tab(a,2);await a.uncheck('#idsync');await a.waitForSelector('#idsync:enabled')
  await a.selectOption('#idfont','Georgia')
  await tab(a,3);await a.check('#idmotion')
  await tab(a,8);await a.check('#idseason')
  await tab(a,9);await a.selectOption('#idbuffer','20 seconds')
  await tab(a,4);await a.selectOption('.playback-settings select','torrent')
  await a.locator('.provider-options-grid input[value=nyaa]').uncheck()
  await tab(a,5);await a.locator('[data-provider=animetosho] input').uncheck()
  await a.locator('.subtitle-providers').getByText('Settings saved.').waitFor()
  await tab(a,10);await button(a,'Sync now');await signed(a)
  const chosen={top:'Trending',skip:'30 seconds',hdr:true,quality:'720p',sync:false,font:'Georgia',motion:true,season:true,buffer:'20 seconds',subtitle_animetosho:false}
  assert.deepEqual(row.data.settings,chosen)
  assert.equal(row.data.autoplay,false);assert.equal(row.data.playback.source,'torrent')
  assert(!row.data.providers.includes('nyaa'))
  await a.keyboard.press('Escape')
  await a.evaluate(()=>ProfileCache.store.setItem('dekoy:seen-alerts','["local-only"]'))
  const b=await open('b');await login(b,false);await signed(b)
  const data=await b.evaluate(()=>LibraryTransfer.snapshot())
  assert.deepEqual(data.list,[21]);assert.equal(data.progress[0].episodes[892].position,83.125)
  assert.equal(data.profile.goal,7)
  const samePictures=profile=>profile.avatar===pictures.avatar&&profile.banner===pictures.banner&&profile.bannerY===pictures.bannerY
  assert(samePictures(data.profile))
  console.log('PASS Account editor uploads, keyboard and pointer crop, locked effects, profile photo and banner sync')
  assert.deepEqual(data.settings,chosen)
  const nativeFile=(device,file)=>fs.readFileSync(path.join(root,device,'Dekoy',file),'utf8')
  assert.match(nativeFile('b','video.ini'),/HDR=3/)
  assert.match(nativeFile('b','subtitles.ini'),/AutoSync=2/)
  assert.match(nativeFile('b','subtitles.ini'),/Font=2/)
  assert(!JSON.parse(nativeFile('b','subtitle-providers.json')).includes('animetosho'))
  await b.click('#db-settings');await tab(b,7)
  assert.equal(await b.inputValue('#idtop'),'Trending')
  await tab(b,1);assert(await b.isChecked('#idhdr'))
  await tab(b,2);assert.equal(await b.inputValue('#idfont'),'Georgia');assert(!await b.isChecked('#idsync'))
  // A settings-only edit must schedule its own upload with no Sync now click.
  await tab(b,8);await b.check('#idsound')
  await b.keyboard.press('Escape')
  await signed(b)
  chosen.sound=true
  assert.deepEqual(row.data.settings,chosen)
  // Device B edits while A stays signed in. Reconnection should pull without another login.
  await b.evaluate(()=>persist('dekoy:profile',{...LibraryTransfer.snapshot().profile,name:'From B',goal:11}))
  await b.waitForFunction(()=>ProfileMirror.status.state==='pending')
  await b.click('#db-settings');await tab(b,10);await button(b,'Sync now');await signed(b)
  await b.keyboard.press('Escape')
  assert.equal(row.data.profile.name,'From B')
  await Promise.all([a.waitForEvent('load'),a.evaluate(()=>window.dispatchEvent(new Event('online')))])
  await a.waitForFunction(()=>typeof ProfileMirror!=='undefined'&&ProfileMirror.status.state==='synced'&&LibraryTransfer.snapshot().profile?.goal===11)
  assert(samePictures(await a.evaluate(()=>LibraryTransfer.snapshot().profile)))
  assert.equal(await a.evaluate(()=>LibraryTransfer.snapshot().progress[0].episodes[892].position),83.125)
  assert.deepEqual(await a.evaluate(()=>LibraryTransfer.snapshot().settings),chosen)
  assert.equal(await a.evaluate(()=>ProfileCache.store.getItem('dekoy:seen-alerts')),'["local-only"]')
  assert(!JSON.stringify(row).includes('local-only'))
  await a.click('#db-settings');await tab(a,7)
  assert.equal(await a.inputValue('#idtop'),'Trending')
  await a.keyboard.press('Escape')
  await close('b');clock+=3700000;await serve('b')
  await b.reload();await signed(b);assert(refresh>0)
  assert(samePictures(await b.evaluate(()=>LibraryTransfer.snapshot().profile)))
  assert.deepEqual(await b.evaluate(()=>LibraryTransfer.snapshot().settings),chosen)
  const dir=path.join(root,'b','Dekoy','Sessions')
  assert(!fs.readFileSync(path.join(dir,fs.readdirSync(dir)[0])).includes('test-refresh'))
  await b.click('#db-settings');await b.click('.studio-side [data-page="10"]')
  assert.equal(await b.locator('#settings-account .profile-cover b').textContent(),'From B')
  await b.click('#settings-account .edit-identity')
  await button(b,'Adjust banner')
  await b.locator('.db-crop canvas').waitFor()
  await b.locator('.db-crop input').press('PageUp')
  await button(b,'Apply crop')
  assert.equal(await b.inputValue('.db-position input'),'100')
  await b.locator('.db-save button').first().click()
  assert(samePictures(await b.evaluate(()=>LibraryTransfer.snapshot().profile)))
  await button(b,'Sign out')
  await b.waitForFunction(()=>typeof ProfileMirror!=='undefined'&&ProfileMirror.status.state==='guest')
  assert.equal(await b.evaluate(()=>LibraryTransfer.snapshot().list.length),0)
  assert.match(nativeFile('b','video.ini'),/HDR=0/)
  assert.match(nativeFile('b','subtitles.ini'),/AutoSync=0/)
  assert(JSON.parse(nativeFile('b','subtitle-providers.json')).includes('animetosho'))
  assert.equal(fs.readdirSync(dir).length,0);assert.equal(signedOut,1)
  await a.click('#db-settings');await a.click('.studio-side [data-page="10"]');await button(a,'Sign out')
  await a.waitForFunction(()=>typeof ProfileMirror!=='undefined'&&ProfileMirror.status.state==='guest')
  assert.equal(await a.evaluate(()=>LibraryTransfer.snapshot().profile.name),'GuestOnly')
  assert.deepEqual(errors,[])
  console.log('PASS simulated Auth signup, confirmation, login, settings-only autosync, native controls, provider flags and two-way replication on reconnect, Windows DPAPI restart and refresh, sign-out and guest isolation')
 }finally{
  await browser.close()
  for(const id of servers.keys())await close(id)
  fs.rmSync(root,{recursive:true,force:true,maxRetries:3})
 }
})()
