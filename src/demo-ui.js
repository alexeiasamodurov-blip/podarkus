export function mountDemo({doc,endpoint,storage,fetcher=fetch,now=Date.now}) {
  const form=doc.querySelector('#demo-form'), status=doc.querySelector('#demo-status'), logout=doc.querySelector('#demo-logout');
  let session=null,busy=false;
  try {session=JSON.parse(storage.getItem('podarkus-demo-session'));}catch{}
  function getToken(){return session?.expiresAt>now()?session.token:null;}
  function render(){
    const active=Boolean(getToken());
    if(!active){session=null;try{storage.removeItem('podarkus-demo-session');}catch{}}
    form.hidden=active;logout.hidden=!active;
    form.querySelector('fieldset').disabled=busy;
    if(active)status.textContent='Тестовый вход выполнен. Можно проверять ИИ-подбор. Код действует до '+new Date(session.accessUntil).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' (МСК).';
    doc.dispatchEvent(new doc.defaultView.CustomEvent('podarkus-demo-session',{detail:{active}}));
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(busy||!form.reportValidity())return;
    const code=form.elements.code.value.trim().toUpperCase();busy=true;render();status.textContent='Проверяем код…';
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
    try{
      const response=await fetcher(endpoint+'/demo-login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code}),credentials:'omit',cache:'no-store',signal:controller.signal});
      const data=await response.json();
      if(!response.ok){status.textContent=response.status===429?'Слишком много попыток. Подождите минуту.':response.status===410?'Срок тестового доступа закончился.':'Неверный код. Проверьте четыре символа.';return;}
      if(typeof data.token!=='string'||!data.token.startsWith('demo.')||!Number.isFinite(data.expiresAt)||!Number.isFinite(data.accessUntil))throw Error();
      session=data;try{storage.setItem('podarkus-demo-session',JSON.stringify(session));}catch{}
    }catch{status.textContent='Не удалось проверить код. Попробуйте ещё раз.';}
    finally{clearTimeout(timer);form.elements.code.value='';busy=false;render();}
  });
  logout.addEventListener('click',()=>{session=null;render();status.textContent='Тестовый вход завершён.';});
  doc.querySelector('#account-button').addEventListener('click',render);
  render();return {getToken};
}
