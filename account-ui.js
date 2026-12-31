// Shared markup for the two profile settings pages. Only pass static copy to these helpers.
const ProfileSettings=(()=>{
 const paths={mail:'M3 5h18v14H3zM3 6l9 7 9-7',lock:'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3M12 14v3',eye:'M2 12Q12-4 22 12 12 28 2 12M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',list:'M6 4h12v17l-6-4-6 4z',user:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21a8 7 0 0 1 16 0',sliders:'M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z',info:'M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0M12 11v5m0-9v.2',right:'M5 12h14m-6-6 6 6-6 6',sync:'M3 10a9 9 0 0 1 16-4l2 3M21 3v6h-6M21 14a9 9 0 0 1-16 4l-2-3M3 21v-6h6',check:'M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0M8 12l3 3 5-6',download:'M4 15v5h16v-5M12 3v12M7 10l5 5 5-5',upload:'M4 15v5h16v-5M12 15V3M7 8l5-5 5 5',file:'M5 2h9l5 5v15H5zM14 2v6h5M9 13h6M9 17h4',clock:'M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0M12 6v6l4 2'}
 const icon=k=>'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[k]+'"/></svg>'
 const line=(k,t,p='',end='')=>'<div class="line">'+(k?icon(k):'')+'<div><b>'+t+'</b>'+(p?'<p>'+p+'</p>':'')+'</div>'+end+'</div>'
 const note=(k,t)=>'<div class="note">'+icon(k)+'<div>'+t+'</div></div>'
 const heading=t=>'<h3 class="later">'+t+'</h3>'
 const link=t=>'<button type="button" class="link">'+t+icon('right')+'</button>'
 const btn=(t,k='',c='')=>'<button class="'+c+'">'+(k?icon(k):'')+t+'</button>'

 return {icon,line,note,heading,link,btn}
})()

const AccountUI=(()=>{
 const {icon,line,note,heading,link,btn}=ProfileSettings
 const sync=heading('What syncs')+line('list','Library & watch progress','My List, Continue Watching and watched episodes')+line('user','Profile & activity','Photos, goals and watch time')+line('sliders','Playback preferences','Autoplay, default source and stream providers')
 const errors={googleDisabled:'Google sign-in is not enabled for this project yet. Use email or try again later.',
  browser:'Could not open your default browser. Try again.',timeout:'This request expired. Start again.',
  recent:'Sign out, sign back in and try again within five minutes.',
  unavailable:'The account service did not confirm the change. Please try again.',weak:'Use a stronger password with at least eight characters.',denied:'Check your sign-in details or confirmation code and try again.',invalid:'Check the fields and try again.',rate:'Too many attempts. Wait before trying again.',sender:'Email delivery is limited to approved test users.',busy:'Stop playback before switching accounts.',save:'Save a backup and reload before switching accounts.',changed:'This session changed. Reload to continue.'}
 const states={pending:'Changes queued for sync',synced:'Your changes are up to date.',waiting:'New data will load after playback or editing.',offline:'Offline · changes stay on this device until reconnection.',changed:'Your data changed in another session. Export a backup before reloading.',conflict:'Both copies changed. Export a backup, then choose which copy wins for conflicting settings or library changes.'}
 function mount(el){
  const s=ProfileMirror.status
  el.classList.add('profile-tools')
  el.innerHTML=`<div><div class="access"></div>
   ${note('info',(s.scope?'You can also save a personal copy of your library.':'Your guest library stays separate. Export it before signing in if you want to import it into your account.')+link('Library backup'))}</div>
   <div><div class="profile-heading"><h3>Current profile</h3><button type="button" class="edit-identity">Edit profile</button></div><div class="profile-cover"><span class="avatar"></span><div><b></b><small></small></div></div>${sync}</div>`
  Dashboard.profilePreview(el.querySelector('.profile-cover'))
  el.querySelector('.edit-identity').onclick=Dashboard.editAccount
  el.querySelector('small').textContent=!s.scope?'Saved on this device':s.state==='synced'?'Synced across devices':'Signed in'
  el.querySelector('.link').onclick=()=>el.closest('.settings-host').shadowRoot.querySelector('[data-page="11"]').click()
  const access=el.querySelector('.access')
  access.innerHTML='<h3>Sign in</h3><p role="status"></p>'
  const message=access.querySelector('p')
  if(!ProfileMirror.desktop){message.textContent='Open DEKOY Desktop to sign in.';return}
  if(!s.enabled){
   message.textContent=s.state==='starting'?'Checking account…':s.state==='offline'?'Account unavailable. Reload and try again.':'This build is set up for local profiles only.'
   return
  }
  const explain=e=>errors[e.kind]||'Account service unavailable. Please try again.'
  function control(parent,title,action,style=''){
   const b=document.createElement('button')
   b.type='button';b.className=style;b.textContent=title;parent.append(b)
   b.onclick=async()=>{
    b.disabled=true
    try{await action()}catch(e){message.textContent=explain(e)}
    finally{b.disabled=false}
   }
   return b
  }
  function fields(parent,items,label,submit,cancel,danger=false){
   const f=document.createElement('form')
   f.method='post'
   for(const [name,title,type] of items){
    const line=document.createElement('label');line.className='entry';line.textContent=title
    const box=document.createElement('span');box.className='field'
    const input=document.createElement('input')
    input.required=true;input.type=type;input.name=name
    input.autocomplete=type==='password'?'new-password':type==='email'?'email':'off'
    input.maxLength=type==='password'?1024:254
    if(type==='password')input.minLength=8
    box.append(input);line.append(box);f.append(line)
   }
   const buttons=document.createElement('div');buttons.className='buttons';f.append(buttons)
   const send=document.createElement('button');send.type='submit';send.textContent=label
   send.className=danger?'danger':'primary';buttons.append(send)
   control(buttons,'Cancel',cancel)
   f.onsubmit=async e=>{
    e.preventDefault()
    const values=Object.fromEntries(new FormData(f))
    for(const input of f.elements)input.disabled=true
    try{await submit(values)}catch(e){message.textContent=explain(e)}
    finally{
     for(const input of f.elements){input.disabled=false;if(input.type==='password')input.value=''}
    }
   }
   parent.append(f)
   f.elements[0].focus()
  }
  if(s.scope){
   access.innerHTML='<h3>Account details</h3>'+line('mail','Email')+line('sync','Library sync')+
    heading('Session')+line('','Sign out','Return to your guest library on this device.')
   const [email,actions,session]=access.querySelectorAll('.line')
   const name=document.createElement('p');name.textContent=s.email;email.querySelector('div').append(name)
   message.textContent=states[s.state]||'Checking for changes…'
   actions.querySelector('div').append(message)
   function button(label,fn,target=actions,style='primary'){
    target.insertAdjacentHTML('beforeend',btn(label,label==='Sync now'?'sync':'',style))
    const b=target.lastElementChild
    b.onclick=async()=>{
     b.disabled=true
     try{await fn()}catch(e){message.textContent=errors[e.kind]||'Could not complete this action. Try again.'}
     finally{b.disabled=false}
    }
   }
   if(s.state==='conflict'){
    for(const [id,label] of [['cloud','Keep cloud copy'],['device','Keep this device']])
     button(label,()=>{if(confirm(label+'? This choice applies to conflicts. Other settings will be kept.'))return ProfileMirror.sync(id)})
   }else button('Sync now',()=>ProfileMirror.sync())
   button('Sign out',()=>ProfileMirror.auth({action:'logout'}),session,'danger')
   const manage=document.createElement('div')
   access.append(manage)
   function options(){
    manage.replaceChildren()
    const buttons=document.createElement('div');buttons.className='buttons';manage.append(buttons)
    control(buttons,'Change email',()=>{
     manage.replaceChildren()
     message.textContent='Change your DEKOY email. Your Google account stays unchanged. Check both inboxes for confirmation.'
     fields(manage,[['email','New email address','email']],'Send confirmation',async({email})=>{
      await ProfileMirror.auth({action:'changeEmail',email})
      options()
      message.textContent='Check both inboxes and follow the confirmation links. Then sign out and sign back in.'
     },()=>mount(el))
    })
    control(buttons,'Delete account',()=>{
     manage.replaceChildren()
     message.textContent='Permanently delete this DEKOY account, its synced library and its saved profile on this PC. Other devices and exported backups may keep local copies. Your Google account stays intact. Export first if needed.'
     fields(manage,[['confirmation','Type DELETE to confirm','text']],'Permanently delete account',async({confirmation})=>{
      if(confirmation!=='DELETE'){message.textContent='Type DELETE exactly to confirm.';return}
      await ProfileMirror.auth({action:'deleteAccount',confirmation})
     },()=>mount(el),true)
    },'danger')
   }
   options()
   return
  }
  let generation=0
  function screen(title,detail){
   generation++
   access.replaceChildren()
   const h=document.createElement('h3');h.textContent=title
   access.append(h,message)
   message.textContent=detail
   const body=document.createElement('div');access.append(body)
   return body
  }
  async function cancel(){
   generation++
   try{await ProfileMirror.auth({action:'cancelFlow'})}finally{mount(el)}
  }
  async function start(action,email){
   const google=action==='google'
   const body=screen(google?'Continue with Google':'Reset password',google?'Opening your default browser…':'Requesting a reset link…')
   const current=generation
   const buttons=document.createElement('div');buttons.className='buttons';body.append(buttons)
   control(buttons,'Cancel',cancel)
   const active=()=>current===generation&&body.isConnected
   try{
    const result=await ProfileMirror.auth({action,email})
    if(!active())return
    const fallback=document.createElement('div')
    let opened=!!result.opened
    const prompt='Choose your account in the browser. Then return here to confirm.'
    message.textContent=google?(opened?prompt:'Waiting for your browser. If it did not open, copy the link below and paste it in a browser on this PC.'):'If an account exists, open the reset link on this PC. Keep this panel open.'
    if(google){
     fallback.className='signin-fallback'
     const label=document.createElement('label')
     label.textContent='Sign-in link for this PC only · do not share'
     const link=document.createElement('input')
     link.readOnly=true;link.value=result.link;link.onclick=()=>link.select()
     label.append(link);fallback.append(label)
     body.prepend(fallback)
     const copy=control(buttons,'Copy sign-in link',async()=>{
      link.select()
      try{await navigator.clipboard.writeText(result.link);copy.textContent='Link copied'}
      catch{link.focus();link.select();copy.textContent='Press Ctrl+C to copy'}
     })
     fallback.append(copy)
    }
    while(active()){
     await new Promise(resolve=>setTimeout(resolve,1500))
     if(!active())return
     const r=await ProfileMirror.auth({action:'poll'})
     if(!active())return
     if(r.state==='waiting'){
      if(google&&!opened&&r.opened){opened=true;message.textContent=prompt}
      continue
     }
     fallback.remove()
     if(r.state==='confirmGoogle'){
      message.textContent='Continue as '+r.email+'? Your guest library will stay separate.'
      control(buttons,'Confirm sign-in',()=>ProfileMirror.auth({action:'confirmGoogle'}),'primary')
     }else if(r.state==='newPassword'){
      const reset=screen('Choose a new password','Enter a new password for '+r.email+'.')
      fields(reset,[['password','New password','password'],['repeat','Repeat password','password']],'Save password',async({password,repeat})=>{
       if(password!==repeat){message.textContent='The passwords do not match.';return}
       await ProfileMirror.auth({action:'resetPassword',password})
       mount(el)
       el.querySelector('.access [role=status]').textContent='Password changed. Sign in with your new password.'
      },cancel)
     }
     return
    }
   }catch(e){if(active())message.textContent=explain(e)}
  }
  function form(mode,email=''){
   const verifying=mode==='verify',creating=mode==='signup'
   const title=verifying?'Verify email':creating?'Create account':'Sign in'
   access.querySelector('h3').textContent=title
   message.textContent=verifying?'Keep DEKOY open. Open the confirmation link on this PC, then choose Back to sign in.':'Sync your library, watch progress and settings across devices.'
   access.querySelector('.alternatives')?.remove()
   const old=el.querySelector('form');if(old)old.remove()
   const f=document.createElement('form')
   const field=(label,k,input,extra='')=>'<div class="entry"><label for="account-'+k+'">'+label+'</label><div class="field">'+icon(k)+'<input id="account-'+k+'" required '+input+'>'+extra+'</div></div>'
   f.innerHTML=field('Email','mail','name="email" autocomplete="email" type="email" maxlength="254" placeholder="you@example.com"')+
    (verifying?field('Confirmation code','lock','name="code" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6,10}"'):
     field('Password','lock','name="password" type="password" autocomplete="'+(creating?'new-password':'current-password')+'" minlength="'+(creating?8:1)+'" maxlength="1024" placeholder="'+(creating?'At least 8 characters':'Enter your password')+'"',
      '<button type="button" aria-label="Show password" aria-pressed="false">'+icon('eye')+'</button>'))+
    '<div class="buttons"><button type="submit" class="primary">'+title+'</button><button type="button">'+(mode==='login'?'Create account':'Back to sign in')+'</button></div>'
   f.elements.email.value=email
   if(!verifying){
    const eye=f.querySelector('.field button')
    eye.onclick=()=>{
     const show=f.elements.password.type==='password'
     f.elements.password.type=show?'text':'password'
     eye.setAttribute('aria-pressed',String(show))
    }
   }
   f.method='post'
   f.querySelector('.buttons [type=button]').onclick=()=>form(mode==='login'?'signup':'login',f.elements.email.value)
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
    const field=f.elements.code.closest('.entry'),submit=f.querySelector('[type=submit]')
    field.hidden=submit.hidden=true;f.elements.code.disabled=true
    toggle.onclick=()=>{field.hidden=submit.hidden=false;f.elements.code.disabled=false;toggle.remove();f.elements.code.focus()}
    f.querySelector('.buttons').append(toggle)
   }
   access.append(f)
   if(mode==='login'){
    const alternatives=document.createElement('div')
    f.className='signin-form'
    alternatives.className='alternatives'
    alternatives.innerHTML='<div class="divider">or</div>'
    const google=control(alternatives,'Continue with Google',()=>start('google'),'google-signin')
    const mark=document.createElement('img')
    mark.src='logos/google-signin.svg';mark.alt='';mark.width=22;mark.height=22
    google.prepend(mark)
    const heading=document.createElement('div')
    heading.className='password-heading'
    const label=f.elements.password.closest('.entry').querySelector('label')
    label.before(heading)
    heading.append(label)
    control(heading,'Forgot password?',()=>{
     const current=f.elements.email.value
     const body=screen('Forgot password?','Request a reset link for your DEKOY password. Google passwords are managed by Google.')
     fields(body,[['email','Account email','email']],'Send reset link',({email})=>start('recover',email),()=>mount(el))
     body.querySelector('input').value=current
    })
    access.append(alternatives)
   }
  }
  form('login')
 }
 window.addEventListener('dekoy-account',()=>{const el=document.getElementById('settings-account');if(el)mount(el)})
 return {mount}
})()
