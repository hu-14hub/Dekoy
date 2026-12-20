const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:'msedge'})
 try{
  const context=await browser.newContext({reducedMotion:'reduce'})
  const p=await context.newPage()
  p.setDefaultTimeout(6000)
  const opened=[]
  await context.route(/^https:/,route=>{
   if(route.request().isNavigationRequest())opened.push(route.request().url())
   return route.abort()
  })
  await p.goto(require('url').pathToFileURL(process.cwd()+'/index.html').href+'#search')
  await p.waitForSelector('.results .statusline button')
  for(let i=0;i<10;i++){
   await p.click('.card[data-id="'+i+'"]')
   await p.click('dialog .ts-button')
   await p.waitForSelector('.episode-list li')
   assert.equal(await p.locator('.episode-list li').count(),[197,24,25,13,26,28,12,1,1,1][i])
   await p.keyboard.press('Escape')
   await p.click('.card[data-id="'+i+'"]')
   const id=await p.evaluate(i=>catalog[i].aniId,i)
   if(i===8)await p.click('dialog .provider-action')
   const link=i===8?'dialog a.ts-button':'dialog a.provider-action'
   const href=await p.getAttribute(link,'href')
   assert.equal(href,i===8?'https://www.netflix.com/title/60023642':'https://anilist.co/anime/'+id)
   const popup=context.waitForEvent('page')
   await p.click(link)
   const tab=await popup
   await tab.close()
   assert(opened.includes(href))
   if(i!==8)await p.keyboard.press('Escape')
  }
  await p.click('#brand')
  await p.waitForSelector('#personal .card')
  assert.equal(await p.locator('#personal section:first-child .card').count(),1)
  console.log('Offline catalog, 9 AniList links and Netflix handoff passed')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
