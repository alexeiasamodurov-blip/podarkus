const notices = {
  login:'Войдите в аккаунт, чтобы получить идеи. Ваши ответы останутся в анкете.',
  limit:'Слишком много запросов. Подождите минуту и попробуйте снова.',
  unavailable:'ИИ временно недоступен. Проверьте соединение или попробуйте позже. Возможно, на сегодня исчерпан лимит запросов.',
  timeout:'ИИ не успел ответить. Попробуйте ещё раз.',
  invalid:'Проверьте ответы анкеты и повторите запрос.'
};
export function mountAi({ doc, endpoint, getToken, showResults, fetcher = fetch, timeoutMs = 75000 }) {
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
  function action(text, handler, outline=false) {
    const button=node('button',outline?'button outline':'button',text);
    button.type='button';
    button.addEventListener('click',handler);
    return button;
  }
  function edit() { doc.dispatchEvent(new doc.defaultView.Event('podarkus-change-answers')); }
  function title(text) {
    const el=doc.querySelector('#quiz-title');
    if(el) el.textContent=text;
    quiz.scrollTop=0;
  }
  function problem(answers, clarification, reason) {
    const login = reason==='login';
    title(login?'Войдите для подбора подарков':'Не удалось получить идеи');
    const panel=node('section','ai-panel');
    panel.setAttribute('role','status');
    panel.append(node('p','ai-status',notices[reason]));
    if(login) {
      panel.append(action('Войти',()=>doc.querySelector('#account-button')?.click()));
      panel.append(action('Зарегистрироваться',()=>doc.querySelector('#register-button')?.click(),true));
    }
    const retry=action(login?'Подобрать с ИИ':'Попробовать снова',()=>void search(answers,clarification),login);
    retry.dataset.aiRetry='';
    panel.append(retry,action('Изменить ответы',edit,true));
    root.replaceChildren(panel);
  }
  async function search(answers, clarification = '') {
    cancel(); const version = sequence, controller = new AbortController(); active = controller;
    title('Подбираем подарки с ИИ…');
    root.hidden = false; root.replaceChildren();
    const loading = node('section','ai-panel ai-loading');
    loading.setAttribute('aria-label','Подбор с ИИ');
    loading.append(node('div','eyebrow','PODARKUS · ИИ-ПОДБОР'),node('h3','','Ищем подарок с характером'),
      node('p','','ИИ собирает бокс, считает стоимость вместе с упаковкой и подбирает другие идеи. Это может занять около минуты.'));
    const status = node('p','ai-status','Подключаем ИИ…'); status.setAttribute('role','status'); loading.append(status);
    loading.append(action('Изменить ответы',edit,true)); root.append(loading);
    let timedOut = false;
    const current = () => version===sequence && quiz.open && !root.hidden && loading.isConnected;
    const timer = setTimeout(()=>{timedOut=true;controller.abort();if(current())problem(answers,clarification,'timeout');},timeoutMs);
    try {
      const token = await getToken();
      if (!current() || controller.signal.aborted) return;
      if (!token) { problem(answers,clarification,'login'); return; }
      status.textContent = 'Придумываем идеи по вашим интересам…';
      const response = await fetcher(endpoint+'/recommend',{
        method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
        body:JSON.stringify({mode:'ai-only',answers,clarification}),signal:controller.signal,credentials:'omit',cache:'no-store'
      });
      const data = await response.json();
      if (!current()) return;
      if (timedOut) {problem(answers,clarification,'timeout');return;}
      if (!response.ok) {problem(answers,clarification,response.status===401?'login':response.status===429?'limit':response.status===400?'invalid':'unavailable');return;}
      if (!Array.isArray(data.items) || !data.ai?.used || !data.ai?.generated ||
          data.items.some(item=>item?.source!=='ai') || data.items.length!==data.ai.count) throw Error('Invalid response');
      showResults(data,answers,{...data.ai,clarification});
    } catch {
      if (current()) problem(answers,clarification,timedOut?'timeout':'unavailable');
    } finally { clearTimeout(timer); if (active===controller) active=null; }
  }
  doc.addEventListener('podarkus-results',event=>{
    const {answers,ai} = event.detail;
    root.querySelector('.ai-panel')?.remove();
    const panel=node('section','ai-panel'); panel.setAttribute('aria-label','Помощник с ИИ');
    panel.append(node('div','eyebrow','PODARKUS · ИИ-ПОМОЩНИК'));
    panel.append(node('h3','','Уточним ваш подбор?'));
    panel.append(node('p','','Добавьте детали, и ИИ предложит новые идеи.'));
    if(ai?.questions?.length){const list=node('ul','ai-questions');ai.questions.slice(0,2).forEach(q=>list.append(node('li','',q)));panel.append(list);}
    const label=node('label','field','Уточнение интересов (необязательно)'), input=doc.createElement('textarea');
    input.maxLength=800;input.value=ai?.clarification||'';
    input.placeholder='Например: любит акварель, краски уже есть; хочется что-то для рисования в поездках.';
    label.append(input);panel.append(label);
    panel.append(node('p','ai-note','По кнопке ответы анкеты и уточнение отправляются в Cloudflare для обработки ИИ. Не указывайте ФИО и контакты. Бюджет и новые запреты меняйте через «Изменить ответы».'));
    panel.append(action('Обновить идеи с ИИ',()=>void search(answers,input.value.trim())));
    panel.append(node('p','ai-note','Бесплатно в пределах общей дневной квоты. ИИ может ошибаться. Цены примерные; ссылки открывают поиск, наличие и доставка не проверяются.'));
    root.append(panel);
  });
  return {search,cancel};
}
