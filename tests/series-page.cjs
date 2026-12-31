const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const path=require('node:path')

// Serve only the local UI and intercept playback before it can reach a real player.
;(async()=>{
 const browser=await chromium.launch({channel:'msedge'})
 try{
  const page=await browser.newPage({viewport:{width:1738,height:1307},reducedMotion:'reduce'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e))
  page.setDefaultTimeout(5000)
  let startup=null
  await page.route('**/*',route=>{
   const req=route.request(),url=new URL(req.url())
   if(req.resourceType()==='image')return route.fulfill({path:path.join(__dirname,'..','art','poster-154587.jpg')})
   if(url.origin!=='http://127.0.0.1:4178')return route.abort()
   if(url.pathname==='/player'){
    const {action}=req.postDataJSON()
    if(action==='stop')startup=null
    if(startup&&action!=='sources')return route.fulfill({json:startup})
    return route.fulfill({json:{sources:[],state:'idle'}})
   }
   if(!/^\/(?:anilist\/)?[\w.-]+\.(?:js|html|css|ttf)$/.test(url.pathname))return route.abort()
   return route.fulfill({path:path.join(__dirname,'..',url.pathname)})
  })
  await page.goto('http://127.0.0.1:4178/index.html#my-list')
  await page.evaluate(async()=>{
   localStorage.setItem('dekoy:progress:154587',JSON.stringify({
    latest:23,episodes:{23:{position:153,duration:1440},1:{position:1440,duration:1440,done:true}}
   }))
   Anime.details=async i=>({item:{...catalog[i],description:'Story.\n\n(Source: Crunchyroll)',title:{english:catalog[i].name},
    directors:['Test director'],studios:['Test studio'],tags:['Adventure'],recommendations:[1,2,3,4,6,7,8,9],
    characters:mapCharacters({edges:[
     {node:{name:{full:'First'},image:{large:'https://example.invalid/first.jpg'}}},
     {node:{name:{full:'Second',native:'二'}},voiceActors:[{name:{full:'Test actor'}}]},
     {node:{name:{full:'Third'}}}
    ]})}})
   await details(5)
  })
  assert.equal(await page.locator('.episode').count(),28)
  assert.equal(await page.locator('.episode.done').count(),1)
  assert.equal(await page.locator('.episode[aria-pressed=true]').getAttribute('data-watch'),'5-23')
  const resume=page.locator('[data-play]:enabled')
  await resume.waitFor()
  assert.equal(await resume.innerText(),'Resume')
  assert.equal(await resume.getAttribute('aria-label'),'Resume S1 E23 · 2:33')
  assert.equal(await resume.locator('svg:visible').count(),0)
  assert.equal((await resume.boundingBox()).width,120)
  const extras=page.locator('.episode-playback select,.provider-toggle,.restart')
  assert.equal(await extras.count(),3)
  for(const control of await extras.all())assert(!await control.isVisible())
  await resume.click({button:'right'})
  assert(!await page.locator('.playback-options').isVisible())
  await resume.press('Shift+F10')
  for(const control of await extras.all())assert(await control.isVisible())
  await page.keyboard.press('Escape')
  assert(!await page.locator('.playback-options').isVisible())
  const card=page.locator('.episode').nth(3)
  await page.emulateMedia({reducedMotion:'no-preference'})
  await card.hover()
  await card.evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished)))
  assert.equal(await card.evaluate(el=>new DOMMatrix(getComputedStyle(el).transform).m42),-2)
  assert.match(await card.locator('img').evaluate(el=>getComputedStyle(el).filter),/brightness\(1\.22\)/)
  await page.emulateMedia({reducedMotion:'reduce'})
  assert.equal(await card.evaluate(el=>getComputedStyle(el).transform),'none')
  assert.equal(await card.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(32, 32, 39)')
  await card.press('Home')
  await page.keyboard.press('ArrowRight')
  await page.waitForSelector('[data-play]:enabled')
  assert.equal(await resume.innerText(),'Play')
  assert.equal(await resume.getAttribute('aria-label'),'Play S1 E2')
  assert.equal(await resume.locator('svg:visible').count(),0)
  await page.click('.ep-copy .save5')
  assert.equal(await page.getAttribute('.ep-copy .save5','aria-label'),'Remove from My List')
  for(const id of ['cast','about','similar','episodes']){
   const tab=page.locator('#tab-'+id)
   await tab.click()
   if(id==='similar'){
    assert.equal(await page.locator('.similar-sort').count(),0)
    const active=page.locator('#similar .card[data-distance="0"]')
    const dots=page.locator('.similar-controls>div button')
    assert.equal(await dots.count(),8)
    assert.equal(await active.getAttribute('data-id'),'1')
    for(const width of [2560,1280,800,390,1738]){
     await page.setViewportSize({width,height:1307})
     assert(await page.locator('#similar').evaluate(el=>el.scrollWidth<=el.clientWidth))
    }
    const bookmark=active.locator('.card-save')
    await active.hover()
    await bookmark.click()
    assert.equal(await bookmark.getAttribute('aria-pressed'),'true')
    await page.keyboard.press('ArrowLeft')
    assert.equal(await active.getAttribute('data-id'),'9')
    assert.equal(await dots.last().getAttribute('aria-current'),'true')
    await page.getByRole('button',{name:'Next recommendation'}).click()
    assert.equal(await active.getAttribute('data-id'),'1')
    assert.equal(await bookmark.getAttribute('aria-pressed'),'true')
    await active.hover()
    await bookmark.click()
    await dots.nth(2).click()
    assert.equal(await active.getAttribute('data-id'),'3')
    await page.locator('#similar .card[data-id="4"] .card-open').click()
    assert.equal(await active.getAttribute('data-id'),'4')
   }
   if(id==='cast'){
    const selected=page.locator('.portrait[aria-pressed=true]')
    assert.equal(await selected.locator('small').innerText(),'二')
    assert.match(await selected.innerText(),/Test actor/)
    assert(await selected.locator('.cast-initial').isVisible())
    await page.locator('.portrait').first().click()
    assert.equal(await selected.locator('strong').innerText(),'First')
    assert.equal(await selected.locator('.cast-voice').count(),0)
    await page.keyboard.press('ArrowLeft')
    assert.equal(await selected.locator('strong').innerText(),'Third')
    await page.keyboard.press('ArrowRight')
    assert.equal(await selected.locator('strong').innerText(),'First')
    for(const width of [1280,390,1738]){
     await page.setViewportSize({width,height:1307})
     assert(await page.locator('#characters').evaluate(el=>el.scrollWidth<=el.clientWidth))
    }
   }
   if(id==='about'){
    assert.equal(await page.locator('#about .full-story').innerText(),'Story.')
    assert.equal(await page.locator('#about .provider-action').count(),0)
    assert(await page.locator('#facts dl').isVisible())
    assert.deepEqual(await page.locator('#about h3').allTextContents(),['Synopsis','Production','Titles','Series details'])
    assert.equal(await page.locator('#about>img').count(),0)
    await page.click('#facts summary')
    assert.match(await page.locator('#facts details[open]').innerText(),/Adventure/)
    for(const width of [2560,1280,390,1738]){
     await page.setViewportSize({width,height:1307})
     assert(await page.locator('#about').evaluate(el=>el.scrollWidth<=el.clientWidth))
    }
   }
   assert(await page.locator('#'+await tab.getAttribute('aria-controls')).isVisible())
  }
  for(const width of [1280,600,390]){
   await page.setViewportSize({width,height:800})
   assert(await page.locator('.episode-list').evaluate(el=>el.scrollWidth===el.clientWidth))
  }
  startup={state:'loading',phase:'Finding best release'}
  const sent=page.waitForRequest(req=>req.url().endsWith('/player')&&req.postDataJSON().action==='torrent')
  await card.click()
  const request=await sent
  assert.deepEqual(request.postDataJSON().value,{aniId:154587,episode:4,stream:{
   audio:'',height:1080,cap:0,buffer:0,resumeFraction:0,movie:false,minutes:0
  }})
  const ring=page.getByRole('progressbar',{name:'Startup buffer'})
  const icons=page.locator('.detail-icons')
  await ring.waitFor()
  assert(!await icons.isVisible())
  assert.equal(await ring.getAttribute('aria-valuenow'),null)
  assert.match(await page.innerText('.stream-meter'),/S1 E4.*Smart Stream/)
  startup={state:'loading',phase:'Buffering',transfer:{buffered:660,target:1000,peers:2,bytesPerSecond:1024}}
  await page.waitForSelector('.stream-track[aria-valuenow="66"]')
  assert.match(await page.innerText('.stream-meter'),/66% buffered/)
  for(const width of [1920,390,320]){
   await page.setViewportSize({width,height:850})
   assert(await page.locator('.episode-playback').evaluate(row=>row.scrollWidth<=row.clientWidth))
   assert(await page.locator('.source-stop').isVisible())
  }
  await page.getByRole('button',{name:'Cancel',exact:true}).click()
  await icons.waitFor()
  assert(!await ring.isVisible())
  await page.waitForSelector('[data-play]:enabled')
  await page.evaluate(()=>details(7))
  assert.equal(await page.locator('.episode').count(),1)
  assert.equal(await page.locator('.episode-nav').count(),0)
  await page.evaluate(async()=>{
   localStorage.setItem('dekoy:progress:21',JSON.stringify({latest:917,arc:true,episodes:{917:{position:90,duration:1400}}}))
   await showEpisodes(0,true)
  })
  const nav=page.locator('.episode-nav'),field=nav.locator('input')
  const actions=[]
  page.on('request',req=>{if(req.url().endsWith('/player'))actions.push(req.postDataJSON().action)})
  assert.equal(await nav.locator('option').first().innerText(),'892 – 941')
  assert.equal(await nav.locator('option').last().innerText(),'1042 – 1088')
  for(const width of [1480,820,390,320]){
   await page.setViewportSize({width,height:740})
   await page.mouse.move(0,0)
   await page.keyboard.press('/')
   await field.fill('1000')
   await field.press('Enter')
   assert.equal(await page.locator(':focus').getAttribute('data-watch'),'0-1000')
   assert.equal(await nav.locator('select').inputValue(),'100')
   const box=await nav.boundingBox()
   assert(Math.abs(box.y)<1)
   assert((await page.locator(':focus').boundingBox()).y>=box.height)
   assert(await nav.evaluate(el=>el.scrollWidth<=el.clientWidth),'navigator overflow at '+width)
   if(process.env.NAV_SCREEN)await page.screenshot({path:process.env.NAV_SCREEN+'/'+width+'-nav.png'})
   await nav.locator('select').selectOption('50')
   assert.equal(await page.locator(':focus').getAttribute('data-watch'),'0-942')
   await nav.getByText('Current · Ep 917').click()
   assert.equal(await page.locator(':focus').getAttribute('data-watch'),'0-917')
  }
  await field.fill('1088')
  await nav.getByText('Go',{exact:true}).click()
  assert.equal(await page.locator(':focus').getAttribute('data-watch'),'0-1088')
  assert.equal(await nav.locator('select').inputValue(),'150')
  await field.fill('9999')
  await nav.getByText('Go',{exact:true}).click()
  assert(await field.evaluate(el=>!el.validity.valid))
  await page.click('#tab-about')
  assert(!await nav.isVisible())
  assert(actions.every(a=>a==='sources'||a==='state'))
  assert.deepEqual(errors,[])
  console.log('Combined details and episodes passed')
 }finally{await browser.close()}
})()
