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
   Anime.details=async i=>({item:{...catalog[i],title:{},studios:[],tags:[],characters:[],recommendations:[1,2]}})
   await details(5)
  })
  assert.equal(await page.locator('.episode').count(),28)
  assert.equal(await page.locator('.episode.done').count(),1)
  assert.equal(await page.locator('.episode[aria-pressed=true]').getAttribute('data-watch'),'5-23')
  const resume=page.locator('[data-play]:enabled')
  await resume.waitFor()
  assert.match(await resume.innerText(),/Resume.*2:33/)
  const extras=page.locator('.episode-playback select,.provider-toggle,.restart')
  assert.equal(await extras.count(),3)
  for(const control of await extras.all())assert(!await control.isVisible())
  await resume.click({button:'right'})
  for(const control of await extras.all())assert(await control.isVisible())
  await page.keyboard.press('Escape')
  assert(!await page.locator('.playback-options').isVisible())
  await page.locator('.episode').nth(3).click()
  await page.waitForSelector('[data-play]:enabled')
  assert.equal(await page.innerText('[data-play]'),'Play S1 E4')
  await page.click('.ep-copy .save5')
  assert.equal(await page.getAttribute('.ep-copy .save5','aria-label'),'Remove from My List')
  for(const id of ['cast','about','similar','episodes']){
   const tab=page.locator('#tab-'+id)
   await tab.click()
   assert(await page.locator('#'+await tab.getAttribute('aria-controls')).isVisible())
  }
  for(const width of [1280,600,390]){
   await page.setViewportSize({width,height:800})
   assert(await page.locator('.episode-list').evaluate(el=>el.scrollWidth===el.clientWidth))
  }
  startup={state:'loading',phase:'Finding best release'}
  const sent=page.waitForRequest(req=>req.url().endsWith('/player')&&req.postDataJSON().action==='torrent')
  await page.click('[data-play]')
  const request=await sent
  assert.deepEqual(request.postDataJSON().value,{aniId:154587,episode:4})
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
  assert.deepEqual(errors,[])
  console.log('Combined details and episodes passed')
 }finally{await browser.close()}
})()
