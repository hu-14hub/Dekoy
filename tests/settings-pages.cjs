const test=require('node:test')
const assert=require('node:assert/strict')
const {once}=require('node:events')
const fs=require('node:fs/promises')
const path=require('node:path')
const {chromium}=require('playwright-core')

test('Settings dependencies, previews and visibility across pages',async t=>{
 const root=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'dekoy-pages-'))
 process.env.LOCALAPPDATA=root
 process.argv.push('--desktop')
 const server=require('../serve.cjs').createDekoyServer()
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 let browser
 t.after(async()=>{
  await browser?.close()
  server.closeAllConnections()
  await new Promise(done=>server.close(done))
  await fs.rm(root,{recursive:true,force:true,maxRetries:3})
 })
 browser=await chromium.launch({channel:'msedge'})
 const p=await browser.newPage({viewport:{width:1580,height:1000},reducedMotion:'reduce'})
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 p.setDefaultTimeout(6000)
 const base='http://127.0.0.1:'+server.address().port,origin='http://127.0.0.1:4180'
 await p.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url())
  if(u.origin!==origin)return route.abort()
  const response=await route.fetch({url:base+u.pathname+u.search,headers:{...req.headers(),origin:base,host:new URL(base).host}})
  return route.fulfill({response})
 })
 const tab=i=>p.click('.studio-side [data-page="'+i+'"]')
 async function open(){
  await p.click('#db-settings')
  await p.waitForSelector('#idstart')
  await p.evaluate(()=>Preferences.ready())
 }
 async function close(){
  await p.evaluate(()=>Preferences.ready())
  await p.keyboard.press('Escape')
  await p.waitForSelector('.studio',{state:'detached'})
 }
 await p.goto(origin+'/index.html#my-list')
 await open()
 const search=q=>p.fill('#find input',q)
 for(const key of ['F11','F5','Backspace','Space','K','L','H','C','D']){
  await search(key.toLowerCase())
  assert((await p.locator('#rows .row').first().locator('kbd').textContent()).split(' / ').includes(key),key)
 }
 await search('')
 await p.uncheck('#idhero')
 await p.uncheck('#idscores')
 await p.uncheck('#idprogress')
 await p.check('#idhide')
 await tab(0)
 await p.uncheck('#idauto')
 await tab(2)
 for(const lang of await p.evaluate(()=>SettingsSchema.allowed.sub)){
  await p.selectOption('#idsub',lang)
  if(lang==='Off'){assert.equal(await p.locator('.caption').count(),0);continue}
  const lines=[]
  for(let i=0;i<4;i++){
   lines.push(await p.locator('.caption').textContent())
   await p.click('#change')
  }
  assert.equal(new Set(lines).size,4,lang)
  assert(lines.every(x=>x&& !x.includes('undefined')))
  if(lang==='Japanese')assert.match(lines[0],/この空/)
  if(lang==='Spanish')assert.match(lines[0],/Volveremos/)
 }
 await p.selectOption('#idsub','Off')
 for(const [q,id] of [['countdown','count'],['rotate','rotate'],['remind me','when'],['font','font'],['AutoSync','sync']]){
  await search(q)
  assert(await p.isDisabled('#id'+id),q)
 }
 await search('Playback')
 await p.check('#idauto')
 assert(await p.isEnabled('#idcount'))
 await tab(3)
 await p.selectOption('#idtitle','Original')
 await close()
 await p.evaluate(()=>{
  catalog[5].title={native:'日本語',romaji:'Romaji'}
  for(const i of [1,5]){catalog[i].score=80;save(i)}
  const numbers=Array.from({length:28},(_,i)=>i+1)
  WatchHistory.save({i:5,aniId:154587,episode:28,numbers,index:27},100,100)
  WatchHistory.save({i:1,aniId:113415,episode:1,numbers:[1,2],index:0},50,100)
  Anime.details=async i=>({item:{...catalog[i],recommendations:[1,2,3]}})
 })
 await open()
 await close()
 assert.equal(await p.evaluate(()=>catalog[5].name),'日本語')
 await open()
 await tab(3)
 await p.selectOption('#idtitle','English')
 await close()
 assert.equal(await p.evaluate(()=>catalog[5].name),'Romaji')
 assert(await p.isVisible('.card[data-id="5"]'))
 assert(!await p.isVisible('.card[data-id="5"] .card-score'))
 for(const visible of [false,true]){
  if(visible){
   await open()
   await p.check('#idscores')
   await p.check('#idprogress')
   await close()
  }
  await p.evaluate(()=>details(5))
  await p.waitForSelector('.episode')
  const rating=p.locator('.episode-rating').first()
  assert.equal(await rating.count(),1)
  assert.equal(await rating.isVisible(),visible)
  await p.click('#tab-similar')
  const score=p.locator('[data-distance="0"] .similar-meta b')
  assert.equal(await score.count(),1)
  assert.equal(await score.isVisible(),visible)
  await p.keyboard.press('Escape')
  await p.waitForSelector('.episode',{state:'detached'})
  await p.evaluate(()=>go(5))
  await p.waitForSelector('#dashboard')
  assert.equal(await p.locator('.db-feature progress').first().isVisible(),visible)
  assert.equal(await p.locator('.db-progress progress').first().isVisible(),visible)
  await p.evaluate(()=>go(3))
  await p.waitForSelector('.card[data-id="5"]')
 }
 assert.deepEqual(await p.evaluate(()=>{
  const entries=Object.fromEntries(Array.from({length:28},(_,i)=>[i+1,{done:true}]))
  const check=()=>WatchHistory.completion(5,{episodes:entries}).complete
  const all=check()
  delete entries[7]
  entries[29]={done:true}
  return [all,check()]
 }),[true,false])
 assert.deepEqual(errors,[])
})
