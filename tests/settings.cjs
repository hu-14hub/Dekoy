const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {chromium}=require('playwright-core')
const {createDekoyServer}=require('../serve.cjs')
const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'dekoy-settings-'))
process.env.LOCALAPPDATA=dir
let streamOptions
const player=require('../player-process.cjs').createPlayer(undefined,undefined,{},async(_,value,signal,options)=>{
 streamOptions=options
 throw Error('Local fixture only')
})
const server=createDekoyServer(player)
server.listen(0,'127.0.0.1',async()=>{
 let b
 try{
 b=await chromium.launch({channel:'msedge'})
 const p=await b.newPage({viewport:{width:1600,height:1050}})
 const errors=[]
 p.on('pageerror',e=>{console.log(e.stack);errors.push(e.message)})
 await p.route('https://**',r=>r.abort())
 p.setDefaultTimeout(4000)
 await p.goto('http://127.0.0.1:'+server.address().port)
 const tab=i=>p.click('.studio-side [data-page="'+i+'"]')
 const snap=async name=>{
  await p.waitForTimeout(420)
  if(process.env.DEKOY_SNAP)await p.screenshot({path:path.join(process.env.DEKOY_SNAP,'app-'+name+'.png')})
 }
 await p.click('#db-settings')
 await p.waitForSelector('#idstart')
 await snap('home')
 assert.equal(await p.locator('.studio-side nav button').count(),12)
 for(const i of [0,1,2,3,8,4,5,9,6,10,11,7]){
  await tab(i)
  if(i===8){
   assert.equal(await p.locator('#rows .row').count(),4)
   assert.doesNotMatch(await p.locator('.settings-host .layout').innerText(),/quiet hours|silence notifications overnight/i)
   await snap('notifications')
  }
  if(i===4||i===2||i===9)await snap(i)
 }
 await p.selectOption('#idtop','Trending')
 await p.click('#idhero')
 await tab(0)
 await p.selectOption('#idskip','30 seconds')
 await p.click('#idauto')
 assert(await p.isDisabled('#idcount'))
 await tab(1)
 await p.click('#idhdr')
 await p.selectOption('#idanime','Balanced')
 await tab(2)
 await p.selectOption('#idfont','Georgia')
 await p.selectOption('#idsub','English')
 await tab(4)
 await p.selectOption('.playback-settings select','torrent')
 await p.selectOption('.playback-settings select','auto')
 await tab(9)
 assert(!await p.isChecked('#idpreload'))
 await p.check('#idpreload')
 // Exercise eviction with synthetic sizes in this temporary browser profile.
 await p.evaluate(async()=>{
  await Artwork.configure(Preferences.values)
  const cache=await caches.open('dekoy-art-v1')
  const policy=await caches.open('dekoy-art-policy-v1')
  const items={}
  for(const name of ['old','new']){
   const url=new URL('/art/'+name+'.jpg',location.origin).href
   await cache.put(url,new Response('fixture'))
   items[url]=1500000000
  }
  await policy.put('/artwork-policy',new Response(JSON.stringify({enabled:true,limit:5e9,items})))
  await Artwork.configure({...Preferences.values,limit:'2 GB'})
  if(await cache.match('/art/old.jpg')||!(await cache.match('/art/new.jpg')))throw Error('Eviction failed')
 })
 await p.click('.preview .act')
 await p.waitForFunction(()=>document.querySelector('.settings-host').shadowRoot.querySelector('.act')?.disabled===false)
 assert.equal(await p.evaluate(async()=>!!await caches.match('/art/new.jpg')),false)
 await p.fill('#find input','Cinematic')
 assert.equal(await p.locator('#idhdr').count(),1)
 await p.evaluate(()=>Preferences.ready())
 await p.fill('#find input','')
 await p.keyboard.press('Escape')
 await p.waitForSelector('#hero',{state:'hidden'})
 await p.reload()
 await p.click('#db-settings')
 assert.equal(await p.inputValue('#idtop'),'Trending')
 await tab(9)
 assert(await p.isChecked('#idpreload'))
 await p.click('#reset')
 assert(!await p.isChecked('#idpreload'))
 await tab(0)
 assert.equal(await p.inputValue('#idskip'),'30 seconds')
 await p.click('#reset')
 await p.evaluate(()=>Preferences.ready())
 const settings=await require('../player-preferences.cjs').preferences()
 assert.equal(settings.skip,'10 seconds')
 assert.equal(settings.hdr,true)
 assert.equal(settings.font,'Georgia')
 assert.equal(settings.anime,'Balanced')
 assert.equal(settings.sub,'English')
 await p.keyboard.press('Escape')
 await p.waitForSelector('.studio',{state:'detached'})
 const events=await p.evaluate(async()=>{
  const now=Math.floor(Date.now()/1000)
  saved=[1]
  Anime.calendar=async()=>[{mediaId:catalog[1].aniId,episode:7,airingAt:now+600}]
  Anime.details=async()=>({item:{relations:[{kind:'SEQUEL',id:2}]}})
  catalog[2].status='NOT_YET_RELEASED'
  Object.assign(prefs,{alerts:true,when:'15 min before',season:true})
  await Reminders.refresh()
  await Reminders.refresh()
  return JSON.parse(localStorage.getItem('dekoy:seen-alerts'))
 })
 assert.equal(events.length,2)
 assert(events.some(e=>e.startsWith('season:')))
 assert(await p.evaluate(()=>{
  prefs.watched='80%'
  WatchHistory.save({i:8,aniId:199,episode:1,numbers:[1],index:0},80,100)
  prefs.hide=true
  return WatchHistory.entry(8,1).done&&!Preferences.library([8]).length
 }))
 const send=async stream=>fetch('http://127.0.0.1:'+server.address().port+'/player',{
  method:'POST',headers:{'content-type':'application/json',origin:'http://127.0.0.1:'+server.address().port,'x-dekoy-session':crypto.randomUUID()},
  body:JSON.stringify({v:1,action:'torrent',value:{aniId:21,episode:892,stream}})
 })
 assert.equal((await send({height:720,cap:-1,buffer:20})).status,400)
 assert.equal((await send({height:720,cap:2,buffer:20,audio:'en',minutes:24})).status,200)
 assert.equal(streamOptions.engineOptions.downloadLimit,2000000)
 assert.equal(streamOptions.selectionOptions.preferences.resolution,720)
 assert.equal(streamOptions.durationSeconds,1440)
 const {openStream}=await import('../streaming/stream-server.mjs')
 const session={done:new Promise(()=>{}),prioritize(){},stop(){},stats(){return {buffered:50000000}}}
 const stream=await openStream({session,file:{name:'sample.mp4',length:1440000000}},streamOptions)
 try{assert.equal(stream.initialTarget,20000000)}finally{await stream.close()}
 console.log('Fixture reminders, completion, Smart Stream options and startup buffer passed')
 assert.deepEqual(errors,[])
 console.log('All 12 sections, search, persistence, reset, provider selection, cache clearing and native preferences passed')
 }catch(e){console.error(e);process.exitCode=1}
 finally{await b?.close();server.close();fs.rmSync(dir,{recursive:true,force:true})}
})
