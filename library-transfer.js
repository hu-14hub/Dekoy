// Portable backups never include credentials, filesystem paths or the local device binding.
const LibraryTransfer=(()=>{
 const options={'dekoy:profile':'profile','dekoy:activity':'activity','dekoy:playback-source':'playback','dekoy:smart-providers':'providers'}
 function snapshot(clear=false){
  const generation=ProfileCache.currentGeneration||0
  if(Number(ProfileCache.store.getItem(ProfileCache.generation))!==generation)throw Error('Profile changed')
  const watching=clear?[]:recent
  const progress=[],cards=[],extra={settings:SettingsSchema.read(ProfileCache.store)},all=new Set([...saved,...watching])
  if(clear||generation)extra.historyGeneration=generation+Number(clear)
  if(!clear)for(const key of Object.keys(ProfileCache.store).sort()){
   if(/^dekoy:progress:\d+$/.test(key)){
    const id=Number(key.split(':')[2])
    progress.push({...JSON.parse(ProfileCache.store.getItem(key)),id})
    const i=MediaModel.key(id)
    if(Anime.restore(i))all.add(i)
   }
  }
  for(const [key,name] of Object.entries(options)){
   if(clear&&name==='activity')continue
   const raw=ProfileCache.store.getItem(key)
   if(raw!==null)extra[name]=JSON.parse(raw)
   if(name==='providers'&&extra[name]?.version===2){
    extra.providerVersion=2
    extra.providers=extra[name].ids
   }
  }
  for(const i of all){
   const c=catalog[i]
   if(!ids.includes(i))cards.push({id:c.aniId,name:c.name,format:c.format,genres:c.genres,banner:c.banner,cover:c.cover,poster:c.poster,episodes:c.episodes,status:c.status})
  }
  return ProfileFormat.clean({version:2,list:saved.map(i=>catalog[i].aniId),recent:watching.map(i=>catalog[i].aniId),
   autoplay:ProfileCache.store.getItem('dekoy:autoplay')!=='false',cards,progress,...extra})
 }
 function download(){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify(snapshot())],{type:'application/json'}))
  a.download='Dekoy-library.json'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
 }
 function merge(data,target=ProfileCache.store,replace=false){
  data=ProfileFormat.clean(data)
  const writes=new Map(),known=new Set(banners)
  for(const c of data.cards){
   const key='dekoy:card:'+MediaModel.key(c.id)
   known.add(c.id)
   if(target.getItem(key))continue
   writes.set(key,{type:'ANIME',id:c.id,title:{english:c.name.slice(0,500)},
    format:MediaModel.kinds.includes(c.format)?c.format:'TV',
    genres:c.genres.filter(g=>MediaModel.genres.includes(g)),episodes:c.episodes,status:c.status,bannerImage:c.banner,coverImage:{large:c.cover,extraLarge:c.poster}})
  }
  for(const [key,values,old] of [['wanoList',data.list,saved],['wanoRecent',data.recent,recent]]){
   if(values.some(id=>!known.has(id)))throw Error()
   writes.set(key,[...new Set([...(replace?[]:old),...values.map(id=>MediaModel.key(id))])])
  }
  for(const record of data.progress){
   const {id,...history}=record
   const key='dekoy:progress:'+id
   const old=JSON.parse(target.getItem(key))
   writes.set(key,old?{...old,episodes:{...history.episodes,...old.episodes}}:history)
  }
  for(const [key,name] of Object.entries(options)){
   if(data[name]===undefined)continue
   const old=JSON.parse(target.getItem(key))
   if(old==null)writes.set(key,name==='providers'&&data.providerVersion===2?{version:2,ids:data[name]}:data[name])
   else if(name==='activity'||name==='profile')writes.set(key,{...data[name],...old})
  }
  if(target.getItem('dekoy:autoplay')===null)writes.set('dekoy:autoplay',data.autoplay!==false)
  if(data.settings){
   const existing=SettingsSchema.read(target)
   writes.set(SettingsSchema.key,replace?{...existing,...data.settings}:{...data.settings,...existing})
  }
  if(replace&&data.historyGeneration)writes.set(ProfileCache.generation,data.historyGeneration)
  const backup=new Map()
  try{
   for(const [key,value] of writes){
    backup.set(key,target.getItem(key))
    target.setItem(key,JSON.stringify(value))
   }
  }catch(error){
   for(const [key,value] of [...backup].reverse())
    if(value===null)target.removeItem(key)
    else target.setItem(key,value)
   throw error
  }
 }
 function mount(profile){
  const {line,heading,note,btn}=ProfileSettings
  const box=profile
  box.classList.add('profile-tools')
  const covers=[...new Set([...saved,...recent])].slice(0,5)
  const active=recent.filter(i=>{
   const item=WatchHistory.latest(i)
   return item?.position>0&&!item.done
  }).length
  const summary=saved.length+' saved title'+(saved.length===1?'':'s')+' · '+active+' in progress'
  box.innerHTML=`<div>
   <h3>Transfer your library</h3>
   ${line('','Export library','Save a copy of your library as a JSON file.',btn('Export library','download','primary'))}
   ${line('','Import library','Merge a backup into this profile.',btn('Import library','upload'))}
   <input type="file" accept=".json" hidden><div role="status"></div>
   ${heading('How importing works')}
   ${line('list','Add missing titles','Titles already in your library stay in place.')}
   ${line('clock','Keep your progress','If both copies have progress, this device takes priority.')}
   ${line('sync','Reload DEKOY','The app reloads after a successful import.')}
  </div><div>
   <h3>Backup preview</h3>
   ${covers.length?'<div class="covers">'+covers.map(i=>'<div>'+cardArt(i,false)+'</div>').join('')+'</div>':'<p>Save a title or start watching to see artwork here.</p>'}
   ${line('file','Dekoy-library.json',summary,'<small id="profile-storage" role="status"></small>')}
   ${heading('Included in your backup')}
   ${line('user','Profile, photos, goals and activity')}
   ${line('list','Saved titles and watch progress')}
   ${line('sliders','Settings, playback and provider choices')}
   ${note('lock','API keys and video files stay on this device. Keep your backup private.')}
  </div>`
  const [out,load]=box.querySelectorAll('button'),input=box.querySelector('input'),status=box.querySelector('[role=status]')
  out.onclick=()=>{try{download();status.textContent='Export started.'}catch{status.textContent='Could not export this library.'}}
  load.onclick=()=>{input.value='';input.click()}
  input.onchange=async()=>{
   const file=input.files[0]
   if(!file)return
   try{
    if(file.size>ProfileFormat.maxBytes)throw Error()
    const data=JSON.parse(await file.text())
    if(LocalPlayer.busy()){status.textContent='Stop playback before importing.';return}
    merge(data)
    location.reload()
   }catch{status.textContent='Cannot import this file. Check the DEKOY export and available storage.'}
  }
  ProfileMirror.display()
 }
 return {mount,snapshot,merge}
})()
