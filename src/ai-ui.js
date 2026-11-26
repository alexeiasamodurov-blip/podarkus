const notices = {
  login:'Для подбора с ИИ войдите в аккаунт. Пока показываем варианты из базы — после входа нажмите «Подобрать с ИИ».',
  limit:'Достигнут лимит запросов. Ниже — варианты из базы. Повторите позже; дневной лимит ИИ обновляется каждый день.',
  unavailable:'ИИ временно недоступен или бесплатная квота исчерпана. Показываем варианты из базы.',
  timeout:'ИИ не успел ответить. Показываем варианты из базы; можно повторить попытку.',
  local:'Вы выбрали подбор из базы. Можно вернуться к ИИ в любой момент.',
  invalid:'Проверьте ответы анкеты. Пока показываем варианты из базы.'
};
export function mountAi({ doc, endpoint, getToken, showResults, localResults, fetcher = fetch, timeoutMs = 45000 }) {
  let active = null, sequence = 0;
  const quiz = doc.querySelector('#quiz-dialog'), root = doc.querySelector('#quiz-result');
  function node(tag, className, text) {
    const el = doc.createElement(tag); el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function cancel() { sequence++; active?.abort(); active = null; }
  quiz.addEventListener('close', cancel);
  doc.addEventListener('podarkus-edit', cancel);
  function fallback(answers, clarification, reason) {
    const refined={...answers,interests:(clarification+'\n'+answers.interests).trim().slice(0,2000)};
    showResults(localResults(refined), answers, {used:false,notice:notices[reason],signIn:reason==='login',clarification});
  }
  async function search(answers, clarification = '') {
    cancel(); const version = sequence, controller = new AbortController(); active = controller;
    root.hidden = false; root.replaceChildren();
    const loading = node('section','ai-panel ai-loading');
    loading.setAttribute('aria-label','Подбор с ИИ');
    loading.append(node('div','eyebrow','PODARKUS · ИИ-ПОДБОР'),node('h3','','Ищем подарок с характером'),
      node('p','','ИИ изучает ваши ответы и придумывает идеи. После них добавим варианты из базы. Обычно это занимает до 45 секунд.'));
    const status = node('p','ai-status','Подключаем ИИ…'); status.setAttribute('role','status'); loading.append(status);
    const local = node('button','button outline','Показать варианты из базы'); local.type='button';
    local.addEventListener('click',()=>{cancel();fallback(answers,clarification,'local');});
    loading.append(local); root.append(loading);
    let timedOut = false;
    const current = () => version===sequence && quiz.open && !root.hidden && loading.isConnected;
    const timer = setTimeout(()=>{timedOut=true;controller.abort();if(current())fallback(answers,clarification,'timeout');},timeoutMs);
    try {
      const token = await getToken();
      if (!current() || controller.signal.aborted) return;
      if (!token) { fallback(answers,clarification,'login'); return; }
      status.textContent = 'Придумываем идеи по вашим интересам…';
      const response = await fetcher(endpoint+'/recommend',{
        method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
        body:JSON.stringify({mode:'ai-first',answers,clarification}),signal:controller.signal,credentials:'omit',cache:'no-store'
      });
      const data = await response.json();
      if (!current()) return;
      if (timedOut) {fallback(answers,clarification,'timeout');return;}
      if (!response.ok) {fallback(answers,clarification,response.status===401?'login':response.status===429?'limit':response.status===400?'invalid':'unavailable');return;}
      if (!Array.isArray(data.items) || !data.ai?.used || !data.ai?.generated) throw Error('Invalid response');
      showResults(data,answers,{...data.ai,clarification});
    } catch {
      if (current()) fallback(answers,clarification,timedOut?'timeout':'unavailable');
    } finally { clearTimeout(timer); if (active===controller) active=null; }
  }
  doc.addEventListener('podarkus-results',event=>{
    const {answers,ai} = event.detail;
    root.querySelector('.ai-panel')?.remove();
    const panel=node('section','ai-panel'); panel.setAttribute('aria-label','Помощник с ИИ');
    panel.append(node('div','eyebrow','PODARKUS · ИИ-ПОМОЩНИК'));
    panel.append(node('h3','',ai?.used?'Уточним ваш подбор?':'Подобрать с ИИ'));
    if(ai?.notice) panel.append(node('p','ai-status',ai.notice));
    else panel.append(node('p','',ai?.used?'Добавьте детали — ИИ предложит новые идеи.':'ИИ сначала предлагает свои идеи, затем мы дополняем их вариантами из базы.'));
    if(ai?.questions?.length){const list=node('ul','ai-questions');ai.questions.slice(0,2).forEach(q=>list.append(node('li','',q)));panel.append(list);}
    const label=node('label','field','Уточнение интересов (необязательно)'), input=doc.createElement('textarea');
    input.maxLength=800;input.value=ai?.clarification||'';
    input.placeholder='Например: любит акварель, краски уже есть; хочется что-то для рисования в поездках.';
    label.append(input);panel.append(label);
    panel.append(node('p','ai-note','По кнопке ответы анкеты и уточнение отправляются в Cloudflare для обработки ИИ. Не указывайте ФИО и контакты. Бюджет и новые запреты меняйте через «Изменить ответы».'));
    const button=node('button','button',ai?.used?'Обновить идеи с ИИ':'Подобрать с ИИ');button.type='button';
    button.addEventListener('click',()=>void search(answers,input.value.trim()));panel.append(button);
    if(ai?.signIn){const signIn=node('button','auth-visibility','Войти или зарегистрироваться');signIn.type='button';signIn.addEventListener('click',()=>doc.querySelector('#account-button')?.click());panel.append(signIn);}
    panel.append(node('p','ai-note','Бесплатно в пределах общей дневной квоты. ИИ может ошибаться. Цены примерные; ссылки открывают поиск, наличие и доставка не проверяются.'));
    root.append(panel);
  });
  return {search,cancel};
}
