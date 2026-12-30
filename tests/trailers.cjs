// Live smoke test. Run node serve.cjs before starting.
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:'msedge'})
 try{
  const page=await browser.newPage({reducedMotion:'reduce'})
  const errors=[]
  page.on('request',r=>{
   if(/(^|\.)crunchyroll\.com$/i.test(new URL(r.url()).hostname))errors.push(r.url())
  })
  page.on('pageerror',e=>errors.push(e))
  page.setDefaultTimeout(15000)
  await page.goto('http://127.0.0.1:4178/',{waitUntil:'domcontentloaded'})
  await page.evaluate(()=>details(MediaModel.key(154587)))
  await page.waitForSelector('.trailer-action')
  assert.equal(await page.locator('iframe').count(),0)
  assert.equal(await page.getAttribute('dialog a.provider-action','href'),'https://anilist.co/anime/154587')
  assert.equal(await page.locator('dialog a[href*="crunchyroll.com"]').count(),0)
  await page.click('.trailer-action')
  const player=page.frameLocator('.trailer-stage iframe')
  await player.locator('video').evaluate(video=>video.currentTime>0||new Promise((resolve,reject)=>{
   video.addEventListener('playing',()=>resolve(true),{once:true})
   setTimeout(()=>reject(new Error('No playback')),12000)
  }))
  console.log('Frieren trailer playing')
  await page.click('.trailer-bar button')
  assert.equal(await page.locator('iframe').count(),0)
  assert.ok(await page.locator('.trailer-action:focus').count())
  for(const width of [320,390,768,800,1280]){
   await page.setViewportSize({width,height:800})
   assert.ok(await page.locator('.preview-controls').evaluate(el=>[...el.querySelectorAll('button,a')].filter(b=>b.offsetWidth).every(b=>{
    const r=b.getBoundingClientRect()
    return r.left>=0&&r.right<=innerWidth&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
   })), 'Button layout at '+width)
  }
  await page.click('.trailer-action')
  await page.keyboard.press('Escape')
  await page.waitForSelector('.trailer-action')
  await page.click('.title-preview .ts-button')
  await page.waitForSelector('.episode-list li')
  await page.keyboard.press('Escape')
  await page.evaluate(()=>details(0))
  await page.click('#tab-about')
  await page.waitForSelector('#about .full-story')
  assert.equal(await page.locator('#about>img').count(),0)
  assert.equal(await page.isVisible('.trailer-action'),false)
  assert.deepEqual(errors,[])
  console.log('Back, Escape, responsive controls, Watch Now and absent trailer passed')
 }finally{await browser.close()}
})()
