// Explicit, local transfer between the browser and the isolated WebView2 profile.
// Only list IDs, display metadata, progress and the autoplay flag are portable.
const LibraryTransfer=(()=>{
 const positive=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647
 function snapshot(){
  const progress=[],cards=[]
  for(const key of Object.keys(localStorage)){
   if(/^dekoy:progress:\d+$/.test(key))
    progress.push({id:Number(key.split(':')[2]),...JSON.parse(localStorage.getItem(key))})
  }
  for(const i of new Set([...saved,...recent])){
   const c=catalog[i]
   if(!ids.includes(i))cards.push({id:c.aniId,name:c.name,format:c.format,genres:c.genres,banner:c.banner,cover:c.cover})
  }
  return {version:1,list:saved.map(i=>catalog[i].aniId),recent:recent.map(i=>catalog[i].aniId),
   autoplay:localStorage.getItem('dekoy:autoplay')!=='false',cards,progress}
 }
 function download(){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify(snapshot())],{type:'application/json'}))
  a.download='Dekoy-library.json'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
 }
 function merge(data){
  if(data?.version!==1||![data.list,data.recent,data.cards,data.progress].every(Array.isArray))throw Error()
  const writes=new Map(),known=new Set(banners)
  for(const c of data.cards){
   if(!positive(c.id)||typeof c.name!=='string'||!Array.isArray(c.genres))throw Error()
   const art=value=>{
    const url=safeURL(value)
    return url&&new URL(url).hostname==='s4.anilist.co'?url:''
   }
   const key='dekoy:card:'+MediaModel.key(c.id)
   known.add(c.id)
   if(localStorage.getItem(key))continue
   writes.set(key,{type:'ANIME',id:c.id,title:{english:c.name.slice(0,500)},
    format:MediaModel.kinds.includes(c.format)?c.format:'TV',
    genres:c.genres.filter(g=>MediaModel.genres.includes(g)),bannerImage:art(c.banner),coverImage:{large:art(c.cover)}})
  }
  for(const [key,values,old] of [['wanoList',data.list,saved],['wanoRecent',data.recent,recent]]){
   if(values.some(id=>!known.has(id)))throw Error()
   writes.set(key,[...new Set([...old,...values.map(id=>MediaModel.key(id))])])
  }
  for(const record of data.progress){
   if(!positive(record.id)||!record.episodes)throw Error()
   const key='dekoy:progress:'+record.id
   const episodes={}
   for(const [n,item] of Object.entries(record.episodes)){
    if(!/^\d{1,6}$/.test(n)||![item.duration,item.position].every(Number.isFinite)||
       item.position<0||item.position>item.duration)throw Error()
    episodes[n]={duration:item.duration,position:item.position,done:item.done===true}
   }
   const old=JSON.parse(localStorage.getItem(key))
   writes.set(key,{episodes:{...episodes,...old?.episodes},arc:old?old.arc:record.arc===true,
    latest:old?old.latest:positive(record.latest)?record.latest:undefined})
  }
  if(localStorage.getItem('dekoy:autoplay')===null)writes.set('dekoy:autoplay',data.autoplay!==false)
  const backup=new Map()
  try{
   for(const [key,value] of writes){
    backup.set(key,localStorage.getItem(key))
    localStorage.setItem(key,JSON.stringify(value))
   }
  }catch(error){
   for(const [key,value] of [...backup].reverse())
    if(value===null)localStorage.removeItem(key)
    else localStorage.setItem(key,value)
   throw error
  }
 }
 function mount(profile){
  const box=document.createElement('details')
  box.open=true
  box.className='local-player'
  box.innerHTML=`<summary>Transfer library</summary>
   <p>Export your list and watch history, or merge a DEKOY export. Existing progress takes priority. Importing reloads the app.</p>
   <div class="local-row"><button>Export library</button><button>Import library</button></div>
   <input type="file" accept=".json" hidden><div role="status"></div>`
  const [out,load]=box.querySelectorAll('button'),input=box.querySelector('input'),status=box.querySelector('[role=status]')
  out.onclick=()=>{try{download()}catch{status.textContent='Could not export this library.'}}
  load.onclick=()=>{input.value='';input.click()}
  input.onchange=async()=>{
   const file=input.files[0]
   if(!file)return
   try{
    if(file.size>8*1024*1024)throw Error()
    const data=JSON.parse(await file.text())
    if(LocalPlayer.busy()){status.textContent='Stop playback before importing.';return}
    merge(data)
    location.reload()
   }catch{status.textContent='Cannot import this file. Check the DEKOY export and available storage.'}
  }
  profile.append(box)
 }
 return {mount,snapshot,merge}
})()
