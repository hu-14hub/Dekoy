const AccountUI=(()=>{
 const errors={weak:'Use a stronger password with at least eight characters.',denied:'Check your sign-in details or confirmation code and try again.',invalid:'Check the fields and try again.',rate:'Too many attempts. Wait before trying again.',sender:'Email delivery is limited to approved test users.',busy:'Stop playback before switching accounts.',save:'Save a backup and reload before switching accounts.',changed:'This session changed. Reload to continue.'}
 const states={pending:'Changes queued for sync',synced:'Synced',waiting:'New data will load after playback or editing.',offline:'Offline · changes stay on this device until reconnection.',changed:'Your data changed in another session. Export a backup before reloading.',conflict:'Both copies changed. Export a backup, then choose which copy to keep.'}
 function mount(el){
  const s=ProfileMirror.status
  el.innerHTML='<h3>Account</h3><p role="status"></p>'
  const message=el.querySelector('p')
  if(!ProfileMirror.desktop){message.textContent='Open DEKOY Desktop to sign in.';return}
  if(!s.enabled){
   message.textContent=s.state==='starting'?'Checking account…':s.state==='offline'?'Account unavailable. Reload and try again.':'This build is set up for local profiles only.'
   return
  }
  if(s.scope){
   const name=document.createElement('strong');name.textContent=s.email;el.insertBefore(name,message)
   message.textContent=states[s.state]||'Checking for changes…'
   const actions=document.createElement('div');actions.className='account-actions';el.append(actions)
   function button(label,fn){
    const b=document.createElement('button')
    b.type='button';b.textContent=label;actions.append(b)
    b.onclick=async()=>{
     b.disabled=true
     try{await fn()}catch(e){message.textContent=errors[e.kind]||'Could not complete this action. Try again.'}
     finally{b.disabled=false}
    }
   }
   if(s.state==='conflict'){
    for(const [id,label] of [['cloud','Keep cloud copy'],['device','Keep this device']])
     button(label,()=>{if(confirm(label+'? This replaces the other copy.'))return ProfileMirror.sync(id)})
   }else button('Sync now',()=>ProfileMirror.sync())
   button('Sign out',()=>ProfileMirror.auth({action:'logout'}))
   return
  }
  function form(mode,email=''){
   const verifying=mode==='verify',creating=mode==='signup'
   const title=verifying?'Verify email':creating?'Create account':'Sign in'
   message.textContent=verifying?'Keep DEKOY open. Open the confirmation link on this PC, then choose Back to sign in.':'Sync your profile, pictures, activity, saved titles, progress and playback preferences. Guest data stays separate. Export your guest backup before signing in to import it later.'
   const old=el.querySelector('form');if(old)old.remove()
   const f=document.createElement('form')
   f.innerHTML='<label>Email<input name="email" autocomplete="email" type="email" required maxlength="254"></label>'+
    (verifying?'<label>Confirmation code<input name="code" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6,10}" required></label>':
     '<label>Password<input name="password" type="password" autocomplete="'+(creating?'new-password':'current-password')+'" minlength="'+(creating?8:1)+'" maxlength="1024" required></label>')+
    '<div class="account-actions"><button type="submit">'+title+'</button><button type="button">'+(mode==='login'?'Create account':'Back to sign in')+'</button></div>'
   f.elements.email.value=email
   f.method='post'
   f.querySelector('[type=button]').onclick=()=>form(mode==='login'?'signup':'login',f.elements.email.value)
   f.onsubmit=async e=>{
    e.preventDefault()
    if(verifying&&f.elements.code.disabled)return
    const values=Object.fromEntries(new FormData(f))
    for(const b of f.elements)b.disabled=true
    message.textContent='Please wait…'
    try{
     const r=await ProfileMirror.auth({...values,action:mode})
     if(r.state==='confirm')form('verify',values.email)
    }catch(err){
     if(err.kind==='confirm')form('verify',values.email)
     else message.textContent=errors[err.kind]||'Account service unavailable. Try again.'
    }finally{
     for(const b of f.elements)b.disabled=false
     if(f.elements.password)f.elements.password.value=''
    }
   }
   if(verifying){
    const toggle=document.createElement('button')
    toggle.type='button';toggle.textContent='I received a code'
    const field=f.querySelector('[name=code]').parentElement,submit=f.querySelector('[type=submit]')
    field.hidden=submit.hidden=true;f.elements.code.disabled=true
    toggle.onclick=()=>{field.hidden=submit.hidden=false;f.elements.code.disabled=false;toggle.remove();f.elements.code.focus()}
    f.querySelector('.account-actions').append(toggle)
   }
   el.append(f)
  }
  form('login')
 }
 window.addEventListener('dekoy-account',()=>{const el=document.getElementById('settings-account');if(el)mount(el)})
 return {mount}
})()
