const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url')

;(async()=>{
 const browser=await chromium.launch({channel:'msedge'})
 try{
  const page=await browser.newPage({viewport:{width:1920,height:1080}})
  await page.route(/^https?:/,route=>route.abort())
  await page.goto(pathToFileURL(process.cwd()+'/index.html').href+'#my-list')
  const open=(id,episodes)=>page.evaluate(async({id,episodes})=>{
   const i=registerAnime({id,type:'ANIME',format:'TV',title:{english:'Series'},episodes})
   await openEpisodePage(i,false)
  },{id,episodes})
  await open(20,220)
  const cards=page.locator('#episode-options .episode')
  const label=n=>cards.nth(n-1).locator('.episode-kind')
  assert.equal(await label(25).count(),0)
  for(const [n,name,color] of [[26,'Filler','rgb(255, 218, 51)'],[52,'Mixed','rgb(73, 174, 255)']]){
   assert.equal(await label(n).textContent(),name)
   assert.equal(await label(n).evaluate(el=>getComputedStyle(el,'::before').backgroundColor),color)
   assert.match(await cards.nth(n-1).ariaSnapshot(),new RegExp(name))
  }
  await cards.nth(25).press('ArrowRight')
  assert.equal(await cards.nth(26).getAttribute('aria-pressed'),'true')
  for(const width of [1920,390]){
   await page.setViewportSize({width,height:900})
   assert.ok(await label(26).evaluate(el=>{
    const rect=el.getBoundingClientRect(),card=el.closest('.episode').getBoundingClientRect()
    return rect.width>0&&rect.right<=card.right&&rect.bottom<=card.bottom&&rect.left>card.left+card.width/2
   }))
  }
  await open(20626,102)
  assert.equal(await label(19).count(),0)
  assert.equal(await label(29).textContent(),'Filler')
  await open(11757,25)
  assert.equal(await page.locator('.episode-kind').count(),0)
  await page.evaluate(()=>openEpisodePage(0,true))
  assert.equal(await label(4).textContent(),'Filler')
  assert.equal(await label(3).count(),0)
  console.log('Episode labels, colors, navigation, responsive layout and numbering passed')
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1})
