function trailerSource(trailer){
 if(typeof trailer?.id!=='string')return ''
 const {site,id}=trailer
 if(site==='youtube'&&/^[\w-]{11}$/.test(id))return 'https://www.youtube-nocookie.com/embed/'+id+'?autoplay=1&playsinline=1&rel=0'
 if(site==='dailymotion'&&/^[a-zA-Z0-9]+$/.test(id))return 'https://www.dailymotion.com/embed/video/'+id+'?autoplay=1'
 return ''
}
function syncTrailer(i){
 const button=modal.querySelector('.trailer-action')
 if(button)button.hidden=!trailerSource(catalog[i].trailer)
}
function playTrailer(i){
 const source=trailerSource(catalog[i].trailer)
 const preview=modal.querySelector('.title-preview')
 if(!preview||!source||modal.querySelector('.trailer-stage'))return
 const player=document.createElement('div')
 player.className='trailer-stage'
 const local=location.protocol==='file:'
 player.innerHTML=`<div class="trailer-bar">
  <strong>${esc(catalog[i].name)}</strong><span>Official Trailer</span>
  <button aria-label="Close trailer" title="Back to details">${icon('close')}</button>
 </div>
 <iframe title="${esc(catalog[i].name)} trailer" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`
 if(local){
  player.querySelector('iframe').remove()
  const hint=document.createElement('p')
  hint.textContent='To play trailers, open Dekoy with Start Dekoy.cmd or serve the app over HTTP or HTTPS.'
  player.append(hint)
 }
 preview.hidden=true
 modal.querySelector('.close').hidden=true
 modal.append(player)
 player.querySelector('button').onclick=stopTrailer
 player.querySelector('button').focus()
 if(!local)player.querySelector('iframe').src=source
}
function stopTrailer(){
 const player=modal.querySelector('.trailer-stage')
 if(!player)return
 player.remove()
 modal.querySelector('.close').hidden=false
 modal.querySelector('.title-preview').hidden=false
 modal.querySelector('.trailer-action').focus({preventScroll:true})
}
modal.addEventListener('cancel',event=>{
 if(modal.querySelector('.trailer-stage')){
  event.preventDefault()
  stopTrailer()
 }
})
modal.addEventListener('close',()=>modal.querySelector('.trailer-stage')?.remove())
