const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {once}=require('node:events')
const {chromium}=require('playwright-core')
;(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dekoy-backup-'))
 process.env.LOCALAPPDATA=root
 process.argv.push('--desktop')
 const server=require('../serve.cjs').createDekoyServer()
 const browser=await chromium.launch({channel:'msedge'})
 server.listen(0,'127.0.0.1');await once(server,'listening')
 const base='http://127.0.0.1:'+server.address().port,origin='http://127.0.0.1:4180'
 const errors=[]
 async function page(){
  const p=await browser.newPage({acceptDownloads:true})
  p.setDefaultTimeout(6000)
  p.on('pageerror',e=>errors.push(e.message))
  await p.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url())
   if(u.origin!==origin)return route.abort()
   const response=await route.fetch({url:base+u.pathname,headers:{...req.headers(),origin:base,host:new URL(base).host}})
   return route.fulfill({response})
  })
  return p
 }
 const wait=p=>p.waitForFunction(()=>localStorage.getItem('dekoy:backup-revision')&&typeof LibraryTransfer!=='undefined')
 try{
  const a=await page()
  await a.addInitScript(()=>{
   if(sessionStorage.seed)return
   sessionStorage.seed='1'
   const mock={'dekoy:settings:v1':{top:'Trending',sound:false,subtitle_wyzie:false,quality:'720p',privateKey:'must-not-travel'},wanoList:[0,8],wanoRecent:[0],'dekoy:profile':{name:'Guest',avatar:21,banner:154587,bannerY:40,goal:6},
    'dekoy:playback-source':{source:'torrent'},'dekoy:smart-providers':['nyaa'],'dekoy:autoplay':false,
    'dekoy:activity':{'2026-1-1':600},'dekoy:progress:21':{episodes:{892:{position:83.125,duration:1440,done:false}},latest:892,arc:true,updated:456,newEpisode:892},
    'dekoy:progress:199':{episodes:{1:{position:0,duration:1200,done:true}},waiting:2,checkAfter:2000000000000,updated:500}}
   for(const [k,v] of Object.entries(mock))localStorage.setItem(k,JSON.stringify(v))
  })
  await a.goto(origin+'#my-list');await wait(a)
  await a.click('#db-settings');await a.click('.studio-side [data-page="11"]')
  assert.equal(await a.locator('#settings-backup .covers>div').count(),2)
  assert.match(await a.locator('#settings-backup').textContent(),/2 saved titles · 1 in progress/)
  const [dl]=await Promise.all([a.waitForEvent('download'),a.getByRole('button',{name:'Export library'}).click()])
  const file=path.join(root,'portable.json')
  await dl.saveAs(file)
  const data=JSON.parse(fs.readFileSync(file))
  assert.deepEqual(data.settings,{top:'Trending',sound:false,subtitle_wyzie:false,quality:'720p'})
  assert(!JSON.stringify(data).includes('must-not-travel'))
  assert.equal(data.version,2);assert.equal(data.progress.find(x=>x.id===21).episodes[892].position,83.125)
  assert.equal(data.progress.find(x=>x.id===199).waiting,2)
  assert.deepEqual(data.list,[21,199]);assert.equal(data.profile.goal,6);assert.equal(data.activity['2026-1-1'],600)
  assert.deepEqual(data.providers,['nyaa']);assert.equal(data.playback.source,'torrent')
  assert(fs.existsSync(path.join(root,'Dekoy','Profiles','library.sqlite')))
  await a.evaluate(()=>{for(const k of Object.keys(localStorage))if(!k.startsWith('dekoy:device-')&&!k.startsWith('dekoy:backup-'))localStorage.removeItem(k)})
  await a.reload()
  await a.waitForFunction(()=>localStorage.getItem('dekoy:profile')&&typeof LibraryTransfer!=='undefined'&&LibraryTransfer.snapshot().list.length===2)
  assert.deepEqual(await a.evaluate(()=>LibraryTransfer.snapshot()),data)
  const b=await page()
  await b.goto(origin+'#my-list');await b.click('#db-settings');await b.click('.studio-side [data-page="11"]')
  assert.deepEqual(await b.evaluate(()=>LibraryTransfer.snapshot().list),[])
  const [picker]=await Promise.all([b.waitForEvent('filechooser'),b.getByRole('button',{name:'Import library'}).click()])
  await picker.setFiles(file)
  await wait(b)
  assert.deepEqual(await b.evaluate(()=>LibraryTransfer.snapshot()),data)
  await a.click('#db-settings');await a.click('.studio-side [data-page="7"]')
  await a.click('.history-clear')
  assert.match(await a.innerText('.history-confirm .scope'),/This device only/)
  await a.keyboard.press('Escape')
  await a.click('.history-clear')
  await a.click('.history-confirm [autofocus]')
  assert.deepEqual(await a.evaluate(()=>LibraryTransfer.snapshot()),data)
  await a.click('.history-clear')
  await a.evaluate(()=>{
   Preferences.values.clean=true
   sessionStorage.setItem('ani:v1:keep','keep')
   window.addEventListener('pagehide',()=>ProfileCache.store.setItem('dekoy:activity','{"2026-1-1":100}'))
  })
  await Promise.all([a.waitForEvent('load'),a.click('.history-confirm .actions button:last-child')])
  await wait(a)
  const cleared={...data,historyGeneration:1,progress:[],recent:[]}
  delete cleared.activity
  assert.deepEqual(await a.evaluate(()=>LibraryTransfer.snapshot()),cleared)
  assert.equal(await a.evaluate(()=>sessionStorage.getItem('ani:v1:keep')),'keep')
  assert.equal(await a.evaluate(()=>WatchHistory.entry(0,892)),null)
  await a.evaluate(()=>{for(const k of Object.keys(localStorage))if(!k.startsWith('dekoy:device-'))localStorage.removeItem(k)})
  await a.reload()
  await a.waitForFunction(()=>typeof ProfileCache!=='undefined'&&ProfileCache.currentGeneration===1)
  await wait(a)
  assert.deepEqual(await a.evaluate(()=>LibraryTransfer.snapshot()),cleared)
  assert.deepEqual(await b.evaluate(()=>LibraryTransfer.snapshot()),data)
  assert.deepEqual(errors,[])
  console.log('PASS desktop migration, Settings export, SQLite restore with retained device binding, isolated import, complete v2 round trip, confirmed guest reset and durable restore')
 }finally{
  await browser.close()
  const stop=once(server,'close');server.close();server.closeAllConnections();await stop
  fs.rmSync(root,{recursive:true,force:true,maxRetries:3})
 }
})()
