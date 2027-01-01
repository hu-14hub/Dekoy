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
 await p.goto(origin+'/index.html#profile')
 await open()
 await tab(3)
 const accents={'White':'255, 255, 255','Jade Tide':'86, 239, 191','Sakura Noir':'255, 137, 183','Blue Hour':'88, 191, 255',Ember:'255, 121, 86','Iris Moon':'187, 152, 255'}
 const background=selector=>p.locator(selector).evaluate(el=>getComputedStyle(el).backgroundColor)
 assert.equal(await p.inputValue('#idaccent'),'White')
 for(const [name,rgb] of [...Object.entries(accents),['White',accents.White]]){
  await p.selectOption('#idaccent',name)
  assert.equal(await background('#db-settings'),'rgb('+rgb+')')
  const profile=name==='White'?'rgb(255, 206, 119)':'rgb('+rgb+')'
  assert.equal(await background('#db-calendar [aria-pressed=true]'),profile)
  assert.equal(await background('.db-scale i:last-of-type'),name==='White'?'rgb(255, 207, 121)':profile)
  for(const selector of ['.db-tabs [aria-pressed=true]','#weekly-goal','#db-goal-status b']){
   assert.equal(await p.locator(selector).evaluate(el=>getComputedStyle(el).color),profile)
  }
  if(name!=='White')assert.equal(await p.locator('#db-edit').evaluate(el=>getComputedStyle(el).color),profile)
 }
 await p.selectOption('#idaccent','Iris Moon')
 await close()
 await p.click('nav [data-route="my-list"]')
 await p.waitForSelector('.saved-page')
 await p.reload()
 const iris='rgb('+accents['Iris Moon']+')'
 for(const route of ['my-list','browse','profile','home']){
  const link='nav [data-route="'+route+'"]'
  await p.click(link)
  await p.waitForSelector(link+'[aria-current=page]')
  assert.equal(await background(link),iris)
  if(route==='profile'){
   await p.click('#db-edit')
   assert.equal(await background('.db-save .ts-button'),iris)
   await p.keyboard.press('Escape')
  }
 }
 await p.waitForSelector('#hero .ts-button')
 assert.equal(await background('#hero .ts-button'),iris)
 await p.click('nav [data-route="my-list"]')
 await open()
 await p.fill('#find input','Iris Moon')
 assert.equal(await p.inputValue('#idaccent'),'Iris Moon')
 await tab(3)
 await p.click('#reset')
 assert.equal(await p.inputValue('#idaccent'),'White')
 assert.equal(await background('#db-settings'),'rgb(255, 255, 255)')
 await tab(1)
 assert.deepEqual(await p.locator('#idquality option').evaluateAll(options=>options.map(o=>o.value)),['1080p','Automatic','720p','480p'])
 await p.selectOption('#idquality','480p')
 const slider=p.locator('.picture input[type=range]')
 const box=await slider.boundingBox()
 await p.mouse.move(box.x+box.width*.53,box.y+box.height/2)
 await p.mouse.down()
 await p.mouse.move(box.x+box.width*.8,box.y+box.height/2,{steps:6})
 await p.mouse.up()
 assert(Math.abs(Number(await slider.inputValue())-80)<=1)
 await slider.fill('36')
 await slider.press('ArrowRight')
 assert.equal(await slider.inputValue(),'37')
 await p.click('#full-picture')
 assert(await slider.isHidden())
 await p.click('#compare')
 const renders=new Set()
 for(const id of [21519,20954,199,154587]){
  for(const preset of ['Off','Performance','Balanced','Quality','Ultra','Automatic']){
   await p.selectOption('#idanime',preset)
   for(const hdr of [false,true]){
    await p.locator('#idhdr').setChecked(hdr)
    const images=await p.locator('.picture img').evaluateAll(images=>Promise.all(images.map(async img=>{
     await img.decode()
     return [img.getAttribute('src'),img.naturalWidth,img.naturalHeight]
    })))
    const selected='art/preview-'+id+'-'+(preset==='Automatic'?'Balanced':preset)+'-'+Number(hdr)+'.webp'
    assert.deepEqual(images,[[selected,1280,720],['art/preview-'+id+'-Off-0.webp',1280,720]])
    renders.add(selected)
   }
  }
  assert.match(await p.innerText('.picture-tip'),/Automatic previews Balanced/)
  await p.click('#change')
 }
 assert.equal(renders.size,40)
 assert.equal(await slider.inputValue(),'37')
 await close()
 await p.reload()
 await open()
 await tab(1)
 assert(await p.isChecked('#idhdr'))
 assert.equal(await p.inputValue('#idquality'),'480p')
 assert.equal(await p.inputValue('#idanime'),'Automatic')
 await p.click('#reset')
 assert.equal(await p.inputValue('#idquality'),'1080p')
 assert.match(await p.innerText('.picture-tip'),/Both effects are off/)
 await tab(7)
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
  assert.equal(await p.locator('#db-watching .watch-line').first().isVisible(),visible)
  await p.click('#db-statistics')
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
