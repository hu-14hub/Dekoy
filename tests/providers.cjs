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
   await p.click('dialog .provider-action')
   const href=await p.getAttribute('dialog a.ts-button','href')
   assert(href.startsWith(i===8?'https://www.netflix.com/title/':'https://www.crunchyroll.com/'))
   const popup=context.waitForEvent('page')
   await p.click('dialog a.ts-button')
   const tab=await popup
   await tab.close()
   assert(opened.includes(href))
  }
  await p.click('#brand')
  await p.waitForSelector('#personal .card')
  assert.equal(await p.locator('#personal section:first-child .card').count(),10)
  console.log('Offline catalog and 10 intercepted provider handoffs passed')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
