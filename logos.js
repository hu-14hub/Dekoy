// Local transparent title treatments, keyed by the same anime ID as the banners.
const logos={
 191656:'student-council.svg',
 199:'spirited-away.png',
 16498:'attack-on-titan.png',
 19603:'unlimited-blade-works.png',
 20954:'a-silent-voice.png',
 113415:'jujutsu-kaisen.png',
 205909:'firefly-wedding.svg',
 1535:'death-note.png',
 21:'one-piece.png',
 154587:'frieren.png',
 21519:'your-name.png',
 101922:'demon-slayer.png',
 151807:'solo-leveling.png'
}

// Share decoded resources, never a mounted DOM node, across title views.
const logoCache=new Map()
function decodeLogo(src){
 if(!logoCache.has(src)){
  const image=new Image()
  image.referrerPolicy='no-referrer'
  image.src=src
  const task=image.decode().then(()=>{
   if(!image.naturalWidth||!image.naturalHeight)throw Error('Empty logo')
   return image
  }).catch(error=>{
   logoCache.delete(src)
   throw error
  })
  logoCache.set(src,task)
  if(logoCache.size>32)logoCache.delete(logoCache.keys().next().value)
 }
 return logoCache.get(src)
}

async function applyLogo(i,heading){
 const {aniId,logo}=catalog[i]
 if(!heading.hasAttribute('aria-label'))heading.setAttribute('aria-label',heading.textContent.trim())
 const arc=i===0?heading.querySelector('span'):null
 async function display(src){
  try{
   const decoded=await decodeLogo(src)
   if(!heading.isConnected)return true
   // MetaHub can return a square show icon instead of a title treatment.
   if(src.startsWith('https://images.metahub.space/')&&decoded.naturalWidth===decoded.naturalHeight)return false
   const img=decoded.cloneNode()
   img.alt=''
   img.className='title-logo'
   heading.replaceChildren(img)
   if(arc)heading.append(arc)
   heading.classList.add('with-logo')
   return true
  }catch{return false}
 }
 if(logo&&await display('logos/'+logo))return
 if(!heading.isConnected)return
 const candidates=await EpisodeSource.logos(aniId).catch(()=>[])
 for(const src of candidates){
  if(!heading.isConnected||await display(src))return
 }
}
