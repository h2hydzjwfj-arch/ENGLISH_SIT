(function () {
  'use strict';
  var root = document.getElementById('app');
  var state = {
    config: null, profile: null, view: 'home', authMode: 'login', resetToken: null, authNotice: '',
    units: [], progress: [], lesson: null, lessonIndex: 0,
    lessonSelected: null, lessonFeedback: null, lessonCorrect: 0, lessonAnswers: {},
    assessment: null, assessmentResult: null,
    reading: [], activeReading: null, readingAnswers: {}, readingFeedback: null, readingIndex: 0,
    resumeAssessment: null,
    vocabulary: [], history: [], recommendations: [], businessLessons: [], assessmentPrompt: false
  };

  // Business lessons are loaded exclusively from the authenticated API.

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) {
      return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char];
    });
  }
  function api(url, options) {
    var opts = options || {};
    opts.credentials = 'same-origin';
    opts.headers = Object.assign({ 'Content-Type':'application/json' }, opts.headers || {});
    return fetch(url, opts).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok || data.ok === false) {
          var error = new Error(data.error || 'request_failed'); if(response.status>=500)console.error('[api]',url,response.status,error.message);
          error.status = response.status;
          throw error;
        }
        return data;
      });
    });
  }
  function post(url, body) {
    return api(url, { method:'POST', body:JSON.stringify(body || {}) });
  }
  function message(text, type) {
    return '<div class="notice ' + (type || '') + '">' + esc(text) + '</div>';
  }

  var wordTranslations = {
    a:"один; неопределённый артикль", about:"о; около", after:"после", again:"снова", all:"все", always:"всегда", am:"есть (с I)", an:"неопределённый артикль", and:"и", any:"любой", are:"есть (с you/we/they)", at:"в; у; на", back:"назад; спина", be:"быть", because:"потому что", before:"до; перед", but:"но", by:"у; посредством", can:"мочь; уметь", could:"мог бы", day:"день", did:"делал", do:"делать", does:"делает", each:"каждый", every:"каждый", for:"для; в течение", from:"из; от", get:"получать", go:"идти; ехать", good:"хороший", have:"иметь", has:"имеет", he:"он", her:"её; ей", here:"здесь", him:"его; ему", his:"его", how:"как", i:"я", if:"если", in:"в; внутри", into:"внутрь", is:"есть", it:"это; оно", its:"его; её", just:"просто; только что", know:"знать", like:"нравиться; как", make:"делать; создавать", many:"много", may:"можно; возможно", me:"меня; мне", more:"больше", much:"много", must:"должен", my:"мой", near:"рядом", never:"никогда", new:"новый", no:"нет; никакой", not:"не", now:"сейчас", of:"из; родительный падеж", off:"выключенный", on:"на; включённый", one:"один", only:"только", or:"или", other:"другой", our:"наш", people:"люди", please:"пожалуйста", right:"правильный; правый", same:"тот же", she:"она", should:"следует; должен", so:"так; поэтому", some:"несколько", than:"чем", that:"тот; что", the:"определённый артикль", their:"их", them:"их; им", then:"затем; тогда", there:"там", these:"эти", they:"они", thing:"вещь", think:"думать", this:"этот; это", those:"те", time:"время", to:"к; в; частица инфинитива", too:"тоже; слишком", up:"вверх", us:"нас; нам", use:"использовать", very:"очень", was:"был; была; было", we:"мы", were:"были", what:"что; какой", when:"когда", where:"где; куда", which:"который", who:"кто", why:"почему", will:"будет", with:"с; вместе с", without:"без", would:"бы", yes:"да", you:"ты; вы", your:"твой; ваш",
    apple:"яблоко", book:"книга", car:"машина", city:"город", class:"урок; класс", coffee:"кофе", company:"компания", country:"страна", family:"семья", friend:"друг", house:"дом", job:"работа", language:"язык", lesson:"урок", name:"имя", school:"школа", student:"студент", teacher:"учитель", today:"сегодня", tomorrow:"завтра", week:"неделя", work:"работа; работать", world:"мир", write:"писать", read:"читать", speak:"говорить", listen:"слушать", learn:"учить; изучать", study:"изучать; учиться", understand:"понимать", want:"хотеть", need:"нужно; нуждаться", live:"жить", look:"смотреть; выглядеть", see:"видеть", come:"приходить", take:"брать", give:"давать", find:"находить", feel:"чувствовать", ask:"спрашивать", answer:"ответ; отвечать", question:"вопрос", word:"слово", sentence:"предложение", example:"пример", rule:"правило", correct:"правильный", wrong:"неправильный", easy:"лёгкий", difficult:"трудный", important:"важный", different:"разный", first:"первый", last:"последний", next:"следующий", previous:"предыдущий", small:"маленький", large:"большой", long:"длинный", short:"короткий", old:"старый", young:"молодой", happy:"счастливый", busy:"занятый", free:"свободный; бесплатный", early:"рано; ранний", late:"поздно; поздний", morning:"утро", evening:"вечер", night:"ночь", water:"вода", food:"еда", money:"деньги", shop:"магазин", buy:"покупать", travel:"путешествовать", train:"поезд", flight:"рейс; полёт", airport:"аэропорт", hotel:"отель", street:"улица", beautiful:"красивый", fast:"быстрый; быстро", slow:"медленный; медленно", often:"часто", sometimes:"иногда", usually:"обычно", already:"уже", yet:"уже; ещё", still:"всё ещё", although:"хотя", while:"пока; в то время как", during:"во время", since:"с; поскольку", until:"до тех пор пока", under:"под", over:"над; через", around:"вокруг; около", inside:"внутри", another:"ещё один; другой", enough:"достаточно", few:"мало; несколько", little:"мало; маленький", both:"оба", either:"любой из двух", neither:"ни один из двух", everything:"всё", something:"что-то", nothing:"ничего", someone:"кто-то", everyone:"все", anyone:"кто-нибудь", interesting:"интересный", possible:"возможный", available:"доступный", experience:"опыт", information:"информация", practice:"практика; практиковаться", progress:"прогресс", result:"результат", level:"уровень", meaning:"значение", translation:"перевод", pronunciation:"произношение", grammar:"грамматика", vocabulary:"лексика", reading:"чтение"
  };
  function translateWord(raw) {
    var key = String(raw || '').toLowerCase().replace(/^['-]+|['-]+$/g, '');
    var dynamic = [];
    if (state.lesson && state.lesson.detail && state.lesson.detail.vocabulary) dynamic = dynamic.concat(state.lesson.detail.vocabulary);
    if (state.activeReading && state.activeReading.vocabulary) dynamic = dynamic.concat(state.activeReading.vocabulary);
    if (state.vocabulary) dynamic = dynamic.concat(state.vocabulary);
    var found = dynamic.find(function (item) { return String(item.word || '').toLowerCase() === key; });
    return found ? (found.translation || '') : (wordTranslations[key] || '');
  }
  function installWordTranslator() {
    var tooltip = document.createElement('div');
    tooltip.className = 'word-tooltip';
    tooltip.id = 'word-tooltip';
    tooltip.setAttribute('role', 'status');
    document.body.appendChild(tooltip);
    var timer = null, lastWord = '';
    function wordAt(x, y) {
      var range = document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
      if (!range && document.caretPositionFromPoint) {
        var pos = document.caretPositionFromPoint(x, y);
        if (pos) { range = document.createRange(); range.setStart(pos.offsetNode, pos.offset); range.collapse(true); }
      }
      if (!range || !range.startContainer || range.startContainer.nodeType !== 3) return '';
      var node = range.startContainer;
      if (node.parentElement && node.parentElement.closest('button,a,input,textarea,select,code,.word-tooltip')) return '';
      var text = node.textContent || '', offset = range.startOffset, re = new RegExp("[A-Za-z][A-Za-z'-]*", "g"), match;
      while ((match = re.exec(text))) if (offset >= match.index && offset <= match.index + match[0].length) return match[0];
      return '';
    }
    function show(x, y, word) {
      var translation = translateWord(word);
      if (!translation) { tooltip.classList.remove('visible'); lastWord = ''; return; }
      lastWord = word.toLowerCase();
      tooltip.innerHTML = '<strong>' + esc(word) + '</strong><span>' + esc(translation) + '</span>';
      tooltip.style.left = Math.max(8, Math.min(x + 14, window.innerWidth - 245)) + 'px';
      tooltip.style.top = Math.max(8, Math.min(y + 18, window.innerHeight - 78)) + 'px';
      tooltip.classList.add('visible');
    }
    document.addEventListener('pointermove', function (event) {
      if (event.pointerType === 'touch') return;
      var word = wordAt(event.clientX, event.clientY);
      if (!word) { window.clearTimeout(timer); tooltip.classList.remove('visible'); lastWord = ''; return; }
      if (word.toLowerCase() === lastWord) return;
      window.clearTimeout(timer);
      var x = event.clientX, y = event.clientY;
      timer = window.setTimeout(function () { show(x, y, word); }, 420);
    });
    document.addEventListener('pointerdown', function (event) {
      if (event.pointerType !== 'touch') return;
      var word = wordAt(event.clientX, event.clientY);
      if (word) show(event.clientX, event.clientY, word);
      else tooltip.classList.remove('visible');
    });
    document.addEventListener('pointerleave', function () { tooltip.classList.remove('visible'); }, true);
  }
  function navButton(view, label) {
    return '<button id="btn-' + view + '" type="button" data-action="nav" data-view="' + view + '" ' +
      ((state.view===view||(state.view==='lesson'&&view===(state.lesson?.module==='business'?'business':'grammar'))) ? 'aria-current="page"' : '') + '>' + label + '</button>';
  }
  function getTheme() {
    try { return localStorage.getItem('english-study-theme') === 'dark' ? 'dark' : 'light'; }
    catch (_) { return 'light'; }
  }
  function applyTheme(theme) {
    var selected = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', selected);
    window.Ioma3D?.setTheme?.(selected);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', selected === 'dark' ? '#211b1e' : '#f4f0ef');
    try { localStorage.setItem('english-study-theme', selected); } catch (_) {}
    var toggle = document.querySelector('[data-action="toggle-theme"]');
    if (toggle) {
      toggle.setAttribute('aria-pressed', selected === 'dark' ? 'true' : 'false');
      toggle.setAttribute('aria-label', selected === 'dark' ? 'Включить дневную тему' : 'Включить ночную тему');
      toggle.innerHTML = selected === 'dark' ? '☼ <span>Дневная</span>' : '☾ <span>Ночная</span>';
    }
  }
  function themeButton() {
    var dark = getTheme() === 'dark';
    return '<button class="theme-toggle" type="button" data-action="toggle-theme" aria-pressed="' + (dark ? 'true' : 'false') + '" aria-label="' + (dark ? 'Включить дневную тему' : 'Включить ночную тему') + '">' +
      (dark ? '☼ <span>Дневная</span>' : '☾ <span>Ночная</span>') + '</button>';
  }
  function navIcon(view){
    var paths={home:'<path d="m3 10 9-7 9 7v10H3z"/><path d="M9 20v-7h6v7"/>',grammar:'<path d="M12 5v15M3 4h5a4 4 0 0 1 4 3 4 4 0 0 1 4-3h5v15h-5a4 4 0 0 0-4 2 4 4 0 0 0-4-2H3z"/>',business:'<rect x="3" y="7" width="18" height="14" rx="2"/><path d="M8 7V4h8v3M3 12h18M10 12v3h4v-3"/>',reading:'<path d="M4 4h12v16H4zM8 8h4M8 12h4M8 16h4M19 5v15"/>',vocabulary:'<path d="m3 19 6-14 6 14M5 14h8M17 10h4M17 14h4M17 18h4"/>'};
    return '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(paths[view]||paths.home)+'</svg>';
  }
  function sideLink(view,label){return navButton(view,navIcon(view)+'<span>'+label+'</span>');}
  function shell(content){
    var name=state.profile?.first_name||state.profile?.telegram_name||'Аккаунт';
    return '<header class="topbar study-topbar editorial-sidebar"><a class="brand" href="/" aria-label="English Study">'+navIcon('grammar')+'<span>English<br>Study</span></a><nav class="nav" aria-label="Обучение">'+sideLink('home','Главная')+sideLink('grammar','Программа')+sideLink('business','Английский для карьеры')+sideLink('reading','Библиотека')+sideLink('vocabulary','Словарь')+'</nav><div class="topbar-right"><details class="account-menu"><summary aria-label="Меню аккаунта"><span class="account-initial">'+esc(name.slice(0,1).toUpperCase())+'</span><span class="account-name">'+esc(name)+'</span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m6 9 6 6 6-6"/></svg></summary><div class="account-popover"><p class="eyebrow">АККАУНТ</p><button id="btn-settings" data-action="account-section" data-section="profile">Личные данные</button><button data-action="account-section" data-section="password">Пароль</button><button data-action="account-section" data-section="telegram">Telegram и восстановление</button><button data-action="account-section" data-section="appearance">Оформление</button><div class="account-divider"></div><button id="btn-assessment" data-action="nav" data-view="assessment">'+(state.profile?.level?'Проверить уровень':'Диагностика')+'</button><button data-action="logout" class="account-exit">Выйти</button></div></details></div></header><div class="workspace"><main class="page">'+content+'</main></div>';
  }
  function renderLogin() {
    var cfg = state.config || {};
    var registering = state.authMode === 'register';
    var forgot = state.authMode === 'forgot';
    var resetting = state.authMode === 'reset';
    var form;
    if (registering) {
      form = '<form id="register-form">' +
        '<div class="field"><label for="auth-username">Логин</label><input id="auth-username" name="username" minlength="3" maxlength="24" pattern="[A-Za-z0-9._-]+" autocomplete="username" required></div>' +
        '<div class="field"><label for="auth-password">Пароль</label><div class="password-input-wrap"><input id="auth-password" name="password" type="password" minlength="10" maxlength="128" autocomplete="new-password" required><button class="password-toggle" type="button" data-action="toggle-password" data-target="auth-password" aria-label="Показать пароль" aria-pressed="false" title="Показать пароль"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"></path><circle cx="12" cy="12" r="3"></circle></svg></button></div></div>' +
        '<div class="field"><label for="auth-confirm">Повторите пароль</label><div class="password-input-wrap"><input id="auth-confirm" name="confirmPassword" type="password" minlength="10" maxlength="128" autocomplete="new-password" required><button class="password-toggle" type="button" data-action="toggle-password" data-target="auth-confirm" aria-label="Показать пароль" aria-pressed="false" title="Показать пароль"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"></path><circle cx="12" cy="12" r="3"></circle></svg></button></div></div>' +
        '<div id="auth-error"></div><button class="primary-button" type="submit">Создать аккаунт</button>' +
        '<p class="small muted">Логин — латинские буквы и цифры. Пароль — не менее 10 символов.</p>' +
        '</form><p class="small muted">Уже зарегистрированы? <button class="text-link" type="button" data-action="auth-mode" data-mode="login">Войти</button></p>';
    } else if (forgot) {
      form = '<form id="forgot-password-form">' +
        '<div class="field"><label for="reset-username">Логин</label><input id="reset-username" name="username" autocomplete="username" required></div>' +
        '<div id="auth-error"></div><button class="primary-button" type="submit">Отправить ссылку в Telegram</button>' +
        '</form><p class="small muted">Ссылка придёт в Telegram, привязанный к аккаунту.</p>' +
        '<p class="small muted"><button class="text-link" type="button" data-action="auth-mode" data-mode="login">Вернуться ко входу</button></p>';
    } else if (resetting) {
      form = '<form id="reset-password-form">' +
        '<div class="field"><label for="new-reset-password">Новый пароль</label><div class="password-input-wrap"><input id="new-reset-password" name="newPassword" type="password" minlength="10" maxlength="128" autocomplete="new-password" required><button class="password-toggle" type="button" data-action="toggle-password" data-target="new-reset-password" aria-label="Показать пароль" aria-pressed="false" title="Показать пароль"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"></path><circle cx="12" cy="12" r="3"></circle></svg></button></div></div>' +
        '<div class="field"><label for="confirm-reset-password">Повторите пароль</label><div class="password-input-wrap"><input id="confirm-reset-password" name="confirmPassword" type="password" minlength="10" maxlength="128" autocomplete="new-password" required><button class="password-toggle" type="button" data-action="toggle-password" data-target="confirm-reset-password" aria-label="Показать пароль" aria-pressed="false" title="Показать пароль"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"></path><circle cx="12" cy="12" r="3"></circle></svg></button></div></div>' +
        '<div id="auth-error"></div><button class="primary-button" type="submit">Сохранить новый пароль</button>' +
        '</form>';
    } else {
      form = '<form id="login-form">' +
        '<div class="field"><label for="auth-username">Логин</label><input id="auth-username" name="username" autocomplete="username" required></div>' +
        '<div class="field"><label for="auth-password">Пароль</label><div class="password-input-wrap"><input id="auth-password" name="password" type="password" autocomplete="current-password" required><button class="password-toggle" type="button" data-action="toggle-password" data-target="auth-password" aria-label="Показать пароль" aria-pressed="false" title="Показать пароль"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"></path><circle cx="12" cy="12" r="3"></circle></svg></button></div></div>' +
        '<div id="auth-error"></div><button class="primary-button" type="submit">Войти</button>' +
        '</form><p class="small muted">Впервые здесь? <button class="text-link" type="button" data-action="auth-mode" data-mode="register">Зарегистрироваться</button></p>' +
        (cfg.telegramBotReady ? '<p class="small muted"><button class="text-link" type="button" data-action="auth-mode" data-mode="forgot">Забыли пароль?</button></p>' : '');
    }
    var heading = registering ? 'Создать аккаунт' : forgot ? 'Восстановить пароль' : resetting ? 'Новый пароль' : 'Войти в аккаунт';
    var lede = registering ? 'Начните обучение и сохраняйте свой прогресс.' : forgot ? 'Получите одноразовую ссылку в привязанный Telegram.' : resetting ? 'Ссылка действует 15 минут и используется один раз.' : 'Продолжите обучение с того места, где остановились.';
    var notice = state.authNotice ? message(state.authNotice, 'good') : '';
    state.authNotice = '';
    root.innerHTML = '<div class="auth-theme-control">' + themeButton() + '</div><main class="auth-page page"><section class="auth-panel">' +
      '<p class="eyebrow">ENGLISH STUDY</p><h1>' + heading + '</h1><p class="lede">' + lede + '</p>' + notice +
      (cfg.authReady ? form : message('Авторизация временно недоступна. Попробуйте позже.', '')) +
      '</section></main>';
  }
  function localToday(){var d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
  function birthdayField(id,value){return '<input id="'+id+'" name="birthDate" class="birthday-input" type="date" min="1900-01-01" max="'+localToday()+'" required value="'+esc(value||'')+'"><p class="small muted">Выберите дату в календаре устройства или введите её с клавиатуры.</p>';}
  function renderProfileForm() {
    var p = state.profile || {};
    root.innerHTML = '<main class="auth-page page"><section class="auth-panel">' +
      '<p class="eyebrow">ЛИЧНЫЙ ПРОФИЛЬ</p><h1>Давайте познакомимся.</h1>' +
      '<p class="muted">Эти данные будут сохранены в вашем учебном профиле.</p>' +
      '<form id="profile-form">' +
        '<div class="field-grid">' +
          '<div class="field"><label for="firstName">Имя</label><input id="firstName" name="firstName" autocomplete="given-name" required value="' + esc(p.first_name || '') + '"></div>' +
          '<div class="field"><label for="lastName">Фамилия</label><input id="lastName" name="lastName" autocomplete="family-name" required value="' + esc(p.last_name || '') + '"></div>' +
        '</div>' +
        '<div class="field"><label for="birthDate">Дата рождения</label>'+birthdayField('birthDate',p.date_of_birth)+'</div>' +
        '<div class="field"><label for="learningGoal">Ваша цель обучения</label><select id="learningGoal" name="learningGoal" required><option value="general">Общий английский</option><option value="interview">Подготовка к собеседованию</option><option value="relocation">Релокация и повседневная жизнь</option><option value="workplace">Переписка и общение с коллегами</option><option value="exam">Сдача экзамена</option></select></div>' +
        '<div id="form-error"></div><button class="primary-button" type="submit">Сохранить профиль</button>' +
      '</form></section></main>';
  }
  function renderSettings(section) {
    var p = state.profile || {};
    var telegram = p.telegram_id
      ? '<p class="small muted">Telegram привязан' + (p.telegram_username ? ' · @' + esc(p.telegram_username) : '') + '</p>'
      : '<p class="small muted">Telegram не привязан. Его можно подключить для восстановления доступа.</p>';
    var telegramAction = state.config && state.config.telegramReady
      ? '<div class="button-row"><a class="text-link" href="/auth/telegram/link">' + (p.telegram_id ? 'Перепривязать Telegram' : 'Привязать Telegram') + '</a></div>'
      : '<p class="small muted">Привязка Telegram временно недоступна.</p>';
    var linkedNotice = new URLSearchParams(window.location.search).get('telegram') === 'linked'
      ? message('Telegram успешно привязан.', 'good') : '';
    var goals = [{value:'general',label:'Общий английский'},{value:'interview',label:'Подготовка к собеседованию'},{value:'relocation',label:'Релокация и повседневная жизнь'},{value:'workplace',label:'Переписка и общение с коллегами'},{value:'exam',label:'Сдача экзамена'}];
    var goalOptions = goals.map(function(g){return '<option value="'+g.value+'" '+((p.learning_goal||'general')===g.value?'selected':'')+'>'+g.label+'</option>';}).join('');
    var content = '<section class="section-head"><div><p class="eyebrow">АККАУНТ</p><h1>Настройки</h1><p>Личные данные и безопасность.</p></div></section>' +
      linkedNotice +
      '<section class="panel"><h2>Личные данные</h2><form id="settings-profile-form">' +
        '<div class="field-grid">' +
          '<div class="field"><label for="settingsFirstName">Имя</label><input id="settingsFirstName" name="firstName" autocomplete="given-name" required value="' + esc(p.first_name || '') + '"></div>' +
          '<div class="field"><label for="settingsLastName">Фамилия</label><input id="settingsLastName" name="lastName" autocomplete="family-name" required value="' + esc(p.last_name || '') + '"></div>' +
        '</div>' +
        '<div class="field"><label for="settingsBirthDate">Дата рождения</label>'+birthdayField('settingsBirthDate',p.date_of_birth)+'</div>' +
        '<div class="field"><label for="learningGoal">Ваша цель обучения</label><select id="learningGoal" name="learningGoal">'+goalOptions+'</select><p class="small muted">Цель влияет на рекомендации и подбор практики.</p></div>' +
        '<div id="settings-goal-error"></div><button class="primary-button" type="submit">Сохранить изменения</button>' +
      '</form></section>' +
      '<section class="panel"><h2>Пароль</h2><form id="settings-password-form">' +
        '<div class="field"><label for="currentPassword">Текущий пароль</label><div class="password-input-wrap"><input id="currentPassword" name="currentPassword" type="password" autocomplete="current-password" required><button class="password-toggle" type="button" data-action="toggle-password" data-target="currentPassword" aria-label="Показать пароль" aria-pressed="false" title="Показать пароль"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"></path><circle cx="12" cy="12" r="3"></circle></svg></button></div></div>' +
        '<div class="field"><label for="newPassword">Новый пароль</label><div class="password-input-wrap"><input id="newPassword" name="newPassword" type="password" minlength="10" maxlength="128" autocomplete="new-password" required><button class="password-toggle" type="button" data-action="toggle-password" data-target="newPassword" aria-label="Показать пароль" aria-pressed="false" title="Показать пароль"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"></path><circle cx="12" cy="12" r="3"></circle></svg></button></div></div>' +
        '<div class="field"><label for="confirmNewPassword">Повторите новый пароль</label><div class="password-input-wrap"><input id="confirmNewPassword" name="confirmNewPassword" type="password" minlength="10" maxlength="128" autocomplete="new-password" required><button class="password-toggle" type="button" data-action="toggle-password" data-target="confirmNewPassword" aria-label="Показать пароль" aria-pressed="false" title="Показать пароль"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"></path><circle cx="12" cy="12" r="3"></circle></svg></button></div></div>' +
        '<div id="settings-password-error"></div><button class="primary-button" type="submit">Изменить пароль</button>' +
      '</form></section>' +
      '<section class="panel"><h2>Telegram</h2>' + telegram + telegramAction + '</section>';
    section=section||'profile';
    var blocks=content.split('<section class="panel">').slice(1),titles={profile:'Личные данные',password:'Пароль',telegram:'Telegram и восстановление',appearance:'Оформление'};
    var body=section==='appearance'?'<section class="panel"><p>Выберите дневную или ночную тему.</p>'+themeButton()+'</section>':'<section class="panel">'+blocks[section==='password'?1:section==='telegram'?2:0];
    if(!document.querySelector('.study-topbar')){state.view='home';renderHome();}
    closeAccount();
    root.insertAdjacentHTML('beforeend','<div class="modal-backdrop account-backdrop"><section class="account-sheet" role="dialog" aria-modal="true" aria-labelledby="account-title"><div class="account-sheet-head"><h2 id="account-title">'+titles[section]+'</h2><button type="button" class="quiet-button" data-action="close-account" aria-label="Закрыть">×</button></div>'+body+'</section></div>');
    root.querySelector('.account-sheet [data-action=close-account]')?.focus();
  }
  function closeAccount(){document.querySelector('.account-backdrop')?.remove();document.querySelector('.account-menu')?.removeAttribute('open');}
  function progressChart() {
    var rows=(state.history||[]).filter(function(x){return x.result&&x.result.skillScores;}).slice(-8); var snapshot=state.profile&&state.profile.skill_scores; if(!rows.length&&snapshot&&Object.values(snapshot).some(function(v){return v!=null&&Number.isFinite(Number(v));}))rows=[{result:{skillScores:snapshot},snapshot:true}];
    var skills=['grammar','vocabulary','reading','listening'],colors={grammar:'var(--chart-grammar)',vocabulary:'var(--chart-vocabulary)',reading:'var(--chart-reading)',listening:'var(--chart-listening)'};
    var dashes={grammar:'none',vocabulary:'7 4',reading:'2 4',listening:'12 4 2 4'};
    var width=680,left=48,right=18,top=18,plotH=170,plotW=width-left-right;
    var svg='<svg class="progress-chart real-chart" viewBox="0 0 '+width+' 230" role="img" aria-label="История навыков: грамматика, лексика, чтение и аудирование">';
    [0,25,50,75,100].forEach(function(v){var y=top+plotH-(v/100)*plotH;svg+='<line class="chart-gridline" x1="'+left+'" y1="'+y+'" x2="'+(width-right)+'" y2="'+y+'"/><text class="chart-axis-label" x="'+(left-9)+'" y="'+(y+4)+'" text-anchor="end">'+v+'%</text>';});
    if(!rows.length){svg+='<text class="chart-empty" x="360" y="105" text-anchor="middle">История появится после завершённых диагностик</text></svg>';return svg;}
    skills.forEach(function(skill){var pts=rows.map(function(row,i){var raw=row.result.skillScores[skill],val=Number(raw);if(raw==null||!Number.isFinite(val))return null;val=Math.max(0,Math.min(100,val));return {x:rows.length===1?360:left+i/(rows.length-1)*plotW,y:top+plotH-val/100*plotH};}).filter(Boolean);if(!pts.length)return;svg+='<polyline class="chart-series" style="stroke:'+colors[skill]+';stroke-dasharray:'+dashes[skill]+'" points="'+pts.map(function(p){return p.x+','+p.y;}).join(' ')+'"/>';pts.forEach(function(p){svg+='<circle class="chart-dot" style="fill:'+colors[skill]+'" cx="'+p.x+'" cy="'+p.y+'" r="4"/>';});});
    rows.forEach(function(row,i){var x=rows.length===1?360:left+i/(rows.length-1)*plotW;svg+='<text class="chart-axis-label" x="'+x+'" y="218" text-anchor="middle">'+esc(row.snapshot?'Текущий результат':new Date(row.completed_at).toLocaleDateString('ru-RU',{day:'numeric',month:'short'}))+'</text>';});
    return svg+'</svg>';
  }
  function renderAssessmentPrompt() {
    var level=state.profile&&state.profile.level||'A1',next={A1:'A2',A2:'B1',B1:'B2',B2:'C1'}[level];
    if(!next)return;
    root.insertAdjacentHTML('beforeend','<div class="modal-backdrop"><section class="assessment-modal" role="dialog" aria-modal="true"><p class="eyebrow">СЛЕДУЮЩИЙ УРОВЕНЬ</p><h2>Уровень '+level+' уже подтверждён</h2><p>Хотите пройти диагностику на уровень <strong>'+next+'</strong>? Тест будет сложнее и проверит, готовы ли вы перейти на следующую ступень.</p><div class="button-row"><button class="primary-button" data-action="confirm-next-assessment">Начать тест '+next+'</button><button class="secondary-button" data-action="close-assessment-prompt">Пока нет</button></div></section></div>');
  }
  function studyFocus(){try{return localStorage.getItem('english-study-focus')==='current'?'current':'foundation';}catch(e){return 'foundation';}}
  function recommendedLesson(units,mastered,level,focus){var levels=['A1','A2','B1','B2','C1','C2'];return units.find(x=>!x.locked&&!mastered.has(x.id)&&(focus==='foundation'||levels.indexOf(x.level)>=levels.indexOf(level)));}
  function tutorPlan(units){
    var data=state.tutor||{},accessible=new Map((units||[]).filter(u=>!u.locked).map(u=>[u.id,u]));
    var draft=(data.unfinished||[]).find(x=>accessible.has(x.lesson_id));
    var due=(data.due||[]).filter(x=>accessible.has(x.lesson_id));
    var mastered=new Set((state.progress||[]).filter(x=>x.status==='mastered').map(x=>x.lesson_id));
    var next=recommendedLesson(units,mastered,state.profile?.level||'A1',studyFocus());
    var unit=accessible.get(draft?.lesson_id)||accessible.get(due[0]?.lesson_id)||next;
    return {unit,draft,due,review:!draft&&!!due.length||draft?.mode==='review'};
  }
  function reviewPanel(units,progress){
    var plan=tutorPlan(units),data=state.tutor;if(!data)return '<p class="small muted">Расписание Ioma пока недоступно.</p>';
    var strong=(data.srs||[]).filter(x=>x.last_quality>=4&&x.repetitions>=2).map(x=>units.find(u=>u.id===x.lesson_id)?.title).filter(Boolean);
    return '<section class="panel study-review tutor-daily"><p class="eyebrow">ПЕРСОНАЛЬНОЕ ЗАКРЕПЛЕНИЕ</p><h2>Повторений на сегодня: '+plan.due.length+'</h2>'+((data.weakTopics||[]).length?'<details><summary>Что стоит подтянуть ('+data.weakTopics.length+')</summary><ul>'+data.weakTopics.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></details>':'')+(strong.length?'<details><summary>Уверенно закреплено ('+strong.length+')</summary><ul>'+strong.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></details>':'')+((data.mistakes||[]).length?'<details><summary>Последние ошибки</summary><ul>'+data.mistakes.slice(0,10).map(x=>'<li>'+esc(x.topic)+' · '+esc(new Date(x.created_at).toLocaleDateString('ru-RU'))+'</li>').join('')+'</ul></details>':'')+'<div class="study-review-list">'+plan.due.slice(0,3).map(x=>'<button class="secondary-button" data-action="review-lesson" data-id="'+esc(x.lesson_id)+'">'+esc(x.title)+' →</button>').join('')+'</div></section>';
  }
  function learningScene(detail){
    var m=detail.pedagogy||{},first=(detail.examples||[])[0],second=(detail.examples||[])[1];
    var html='<section class="lesson-panel learning-scene"><p class="eyebrow">СНАЧАЛА СМЫСЛ</p><h2>Что мы хотим выразить?</h2>';
    if(m.idea)html+='<p class="learning-idea">'+esc(m.idea)+'</p>';
    if(m.scene)html+='<p>'+esc(m.scene)+'</p>';
    if(m.parts?.length){
      html+='<figure class="learning-diagram"><figcaption>'+esc(m.visual||'')+'</figcaption><div class="learning-parts">'+m.parts.map((part,i)=>'<div class="learning-part" data-part="'+(i%4)+'"><strong>'+esc(part.text)+'</strong><small>'+esc(part.label)+'</small></div>').join('')+'</div></figure>';
    }
    if(first){
      html+='<div class="learning-dialog"><div class="learning-person" aria-hidden="true"><svg viewBox="0 0 44 52" width="44" height="52" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="22" cy="10" r="7"/><path d="M8 47v-9c0-9 6-15 14-15s14 6 14 15v9M15 47V36m14 11V36"/></svg></div><div class="learning-bubble"><strong>'+esc(first.en)+'</strong><p>'+esc(first.ru)+'</p></div></div>';
      if(second)html+='<div class="learning-dialog second"><div class="learning-person" aria-hidden="true"><svg viewBox="0 0 44 52" width="44" height="52" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="22" cy="10" r="7"/><path d="M8 47v-9c0-9 6-15 14-15s14 6 14 15v9M15 47V36m14 11V36"/></svg></div><div class="learning-bubble"><strong>'+esc(second.en)+'</strong><p>'+esc(second.ru)+'</p></div></div>';
      html+='<p class="small muted">Прочитайте примеры, произнесите их и попробуйте самостоятельно объяснить форму. Затем проверьте свою гипотезу.</p>';
      if(first.note)html+='<details class="learning-discovery"><summary>Проверить наблюдение</summary><p>'+esc(first.note)+'</p></details>';
    }else html+='<p>'+esc(detail.goal||'Начните с цели урока, затем переходите к объяснению.')+'</p>';
    return html+'</section>';
  }
  function contrastPanel(detail){
    var rows=detail.pedagogy?.contrast;if(!rows?.length)return '';
    return '<section class="lesson-panel"><p class="eyebrow">СРАВНЕНИЕ</p><h2>Как меняется смысл</h2><div class="learning-contrast">'+rows.map(r=>'<div><strong>'+esc(r.en)+'</strong><p>'+esc(r.ru)+'</p><small>'+esc(r.note)+'</small></div>').join('')+'</div></section>';
  }
  function renderHome(){
    var profile=state.profile||{},units=state.units||[],progress=state.progress||[],levels=['A1','A2','B1','B2','C1','C2'],level=profile.level||'A1';
    var mastered=new Set(progress.filter(x=>x.status==='mastered').map(x=>x.lesson_id)),done=units.filter(x=>mastered.has(x.id)).length;
    var focus=studyFocus(),next=recommendedLesson(units,mastered,level,focus);
    var stage=next?.level||level,stageUnits=units.filter(x=>x.level===stage),stageDone=stageUnits.filter(x=>mastered.has(x.id)).length,percent=stageUnits.length?Math.round(stageDone/stageUnits.length*100):0;
    var names={A1:'Начальный',A2:'Элементарный',B1:'Средний',B2:'Выше среднего',C1:'Продвинутый',C2:'Свободное владение'};
    var start=next?'<button class="primary-button" data-action="open-lesson" data-id="'+esc(next.id)+'">Продолжить обучение <span aria-hidden="true">→</span></button>':'<button class="primary-button" data-action="nav" data-view="grammar">Открыть программу →</button>';
    var content='<div class="study-home editorial-home"><section class="editorial-hero"><div class="editorial-hero-photo" aria-hidden="true"></div><div class="editorial-hero-copy"><p class="eyebrow">ENGLISH STUDY</p><p class="editorial-greeting">Добро пожаловать,</p><h1>'+esc(profile.first_name||'студент')+'!</h1><p class="editorial-intro">Ваш путь к уверенному английскому.<br>В своём темпе, шаг за шагом.</p>'+start+(!profile.level?'<button class="text-link" data-action="start-assessment">Определить уровень</button>':'')+'</div><a class="photo-credit" href="https://commons.wikimedia.org/wiki/File:Big_Ben_from_the_Westminster_Bridge.jpg" target="_blank" rel="noopener noreferrer">Фото: Ryan Schwark / CC0</a></section>';
    if(state.resumeAssessment&&(!profile.level||state.resumeAssessment.targetLevel===({A1:'A2',A2:'B1',B1:'B2',B2:'C1'}[level])))content+='<div class="notice">Есть незавершённая диагностика. <button class="secondary-button" data-action="resume-assessment">Продолжить</button></div>';
    content+='<section class="panel editorial-progress"><div class="editorial-progress-main"><h2>Ваш прогресс</h2><div class="editorial-progress-detail"><div class="editorial-ring" role="img" aria-label="Освоено '+percent+'%" style="--progress:'+percent+'%"><span>'+percent+'%</span></div><div><p class="editorial-stat">'+esc(stage)+' · '+esc(names[stage])+'</p><p class="muted small">'+stageDone+' из '+stageUnits.length+' уроков этапа освоено</p><div class="bar"><span style="width:'+percent+'%"></span></div></div></div><p class="muted small">Вся программа: '+done+' из '+units.length+' уроков.</p></div><div class="editorial-next"><p class="eyebrow">'+(focus==='foundation'?'ГРАММАТИЧЕСКИЙ ФУНДАМЕНТ':'СЛЕДУЮЩИЙ УРОК')+'</p><h2>'+esc(next?.title||'Повторение программы')+'</h2><p class="muted">'+esc(next?.grammar||'Вернитесь к любой доступной теме.')+'</p>'+(next?'<button class="editorial-next-link" data-action="open-lesson" data-id="'+esc(next.id)+'">Открыть урок <span aria-hidden="true">→</span></button>':'')+'<p class="small muted">Уровень в профиле: '+esc(profile.level||'не определён')+'. Режим обучения не меняет уровень.</p><button class="text-link" data-action="study-focus" data-focus="'+(focus==='foundation'?'current':'foundation')+'">'+(focus==='foundation'?'Начать с текущего уровня':'Повторить грамматику с основ')+'</button></div></section>';
    content+=reviewPanel(units,progress);
    content+='<section class="panel editorial-path"><div class="editorial-section-head"><div><h2>Ваша программа</h2><p class="muted">От первых слов до профессиональной коммуникации.</p></div><button class="text-link" data-action="nav" data-view="grammar">Вся программа →</button></div><div class="editorial-levels">'+levels.map(code=>{var list=units.filter(x=>x.level===code),n=list.filter(x=>mastered.has(x.id)).length,prior=levels.indexOf(code)<levels.indexOf(level);return '<button class="editorial-level'+(code===stage?' current':'')+'" data-action="course-level" data-level="'+code+'"><strong>'+code+'</strong><span>'+esc(names[code])+'</span><small>'+(prior?'Повторить':n+' / '+list.length)+'</small></button>';}).join('')+'</div></section></div>';
    root.innerHTML=shell(content);if(state.assessmentPrompt)renderAssessmentPrompt();
  }
  function skillRow(label, value) {
    var val = Number(value) || 0;
    return '<div class="skill-row"><span>' + label + '</span><div class="bar"><span style="width:' + val + '%"></span></div><strong>' + (value == null ? '—' : val + '%') + '</strong></div>';
  }
  function renderGrammar(){
    var units=state.units||[],progress=new Map((state.progress||[]).map(x=>[x.lesson_id,x])),levels=['A1','A2','B1','B2','C1','C2'];
    var current=state.courseLevel||(studyFocus()==='foundation'?'A1':state.profile?.level)||'A1';if(!levels.includes(current))current='A1';
    var names={A1:'Начало',A2:'Повседневный английский',B1:'Самостоятельное общение',B2:'Уверенная речь',C1:'Профессиональная коммуникация',C2:'Продвинутая практика'};
    var list=units.filter(x=>x.level===current),done=list.filter(x=>progress.get(x.id)?.status==='mastered').length;
    var content='<div class="course-page"><div class="section-head"><div><p class="eyebrow">STEP BY STEP</p><h1>Программа обучения</h1><p>Выберите уровень. Более ранние уровни всегда доступны для повторения.</p></div></div><div class="course-tabs" role="group" aria-label="Уровень">'+levels.map(l=>'<button data-action="course-level" data-level="'+l+'" aria-pressed="'+(l===current)+'">'+l+'</button>').join('')+'</div><div class="course-heading"><h2>Уровень '+esc(current)+' · '+esc(names[current])+'</h2><span>'+done+' / '+list.length+'</span></div><div class="course-list">'+list.map((u,k)=>{var passed=progress.get(u.id)?.status==='mastered';return '<button class="course-row" data-action="open-lesson" data-id="'+esc(u.id)+'" '+(u.locked?'disabled':'')+'><span class="course-number">'+String(k+1).padStart(2,'0')+'</span><span class="course-copy"><strong>'+esc(u.title)+'</strong><small>'+esc(u.grammar)+' · '+u.exerciseCount+' заданий</small></span><span class="course-status">'+(passed?'Освоено':u.locked?'Закрыто':progress.has(u.id)?'Продолжить':'Начать')+'</span></button>';}).join('')+'</div><p class="muted small course-note">Порог освоения — 80% проверяемых заданий. Письменная и устная практика требуют самостоятельной проверки. Программа ориентирована на уровни CEFR, но не является сертификационным экзаменом.</p><p class="muted small">Грамматические ориентиры: Raymond Murphy — Essential Grammar in Use (2017), English Grammar in Use (5th ed., 2019); Martin Hewings — Advanced Grammar in Use (3rd ed., 2013). Номера разделов указаны в новых уроках. Программа, примеры и упражнения English Study составлены самостоятельно. Дополнительный ресурс: <a href="https://lingust.ru/english" target="_blank" rel="noopener noreferrer">Lingust</a>.</p></div>';
    root.innerHTML=shell(content);
  }
  function normalAnswer(v){return String(v??'').trim().toLowerCase().replace(/[’‘]/g,"'").replace(/\s+/g,' ').replace(/[.!?]+$/,'');}
  function lessonAnswerCorrect(q,v){return q.kind==='cloze'?typeof v==='string'&&[q.options[Number(q.correctIndex??q.correct)],...(q.acceptedAnswers||[])].some(a=>normalAnswer(v)===normalAnswer(a)):v===Number(q.correctIndex??q.correct);}
  function answerLabel(q,v){return typeof v==='string'?v:(q.options||[])[v]||'Нет ответа';}
  function renderLesson() {
    var lesson = state.lesson;
    if (!lesson) return;
    var unit = lesson.unit || {};
    var detail = lesson.detail || {};
    var content = '<div class="lesson-header"><button class="quiet-button" data-action="nav" data-view="' + (lesson.module === 'business' ? 'business' : 'grammar') + '">← ' + (lesson.module === 'business' ? 'Английский для карьеры' : 'Все темы') + '</button><span class="level-label">' + esc(lesson.level) + '</span></div>';
    content += '<h1>' + esc(detail.title || unit.title) + '</h1>';
    if (detail.goal) content += '<p class="lede">' + esc(detail.goal) + '</p>'; if(detail.source)content+='<p class="muted small">'+(detail.source.startsWith('Дополнительная')?'':'Материал для дополнительного чтения: ')+esc(detail.source)+'. Объяснения и задания English Study — авторские.</p>'; var lessonHead=content,sceneHtml=learningScene(detail); if(detail.scenario)content+='<section class="lesson-panel business-case"><p class="eyebrow">WORKPLACE SCENARIO</p><h2>Рабочая ситуация</h2><p>'+esc(detail.scenario)+'</p></section>';
    content += '<section class="lesson-panel"><p class="eyebrow">ОБЪЯСНЕНИЕ</p>';
    if (detail.explanation && detail.explanation.length) {
      detail.explanation.forEach(function (paragraph) { content += '<p>' + esc(paragraph) + '</p>'; });
    } else {
      content += '<p>' + esc(unit.grammar || 'В этом разделе собраны правила и примеры по выбранной теме.') + '</p>';
      content += '<p class="muted small">Это краткая версия темы. Подробное авторское объяснение и расширенная практика будут добавляться последовательно.</p>';
    }
    content += '</section>';
    if (detail.forms?.length) {
      content += '<section class="lesson-panel"><p class="eyebrow">ФОРМЫ И СТРУКТУРЫ</p><div class="learning-table-wrap"><table class="learning-table"><thead><tr><th>Когда / функция</th><th>Модель</th></tr></thead><tbody>';
      detail.forms.forEach(form=>{content+='<tr><td>'+esc(form.name)+'</td><td><strong>'+esc(form.pattern)+'</strong>'+((form.examples||[]).map(example=>'<p>'+esc(example)+'</p>').join(''))+'</td></tr>';});
      content+='</tbody></table></div></section>';
    }
    content+=contrastPanel(detail);
    if (detail.examples) {
      content += '<section class="lesson-panel"><p class="eyebrow">ПРИМЕРЫ</p>';
      detail.examples.forEach(function (ex) {
        content += '<div class="example"><div class="learning-example-head"><div class="en">' + esc(ex.en) + '</div></div><div class="ru">' + esc(ex.ru) + '</div>' +
          (ex.note ? '<div class="note">' + esc(ex.note) + '</div>' : '') + '</div>';
      });
      content += '</section>';
    }
    if (detail.mistakes) {
      content += '<section class="lesson-panel"><p class="eyebrow">ЧАСТЫЕ ОШИБКИ</p><div class="mistake-list">';
      detail.mistakes.forEach(function (m) {
        content += '<div class="mistake"><del>' + esc(m.wrong) + '</del><strong>' + esc(m.right) + '</strong><span class="small">' + esc(m.why) + '</span></div>';
      });
      content += '</div></section>';
    }
    var theoryHtml='';
    if (detail.vocabulary && detail.vocabulary.length) {
      content += '<section class="lesson-panel"><p class="eyebrow">ЛЕКСИКА К УРОКУ</p><table class="vocab-table"><thead><tr><th>Слово</th><th>Перевод</th><th>Пример</th><th></th></tr></thead><tbody>';
      detail.vocabulary.forEach(function (v) { content += '<tr><td><strong>' + esc(v.word) + '</strong> </td><td>' + esc(v.translation) + '</td><td>' + esc(v.example) + '</td><td><button class="quiet-button" data-action="save-lesson-word" data-word="' + esc(v.word) + '" data-translation="' + esc(v.translation) + '" data-example="' + esc(v.example) + '">В словарь</button></td></tr>'; });
      content += '</tbody></table></section>';
    }
    theoryHtml=content.slice(lessonHead.length);content=lessonHead;
    if(detail.pedagogy?.speaking?.length)content+='<section class="lesson-panel"><p class="eyebrow">ДИАЛОГ</p><h2>Ответьте вслух без готового текста</h2>'+detail.pedagogy.speaking.map(q=>'<div class="learning-dialog-prompt"><strong>'+esc(q)+'</strong></div>').join('')+'</section>';
    if(detail.writingTask)content+='<section class="lesson-panel business-writing"><p class="eyebrow">САМОСТОЯТЕЛЬНАЯ ПРАКТИКА</p><h2>Письмо и устная речь</h2><p>'+esc(detail.writingTask)+'</p><label for="business-draft">Ваш ответ на английском</label><textarea id="business-draft" rows="5" maxlength="4000" placeholder="Write your answer here…">'+esc((state.businessDrafts||{})[unit.id]||'')+'</textarea><details><summary>Сравнить с примером ответа</summary><p class="model-answer">'+esc(detail.modelAnswer||'')+'</p></details><p class="small muted">После письменного ответа произнесите его вслух, затем сравните с примером. Свободные ответы и речь не входят в автоматический балл.</p></section>';
    if(!detail.writingTask)content+='<section class="lesson-panel"><p class="eyebrow">ПЕРЕНОС В РЕЧЬ</p><h2>Скажите своими словами</h2><p>Составьте три новых предложения по теме «'+esc(detail.title||unit.title)+'». Измените ситуацию, лицо или время только там, где это подходит по смыслу. Прочитайте вслух и сравните форму с примерами урока.</p><label for="business-draft">Ваши предложения</label><textarea id="business-draft" rows="4" maxlength="4000">'+esc((state.businessDrafts||{})[unit.id]||'')+'</textarea><p class="small muted">Самопроверка, без автоматической оценки свободной речи.</p></section>';
    var applicationHtml=content.slice(lessonHead.length); content=lessonHead;
    var practice = detail.practice || unit.exercises || [];
    content += '<section class="question-panel"><p class="eyebrow">ПРАКТИКА</p><h2>Проверьте, как вы поняли тему</h2>';
    if (!practice.length) {
      content += '<p class="muted">Практические задания для этого урока будут добавлены в следующем наборе материалов.</p>';
    } else {
      var q = practice[state.lessonIndex];
      content += '<div class="question-count"><span>Задание ' + (state.lessonIndex + 1) + ' из ' + practice.length + '</span><span>' + Math.round((state.lessonIndex / practice.length) * 100) + '%</span></div>';
      content += '<div class="progress-line"><span style="width:' + Math.round((state.lessonIndex / practice.length) * 100) + '%"></span></div>';
      if (state.lessonIndex > 0) content += '<button class="quiet-button question-back" data-action="lesson-prev" type="button">← Назад к предыдущему вопросу</button>';
      if(q.kind==='listening')content+='<div class="passage"><p class="eyebrow">ПОНИМАНИЕ ТЕКСТА · БЕЗ АУДИО</p><p>'+esc(q.audioText||'')+'</p></div>'; else if(q.kind==='case')content+='<p class="eyebrow">BUSINESS CASE</p>'; else if(q.kind==='cloze')content+='<p class="eyebrow">FILL IN THE BLANK</p>';
      content += '<div class="question-text">' + esc(q.q || q.prompt || '') + '</div>'; if(q.kind==='cloze'){content+='<form id="cloze-form" class="cloze-form"><label for="cloze-answer">Введите слово, фразу или предложение</label><input id="cloze-answer" name="answer" autocomplete="off" maxlength="120" value="'+esc(typeof state.lessonSelected==='string'?state.lessonSelected:'')+'" '+(state.lessonFeedback?'disabled':'')+' required><button class="primary-button" type="submit" '+(state.lessonFeedback?'hidden':'')+'>Проверить ответ</button></form>';}else{content+='<div class="options">';
      (q.options || []).forEach(function (option, index) {
        content += '<button type="button" class="option-button ' + (state.lessonSelected === index ? 'selected' : '') + '" data-action="lesson-option" data-index="' + index + '" '+(state.lessonFeedback?'disabled':'')+'>' + esc(option) + '</button>';
      });
      content += '</div>'; }
      if(state.lessonFeedback&&state.lessonHint){content+='<div class="feedback incorrect"><strong>Попробуй исправить самостоятельно.</strong><p>'+esc(q.kind==='listening'?'Перечитай фразу и обрати внимание на ключевые слова.':q.kind==='cloze'?'Определи подлежащее, тип конструкции и нужную форму. Прочитай предложение целиком.':'Сравни варианты по смыслу и грамматической структуре. Почему другие варианты не подходят?')+'</p><label for="tutor-retry">Твоя вторая попытка (не меняет исходный балл)</label><input id="tutor-retry" autocomplete="off" maxlength="120"><button class="secondary-button" data-action="tutor-reveal">Проверить вторую попытку</button><button class="quiet-button" data-action="tutor-show-answer">Показать решение</button></div>';}
      else if (state.lessonFeedback) {
        content += '<div class="feedback ' + (state.lessonFeedback.correct ? 'correct' : 'incorrect') + '">' +
          (state.lessonFeedback.correct ? 'Верно. ' : 'Пока неверно. Правильный ответ: ' + esc(state.lessonFeedback.answer) + '. ') +
          esc(state.lessonFeedback.explanation) + (state.lessonFeedback.retry===true?'<p>Во второй попытке ты исправил ошибку.</p>':state.lessonFeedback.retry===false?'<p>Сравни свою вторую попытку с правильной формой.</p>':'')+'</div>';
        content += true
          ? '<button class="primary-button" data-action="lesson-next">' + (state.lessonIndex + 1 >= practice.length ? (state.lessonReview?'Завершить повторение':'Перейти к речи и письму') : 'Следующее задание') + '</button>'
          : '<button class="secondary-button" data-action="lesson-retry">Я понял, проверить ещё раз</button>';
      } else if(q.kind!=='cloze') {
        content += '<div class="button-row"><button class="primary-button" data-action="lesson-check" ' + (state.lessonSelected == null ? 'disabled' : '') + '>Проверить ответ</button></div>';
      }
    }
    content += '</section>';
    var practiceHtml=content.slice(lessonHead.length),steps=['Понять смысл','Разобрать правило','Потренироваться','Применить'],phase=Math.max(0,Math.min(3,state.lessonPhase||0)),stageContent=[sceneHtml,theoryHtml,practiceHtml,applicationHtml][phase];
    var ready=practice.length>0&&practice.every((q,i)=>state.lessonAnswers?.[i]!=null);
    var footer=phase<2?'<div class="lesson-stage-footer"><button class="primary-button" data-action="lesson-phase" data-phase="'+(phase+1)+'">'+steps[phase+1]+' →</button></div>':phase===3?'<div class="lesson-stage-footer"><button class="primary-button" data-action="lesson-finish" '+(!ready?'disabled':'')+'>Сохранить результат урока</button></div>':'';
    content=lessonHead+(state.lessonReview?'<p class="notice">Повторение: попробуйте ответить без обращения к теории.</p>':'')+'<div class="lesson-steps" aria-label="Этапы урока">'+steps.map((label,k)=>'<button type="button" data-action="lesson-phase" data-phase="'+k+'" '+(k>Math.max(phase,state.lessonMaxPhase||0)||k===3&&!ready?'disabled':'')+' aria-current="'+(k===phase?'step':'false')+'"><span>'+ (k+1)+'</span>'+label+'</button>').join('')+'</div>'+stageContent+footer;
    root.innerHTML = shell('<div class="study-lesson">'+content+'</div>');
    if(state.guideRepair&&phase===1){var el=Array.from(root.querySelectorAll('.lesson-panel')).find(x=>x.textContent.includes('ОБЪЯСНЕНИЕ'))||root.querySelector('.lesson-panel');if(el)el.classList.add('ioma-rule-focus');}
    window.IomaGuide?.sync?.();
  }
  function renderAssessment() {
    var a = state.assessment;
    if (!a) return;
    var q = a.questions[a.index];
    var percent = Math.round((a.index / a.questions.length) * 100);
    var category = { grammar:'Грамматика', vocabulary:'Лексика', reading:'Чтение', listening:'Понимание текста (без аудио)' }[q.category] || 'Проверка';
    var content = '<div class="lesson-header"><div><p class="eyebrow">ВХОДНАЯ ДИАГНОСТИКА</p><h1>Определение уровня</h1></div><span class="level-label">' + esc(category) + '</span></div>';
    content += '<div class="question-panel"><div class="question-count"><span>Вопрос ' + (a.index + 1) + ' из ' + a.questions.length + '</span><span>' + percent + '%</span></div>';
    content += '<div class="progress-line"><span style="width:' + percent + '%"></span></div>';
    if (q.passage) content += '<div class="passage"><strong>' + esc(q.passageTitle || 'Текст для чтения') + '</strong><br><br>' + esc(q.passage) + '</div><hr>';
    if(q.audioText) content += '<div class="passage"><p class="small muted">Прочитайте фрагмент (текстовый режим, не аудирование).</p><p>'+esc(q.audioText)+'</p></div>';
    content += '<div class="question-text">' + esc(q.prompt || '') + '</div><div class="options">';
    (q.options || []).forEach(function (option, index) {
      content += '<button type="button" class="option-button ' + (a.selected === index ? 'selected' : '') + '" data-action="assessment-option" data-index="' + index + '">' + esc(option) + '</button>';
    });
    content += '</div><div class="button-row"><button class="secondary-button" data-action="assessment-prev" ' + (a.index === 0 ? 'disabled' : '') + '>← Назад</button></div>' +
      '<p class="small muted">Ответы будут оценены после завершения. Во время теста правильные варианты не показываются.</p></div>';
    root.innerHTML = shell(content);
  }
  function renderResults(result) {
    var names={A1:'Начальный',A2:'Элементарный',B1:'Средний',B2:'Выше среднего',C1:'Продвинутый',C2:'Свободное владение'};
    var labels={grammar:'Грамматика',vocabulary:'Лексика',reading:'Чтение',listening:'Аудирование'};
    var scores=result.skillScores||{};
    var strong=(result.strongSkills||Object.keys(scores).sort(function(a,b){return scores[b]-scores[a];}).slice(0,1)).map(function(k){return labels[k]||k;});
    var weak=(result.weakSkills||Object.keys(scores).sort(function(a,b){return scores[a]-scores[b];}).slice(0,1)).map(function(k){return labels[k]||k;});
    var rows=Object.keys(labels).map(function(k){return scores[k]==null?'':skillRow(labels[k],scores[k]);}).join('');
    var content='<section class="result-panel"><p class="eyebrow">ОТЧЁТ ДИАГНОСТИКИ</p><div class="result-level">ПОДТВЕРЖДЁННЫЙ УРОВЕНЬ</div><div class="result-score">'+esc(result.level)+'</div><h2>'+esc(names[result.level]||'')+'</h2><p class="muted">Вы набрали <strong>'+esc(result.overall)+'%</strong> · '+esc(result.correctAnswers)+' из '+esc(result.totalQuestions)+' правильных ответов.</p><div class="stats-grid"><div class="stat"><strong>'+esc(result.overall)+'%</strong><span>общий результат</span></div><div class="stat"><strong>'+esc(strong.join(', ')||'—')+'</strong><span>сильная сторона</span></div><div class="stat"><strong>'+esc(weak.join(', ')||'—')+'</strong><span>зона роста</span></div></div><p class="eyebrow">ПРОФИЛЬ НАВЫКОВ</p>'+rows+'<hr><p><strong>Сильные стороны:</strong> '+esc(strong.join(', ')||'—')+'.</p><p><strong>Нужно подтянуть:</strong> '+esc(weak.join(', ')||'—')+'.</p><p class="eyebrow">ТЕМЫ ДЛЯ ПРОРАБОТКИ</p>'+(result.weakTopics&&result.weakTopics.length?'<ul class="weak-list">'+result.weakTopics.map(function(t){return '<li>'+esc(t)+'</li>';}).join('')+'</ul>':'<p class="muted">Вы уверенно справились с выбранными темами. Продолжайте расширять программу.</p>')+'<div class="button-row"><button class="primary-button" data-action="go-home">Открыть мою программу</button></div><p class="small muted">Диагностика — учебная оценка CEFR, а не официальный сертификат.</p></section>';
    root.innerHTML=shell(content);
  }
  function renderVocabulary() {
    var items = state.vocabulary || [];
    var today = new Date();
    var due = items.filter(function (x) { return !x.due_at || new Date(x.due_at) <= today; });
    var content = '<div class="section-head"><div><p class="eyebrow">ЛИЧНЫЙ СЛОВАРЬ</p><h1>Лексика</h1><p>Добавляйте полезные слова и возвращайтесь к ним по графику повторения.</p></div><span class="level-label">' + due.length + ' к повторению</span></div>';
    content += '<section class="panel"><h2>Добавить слово</h2><form id="vocab-form" class="inline-form">' +
      '<input name="word" placeholder="English word" required maxlength="100">' +
      '<input name="translation" placeholder="Перевод" required maxlength="200">' +
      '<input name="example" placeholder="Пример (необязательно)" maxlength="500">' +
      '<button class="primary-button" type="submit">Добавить</button></form><div id="vocab-error"></div></section>';
    content += '<section class="panel"><div class="section-head"><div><p class="eyebrow">ПОВТОРЕНИЕ</p><h2>Ваши слова</h2></div><span class="small muted">' + items.length + ' всего</span></div>';
    if (!items.length) content += '<p class="empty">Пока словарь пуст. Добавьте первые слова из уроков.</p>';
    else items.forEach(function (item) {
      var isDue = !item.due_at || new Date(item.due_at) <= today;
      content += '<div class="word-row"><span><strong>' + esc(item.word) + '</strong> — ' + esc(item.translation) +
        (item.example ? '<span class="meta small muted"><br>' + esc(item.example) + '</span>' : '') +
        '<span class="meta small muted"><br>' + (isDue ? 'Пора повторить' : 'Следующее повторение: ' + new Date(item.due_at).toLocaleDateString('ru-RU')) + '</span></span>' +
        '<span class="actions">' + (isDue ? '<button data-action="review-word" data-id="' + esc(item.id) + '" data-quality="2">Сложно</button><button data-action="review-word" data-id="' + esc(item.id) + '" data-quality="4">Знаю</button>' : '') + '</span></div>';
    });
    content += '</section>';
    root.innerHTML = shell(content);
  }
  function renderReading() {
    var items = state.reading || [];
    var content = '<div class="section-head"><div><p class="eyebrow">READING PRACTICE</p><h1>Чтение</h1><p>Читайте небольшие тексты по уровню, затем проверяйте понимание и новые слова.</p></div></div>';
    if (state.activeReading) {
      var p = state.activeReading;
      content += '<button class="quiet-button" data-action="reading-back">← Все тексты</button><section class="lesson-panel">' +
        '<span class="level-label">' + esc(p.level) + '</span><h2 style="margin-top:12px">' + esc(p.title) + '</h2>' +
        '<div class="passage">' + esc(p.text) + '</div><hr><p class="eyebrow">НОВАЯ ЛЕКСИКА</p><div class="vocab-pills">';
      (p.vocabulary || []).forEach(function (v) {
        content += '<span class="vocab-pill"><strong>' + esc(v.word) + '</strong> — ' + esc(v.translation) + '</span>';
      });
      content += '</div></section><section class="question-panel"><p class="eyebrow">ПРОВЕРКА ПОНИМАНИЯ</p><h2>Ответьте на вопросы по тексту</h2>';
      var readingQuestion = (p.questions || [])[state.readingIndex] || (p.questions || [])[0];
      if (readingQuestion) {
        var qIndex = state.readingIndex;
        var q = readingQuestion;
        content += '<div class="rule-block"><div class="question-count"><span>Вопрос ' + (qIndex + 1) + ' из ' + p.questions.length + '</span><span>' + esc(q.topic || 'Reading') + '</span></div>' +
          '<div class="progress-line"><span style="width:' + Math.round((qIndex / p.questions.length) * 100) + '%"></span></div>' +
          '<div class="question-text">' + esc(q.prompt) + '</div><div class="options">';
        (q.options || []).forEach(function (option, index) {
          var selected = state.readingAnswers[q.id] === index;
          content += '<button class="option-button ' + (selected ? 'selected' : '') + '" data-action="reading-option" data-qid="' + esc(q.id) + '" data-index="' + index + '">' + esc(option) + '</button>';
        });
        content += '</div>';
        if (state.readingIndex > 0 && !state.readingFeedback) content += '<button class="quiet-button question-back" data-action="reading-prev" type="button">← Назад к предыдущему вопросу</button>';
        if (state.readingFeedback) {
          var itemFeedback = state.readingFeedback.items.find(function (item) { return item.id === q.id; });
          if (itemFeedback) content += '<div class="feedback ' + (itemFeedback.correct ? 'correct' : 'incorrect') + '">' + (itemFeedback.correct ? 'Верно. ' : 'Правильный ответ: ' + esc(itemFeedback.answer) + '. ') + esc(itemFeedback.explanation || '') + '</div>';
        }
        content += '</div>';
      }
      if (state.readingFeedback) {
        content += '<div class="notice ' + (state.readingFeedback.score >= 80 ? 'good' : '') + '">Результат: ' +
          state.readingFeedback.correct + ' из ' + state.readingFeedback.total + ' (' + state.readingFeedback.score + '%). Результат сохранён.</div>' +
          '<button class="secondary-button" data-action="reading-reset">Пройти ещё раз</button>';
      }
      content += '</section>';
    } else {
      content += '<div class="unit-list">';
      items.forEach(function (p) {
        content += '<button class="reading-row" data-action="open-reading" data-id="' + esc(p.id) + '">' +
          '<span><strong>' + esc(p.title) + '</strong><span class="meta">' + esc(p.level) + ' · ' + esc(p.text.slice(0,120)) + '…</span></span><span class="status">Читать →</span></button>';
      });
      content += '</div>';
    }
    root.innerHTML = shell(content);
  }
  function renderBusiness() {
    var lessons=state.businessLessons||[];
    var content='<section class="section-head"><div><p class="eyebrow">ПРОФЕССИОНАЛЬНАЯ КОММУНИКАЦИЯ</p><h1>Английский для работы и карьеры</h1><p>Business English — деловые письма, встречи, переговоры, презентации и собеседования. Уровни B1–C1.</p></div></section><section class="panel business-route"><p class="eyebrow">ПОСЛЕДОВАТЕЛЬНЫЙ МАРШРУТ</p><p class="muted">Кейсы, аудирование, письмо и словарь. Для перехода — не менее 80%.</p><div class="business-grid editorial-business-list">';
    lessons.forEach(function(item){var p=item.progress||{};var status=item.locked?'Закрыто':p.status==='mastered'?'Освоено':p.status==='practicing'?'В процессе':'Не начато';content+='<button class="unit-row business-course-card" data-action="open-business-lesson" data-id="'+esc(item.id)+'" '+(item.locked?'disabled aria-disabled="true"':'')+'><span><strong>'+esc(item.title)+'</strong><span class="meta">'+esc(item.level)+' · '+esc(item.goal)+' · '+esc(item.practiceCount||0)+' заданий'+'</span></span><span class="status '+(p.status==='mastered'?'mastered':'')+'">'+status+(item.locked?' · Завершите предыдущий урок':' →')+'</span></button>';});
    if(!lessons.length)content+='<p class="muted">Не удалось загрузить программу. Обновите страницу.</p>';
    root.innerHTML=shell(content+'</div></section>');
  }
  function render() {
    if (!state.profile) return renderLogin();
    if (!state.profile.profile_completed) return renderProfileForm();
    if (state.view === 'assessment' && state.assessment) return renderAssessment();
    if (state.view === 'results' && state.assessmentResult) return renderResults(state.assessmentResult);
    if (state.view === 'settings'){state.view='home';renderHome();return renderSettings('profile');}
    if (state.view === 'grammar') return renderGrammar();
    if (state.view === 'lesson') return renderLesson();
    if (state.view === 'lesson-result'){state.view='home';return renderHome();}
    if (state.view === 'vocabulary') return renderVocabulary();
    if (state.view === 'reading') return renderReading();
    if (state.view === 'business') return renderBusiness();
    return renderHome();
  }

  async function loadData() {
    var level = (state.profile && state.profile.level) || 'A1';
    var results = await Promise.all([
      api('/api/curriculum?level=' + encodeURIComponent(level)),
      api('/api/assessment/latest').catch(function () { return { latest:null }; }),
      api('/api/assessment/history').catch(function(){return {history:[]};}),
      api('/api/recommendations').catch(function(){return {recommendations:[]};}),
      api('/api/business/lessons').catch(function(){return {lessons:[],unavailable:true};})
    ]);
    state.units = results[0].units || [];
    state.progress = results[0].progress || [];
    state.assessmentResult = results[1].latest ? results[1].latest.result : null;
    state.history = results[2].history || [];
    state.recommendations = results[3].recommendations || []; state.businessLessons=results[4].lessons||[];
    state.tutor=await api('/api/tutor/dashboard').catch(()=>null);
    var current = await api('/api/assessment/current').catch(function () { return { current:null }; });
    var pending = current.current || null;
    var completedAt = results[1].latest && results[1].latest.completed_at
      ? new Date(results[1].latest.completed_at).getTime() : 0;
    var pendingAt = pending && pending.startedAt ? new Date(pending.startedAt).getTime() : 0;
    // Once a diagnosis has produced a level, do not surface an older or duplicate unfinished attempt on the dashboard.
    state.resumeAssessment = pending && pendingAt > completedAt ? pending : null;
  }
  async function init() {
    applyTheme(getTheme());
    try {
      state.config = await api('/api/config');
    } catch (_) { state.config = {}; }
    var resetToken = new URLSearchParams(window.location.search).get('reset');
    if (resetToken) {
      state.resetToken = resetToken;
      state.authMode = 'reset';
      renderLogin();
      return;
    }
    try {
      var me = await api('/api/me');
      state.profile = me.profile;
      if (state.profile && state.profile.profile_completed) {
        try { await loadData(); } catch (_) {}
      }
    } catch (_) { state.profile = null; }
    render();
  }
  async function startAssessment() {
    try {
      var result = await post('/api/assessment/start', {});
      state.assessment = { attemptId:result.attemptId, targetLevel:result.targetLevel || null, questions:result.questions || [], answers:{}, index:0, selected:null };
      state.resumeAssessment = null;
      state.assessmentResult = null;
      state.view = 'assessment';
      render();
    } catch (error) {
      if(error.status===409&&error.message==='highest_level_reached') alert('Вы достигли верхнего уровня диагностики C1.');
      else if(error.status===409&&error.message==='level_already_confirmed') alert('Этот уровень уже подтверждён. Следующий тест доступен на следующей ступени.');
      else alert(error.message === 'profile_incomplete' ? 'Сначала заполните личный профиль.' : 'Не удалось начать диагностику. Проверьте подключение базы данных.');
    }
  }
  async function submitAssessment() {
    var a = state.assessment;
    if (!a) return;
    try {
      var result = await post('/api/assessment/' + encodeURIComponent(a.attemptId) + '/submit', { answers:a.answers });
      state.assessment = null;
      state.resumeAssessment = null;
      state.assessmentResult = result.result;
      state.profile.level = result.result.level;
      state.profile.skill_scores = result.result.skillScores;
      state.profile.weak_topics = result.result.weakTopics;
      state.view = 'results';
      await loadData().catch(function(){});
      render();
    } catch (error) {
      alert('Не удалось сохранить результат. Попробуйте ещё раз.');
    }
  }
  async function openLesson(id, business, review) {
    try {
      var loaded=await api((business?'/api/business/lesson/':'/api/lesson/') + encodeURIComponent(id));
      var attempt=business?null:await post('/api/tutor/start',{lessonId:id,review:!!review});
      if(attempt){loaded.detail={...loaded.detail,practice:attempt.indices.map(i=>loaded.detail.practice[i])};loaded.adaptive=attempt;}
      state.lesson=loaded;state.businessDrafts=state.businessDrafts||{};try{var draftKey='ioma.homework.'+String(state.profile?.id||state.profile?.username||'personal')+'.'+id;state.businessDrafts[id]=localStorage.getItem(draftKey)||state.businessDrafts[id]||'';}catch(_){}state.guideRepair=null;state.guideMore=0;state.guideSummary=null;state.homeworkResult=null;state.lessonReview=!!review;state.lessonAnswers={};state.lessonIndex=0;state.lessonSelected=null;state.lessonFeedback=null;state.lessonCorrect=0;state.lessonHint=false;state.lessonSavingAnswer=false;
      if(attempt){attempt.indices.forEach((orig,i)=>{if(attempt.answers[orig]!=null)state.lessonAnswers[i]=attempt.answers[orig].answer;});state.lessonCorrect=loaded.detail.practice.filter((q,i)=>lessonAnswerCorrect(q,state.lessonAnswers[i])).length;var first=loaded.detail.practice.findIndex((q,i)=>state.lessonAnswers[i]==null);state.lessonIndex=first<0?loaded.detail.practice.length-1:first;}
      state.lessonPhase=review||Object.keys(state.lessonAnswers).length?2:0;state.lessonMaxPhase=state.lessonPhase;restoreLessonFeedback();
      state.view = 'lesson';
      render();
      root.scrollTo(0,0); window.scrollTo(0,0);
    } catch (e) { alert(e.status===423?'Сначала освоите предыдущий урок (не менее 80%).':'Не удалось открыть урок. Попробуйте ещё раз.'); }
  }
  async function finishLesson() {
    var lesson = state.lesson;
    if (!lesson||state.lessonSaving) return;
    state.lessonSaving=true;
    var practice = lesson.detail && lesson.detail.practice ? lesson.detail.practice : (lesson.unit.exercises || []);
    var total = practice.length || 1;
    try {
      var saved=lesson.adaptive?await post('/api/tutor/finish',{attemptId:lesson.adaptive.attemptId}):await post((lesson.module === 'business' ? '/api/business/lesson/' : '/api/lesson/') + encodeURIComponent(lesson.unit.id) + '/complete', { answers:state.lessonAnswers });
      await loadData();
    } catch (e) { alert('Не удалось сохранить результат. Повторите попытку.'); return; } finally {state.lessonSaving=false;}
    if(state.lesson!==lesson||state.view!=='lesson')return;
    var score = Number.isFinite(saved?.score)?saved.score:Math.round(state.lessonCorrect / total * 100);
    var nextLesson=null;
    if(score>=80&&!state.lessonReview){var route=lesson.module==='business'?state.businessLessons:state.units;var at=route.findIndex(u=>u.id===lesson.unit.id);nextLesson=route.slice(at+1).find(u=>!u.locked&&(lesson.module==='business'?u.progress?.status!=='mastered':!(state.progress||[]).some(v=>v.lesson_id===u.id&&v.status==='mastered')))||null;}
    state.view='lesson-result';state.guideSummary={score,nextLesson:nextLesson?.id||null,business:lesson.module==='business',total,correct:state.lessonCorrect,interval:saved?.intervalDays||null};
    root.innerHTML = shell('<section class="result-panel"><p class="eyebrow">УРОК ЗАВЕРШЁН</p><h1>' +
      (score >= 80 ? 'Проверка пройдена.' : 'Есть темы для закрепления.') + '</h1><div class="result-score">' + score + '%</div>' +
      (saved?.intervalDays?'<p class="small muted">Следующее повторение через '+saved.intervalDays+' дн. · Ease '+saved.easeFactor+'</p>':'')+'<p class="muted">Верных ответов: ' + state.lessonCorrect + ' из ' + total + '. ' +
      (score >= 80 ? 'Результат сохранён. Вернитесь к теме при следующем повторении.' : 'Вернитесь к объяснению и закрепите тему ещё раз.') + '</p>' +
      '<div class="mistake-list">' + practice.map(function(q,i){var k=Number(q.correctIndex != null?q.correctIndex:q.correct);return lessonAnswerCorrect(q,state.lessonAnswers[i])?'':'<p><strong>Задание '+(i+1)+'</strong>: '+esc(answerLabel(q,state.lessonAnswers[i]))+' → '+esc((q.options||[])[k])+'<br>'+esc(q.explanation||lesson.unit.grammar||'Повторите правило.')+'</p>';}).join('')+'</div>'+ '<div class="button-row">'+(nextLesson?'<button class="primary-button" data-action="'+(lesson.module==='business'?'open-business-lesson':'open-lesson')+'" data-id="'+esc(nextLesson.id)+'">Следующий урок →</button>':'<button class="primary-button" data-action="go-home">Вернуться к программе</button>')+'<button class="secondary-button" data-action="lesson-again" data-id="' + esc(lesson.unit.id) + '">Повторить урок</button></div></section>');
  }

  function restoreLessonFeedback(){state.guideRepair=null;state.guideMore=0;state.lessonHint=false;var q=state.lesson?.detail?.practice?.[state.lessonIndex]||state.lesson?.unit?.exercises?.[state.lessonIndex],v=state.lessonAnswers[state.lessonIndex];state.lessonSelected=v??null;state.lessonFeedback=q&&v!=null?{correct:lessonAnswerCorrect(q,v),answer:(q.options||[])[Number(q.correctIndex??q.correct)],explanation:q.explanation||state.lesson.unit.grammar||'Сравните ответ с правилом.'}:null;if(state.lessonFeedback&&!state.lessonFeedback.correct)state.lessonHint=true;}
  async function checkLessonAnswer(value){
    var lesson=state.lesson,practice=lesson.detail?.practice||lesson.unit.exercises||[],index=state.lessonIndex,q=practice[index];
    if(!q||state.lessonFeedback||value==null||state.lessonSavingAnswer||state.lessonAnswers[index]!=null)return;
    state.lessonSavingAnswer=true;var correct=lessonAnswerCorrect(q,value);
    try{if(lesson.adaptive){var saved=await post('/api/tutor/answer',{attemptId:lesson.adaptive.attemptId,index:lesson.adaptive.indices[index],answer:value});value=saved.answer;correct=saved.correct;}}
    catch(e){if(state.lesson===lesson)alert('Ответ не сохранён. Повторите попытку.');return;}
    finally{state.lessonSavingAnswer=false;}
    if(state.lesson!==lesson||state.view!=='lesson')return;
    state.lessonAnswers[index]=value;if(state.lessonIndex!==index)return;state.lessonSelected=value;state.lessonCorrect=practice.filter((item,i)=>lessonAnswerCorrect(item,state.lessonAnswers[i])).length;
    state.lessonFeedback={correct,answer:q.options[Number(q.correctIndex??q.correct)],explanation:q.explanation||lesson.unit.grammar||'Сравните ответ с правилом.'};
    state.lessonHint=!correct;state.guideMore=0;state.guideRepair=null;renderLesson();
  }
  document.addEventListener('input',function(e){if(e.target.id==='business-draft'&&state.lesson){state.businessDrafts=state.businessDrafts||{};state.businessDrafts[state.lesson.unit.id]=e.target.value;state.homeworkResult=null;try{localStorage.setItem('ioma.homework.'+String(state.profile?.id||state.profile?.username||'personal')+'.'+state.lesson.unit.id,e.target.value);}catch(_){}window.IomaGuide?.sync?.();}});
  document.addEventListener('submit',function(e){if(e.target.id==='cloze-form'){e.preventDefault();var v=e.target.elements.answer.value.trim();if(v)checkLessonAnswer(v);}},true);
  document.addEventListener('click', async function (event) {
    var button = event.target.closest('[data-action]');
    if (!button) return;
    var action = button.getAttribute('data-action');
    if (action === 'toggle-theme') {
      applyTheme(getTheme() === 'dark' ? 'light' : 'dark');
      return;
    }
    if (action === 'toggle-password') {
      event.preventDefault();
      var target = document.getElementById(button.getAttribute('data-target'));
      if (!target) return;
      var visible = target.type === 'password';
      target.type = visible ? 'text' : 'password';
      button.setAttribute('aria-label', visible ? 'Скрыть пароль' : 'Показать пароль');
      button.setAttribute('aria-pressed', visible ? 'true' : 'false');
      button.setAttribute('title', visible ? 'Скрыть пароль' : 'Показать пароль');
      target.focus();
      return;
    }
    if (action === 'auth-mode') {
      var mode = button.getAttribute('data-mode');
      state.authMode = mode === 'register' || mode === 'forgot' ? mode : 'login';
      renderLogin();
    } else if(action==='account-section'){renderSettings(button.dataset.section);return;
    } else if(action==='close-account'){closeAccount();return;
    } else if(action==='study-focus'){try{localStorage.setItem('english-study-focus',button.dataset.focus==='current'?'current':'foundation');}catch(e){}renderHome();return;
    } else if(action==='course-level'){state.courseLevel=button.dataset.level;state.view='grammar';render();root.scrollTo(0,0);return;
    } else if(action==='guide-choice'){if(state.guideBusy)return;state.guideBusy=true;try{await guideChoose(button.dataset.choice);}finally{state.guideBusy=false;window.IomaGuide?.sync?.();}return;
    } else if(action==='tutor-reveal'||action==='tutor-show-answer'){var q=state.lesson.detail.practice[state.lessonIndex],raw=document.getElementById('tutor-retry')?.value.trim()||'';if(action==='tutor-reveal'&&!raw)return;state.lessonHint=false;state.lessonFeedback.retry=action==='tutor-reveal'?(q.kind==='cloze'?lessonAnswerCorrect(q,raw):normalAnswer(raw)===normalAnswer(q.options[q.correctIndex??q.correct])):null;renderLesson();return;
    } else if(action==='tutor-yes'){var plan=tutorPlan(state.units);if(plan.unit)await openLesson(plan.unit.id,false,true);return;
    } else if(action==='tutor-resume'){var plan=tutorPlan(state.units);if(plan.unit)await openLesson(plan.unit.id,false,plan.draft?.mode==='review');return;
    } else if(action==='tutor-no'){var plan=tutorPlan(state.units);if(plan.unit){await openLesson(plan.unit.id,false,false);if(state.lesson?.unit?.id===plan.unit.id){state.lessonPhase=1;state.lessonMaxPhase=Math.max(1,state.lessonMaxPhase||0);state.guideMore=1;renderLesson();guideFocus();}}return;
    } else if(action==='review-lesson'){await openLesson(button.dataset.id,false,true);return;
    } else if(action==='lesson-finish'){await finishLesson();return;
    } else if(action==='lesson-phase'){var target=Number(button.dataset.phase);if(state.lessonSavingAnswer)return;if(target===3&&!(state.lesson.detail?.practice||state.lesson.unit.exercises||[]).every((q,i)=>state.lessonAnswers[i]!=null))return;state.lessonPhase=target;state.lessonMaxPhase=Math.max(state.lessonMaxPhase||0,state.lessonPhase);renderLesson();root.scrollTo(0,0);return;
    } else if (action === 'nav') {
      var view = button.getAttribute('data-view');
      if (view === 'assessment') { if(state.profile&&state.profile.level){if(state.profile.level==='C1'){alert('Вы достигли верхнего уровня диагностики C1.');}else{state.view='home';state.assessmentPrompt=true;render();}}else await startAssessment(); return; }
      closeAccount();state.view = view;
      if(view==='grammar')state.courseLevel=studyFocus()==='foundation'?'A1':state.profile?.level||'A1';
      if(view==='business'){try{state.businessLessons=(await api('/api/business/lessons')).lessons||[];}catch(e){console.warn('[business list]',e.status,e.message);}}
      if (view === 'vocabulary') {
        try { state.vocabulary = (await api('/api/vocabulary')).items || []; } catch (_) { state.vocabulary = []; }
      }
      if (view === 'reading') {
        try { state.reading = (await api('/api/reading')).passages || []; } catch (_) { state.reading = []; }
      }
      render(); root.scrollTo(0,0);
    } else if (action === 'logout') {
      await post('/api/auth/logout', {}).catch(function(){});
      state.profile = null; state.assessment = null; render();
    } else if (action === 'start-assessment') {
      if(state.profile&&state.profile.level){if(state.profile.level==='C1'){alert('Вы достигли верхнего уровня диагностики C1.');}else{state.view='home';state.assessmentPrompt=true;render();}}else await startAssessment();
    } else if (action === 'confirm-next-assessment') {
      state.assessmentPrompt=false;await startAssessment();
    } else if (action === 'close-assessment-prompt') {
      state.assessmentPrompt=false;render();
    } else if (action === 'open-business-lesson') {
      await openLesson(button.getAttribute('data-id'),true);
    } else if (action === 'open-lesson') {
      await openLesson(button.getAttribute('data-id'));
    } else if (action === 'lesson-option') {
      if(state.lessonFeedback)return; state.lessonSelected=Number(button.getAttribute('data-index')); renderLesson();
    } else if (action === 'lesson-check') {
      checkLessonAnswer(state.lessonSelected);
    } else if (action === 'lesson-retry') {
      if(state.lessonAnswers[state.lessonIndex]!=null)return;state.lessonSelected = null; state.lessonFeedback = null; renderLesson();
    } else if (action === 'lesson-prev') {
      if (!state.lessonSavingAnswer&&state.lessonIndex > 0) { state.lessonIndex--; restoreLessonFeedback(); renderLesson(); }
    } else if (action === 'lesson-next') {
      if(state.lessonSavingAnswer||!state.lessonFeedback||state.lessonHint)return;
      var l = state.lesson;
      var practice2 = l.detail && l.detail.practice ? l.detail.practice : (l.unit.exercises || []);
      if (state.lessonIndex + 1 >= practice2.length){if(state.lessonReview)await finishLesson();else{state.lessonPhase=3;state.lessonMaxPhase=3;renderLesson();root.scrollTo(0,0);}}
      else { state.lessonIndex++; restoreLessonFeedback(); renderLesson(); }
    } else if (action === 'resume-assessment') {
      var saved = state.resumeAssessment;
      if (!saved) return;
      var resumeIndex = saved.questions.findIndex(function (q) { return saved.answers[q.id] == null; });
      if (resumeIndex < 0) resumeIndex = Math.max(0, saved.questions.length - 1);
      state.assessment = { attemptId:saved.attemptId, targetLevel:saved.targetLevel || null, questions:saved.questions, answers:saved.answers || {}, index:resumeIndex, selected:saved.answers[saved.questions[resumeIndex].id] == null ? null : Number(saved.answers[saved.questions[resumeIndex].id]) };
      state.view = 'assessment'; renderAssessment();
    } else if (action === 'assessment-option') {
      var assessmentState = state.assessment;
      assessmentState.selected = Number(button.getAttribute('data-index'));
      var currentQuestion = assessmentState.questions[assessmentState.index];
      assessmentState.answers[currentQuestion.id] = assessmentState.selected;
      var saveAnswers = post('/api/assessment/' + encodeURIComponent(assessmentState.attemptId) + '/save', { answers:assessmentState.answers }).catch(function(){});
      if (assessmentState.index + 1 >= assessmentState.questions.length) { await saveAnswers; await submitAssessment(); return; }
      assessmentState.index++;
      var followingQuestion = assessmentState.questions[assessmentState.index];
      assessmentState.selected = assessmentState.answers[followingQuestion.id] == null ? null : Number(assessmentState.answers[followingQuestion.id]);
      renderAssessment();
    } else if (action === 'assessment-prev') {
      if (state.assessment.index > 0) {
        state.assessment.answers[state.assessment.questions[state.assessment.index].id] = state.assessment.selected;
        state.assessment.index--;
        var previous = state.assessment.questions[state.assessment.index];
        state.assessment.selected = state.assessment.answers[previous.id] == null ? null : state.assessment.answers[previous.id];
        renderAssessment();
      }
    } else if (action === 'assessment-next') {
      var a = state.assessment;
      if (a.selected == null) return;
      a.answers[a.questions[a.index].id] = a.selected;
      if (a.index + 1 >= a.questions.length) await submitAssessment();
      else {
        a.index++;
        var next = a.questions[a.index];
        a.selected = a.answers[next.id] == null ? null : a.answers[next.id];
        renderAssessment();
      }
    } else if (action === 'go-home') {
      state.assessment = null; state.view = 'home';
      await loadData().catch(function(){});
      render();
    } else if (action === 'lesson-again') {
      await openLesson(button.getAttribute('data-id'),state.lesson?.module==='business');
    } else if (action === 'open-reading') {
      var id = button.getAttribute('data-id');
      try {
        var readingResult = await api('/api/reading/' + encodeURIComponent(id));
        state.activeReading = readingResult.passage;
        state.readingAnswers = {}; state.readingFeedback = null; state.readingIndex = 0;
      } catch (_) { state.activeReading = null; }
      renderReading();
    } else if (action === 'reading-option') {
      if (!state.readingFeedback && state.activeReading) {
        var readingQuestions = state.activeReading.questions || [];
        var readingQ = readingQuestions[state.readingIndex];
        if (!readingQ) return;
        state.readingAnswers[readingQ.id] = Number(button.getAttribute('data-index'));
        if (state.readingIndex + 1 >= readingQuestions.length) {
          try { state.readingFeedback = await post('/api/reading/' + encodeURIComponent(state.activeReading.id) + '/submit', { answers:state.readingAnswers }); }
          catch (_) { alert('Не удалось проверить и сохранить ответы.'); }
        } else state.readingIndex++;
        renderReading();
      }
    } else if (action === 'reading-prev') {
      if (state.readingIndex > 0 && !state.readingFeedback) { state.readingIndex--; renderReading(); }
    } else if (action === 'reading-submit') {
      if (!state.activeReading) return;
      try {
        state.readingFeedback = await post('/api/reading/' + encodeURIComponent(state.activeReading.id) + '/submit', {
          answers:state.readingAnswers
        });
        renderReading();
      } catch (_) { alert('Не удалось проверить и сохранить ответы.'); }
    } else if (action === 'reading-reset') {
      state.readingAnswers = {}; state.readingFeedback = null; state.readingIndex = 0; renderReading();
    } else if (action === 'reading-back') {
      state.activeReading = null; renderReading();
    } else if (action === 'save-lesson-word') {
      try {
        await post('/api/vocabulary', {
          word:button.getAttribute('data-word'),
          translation:button.getAttribute('data-translation'),
          example:button.getAttribute('data-example') || ''
        });
        button.textContent = 'Добавлено';
        button.disabled = true;
      } catch (_) { alert('Не удалось добавить слово в словарь.'); }
    } else if (action === 'review-word') {
      var wordId = button.getAttribute('data-id');
      var quality = Number(button.getAttribute('data-quality'));
      await post('/api/vocabulary/' + encodeURIComponent(wordId) + '/review', { quality:quality });
      state.vocabulary = (await api('/api/vocabulary')).items || [];
      renderVocabulary();
    }
  });

  document.addEventListener('submit', async function (event) {
    if (event.target.id === 'register-form' || event.target.id === 'login-form') {
      event.preventDefault();
      var form = event.target;
      var box = document.getElementById('auth-error');
      var isRegister = form.id === 'register-form';
      var password = form.password.value;
      if (isRegister && password !== form.confirmPassword.value) {
        if (box) box.innerHTML = message('Пароли не совпадают.', 'bad');
        return;
      }
      try {
        await post(isRegister ? '/api/auth/register' : '/api/auth/login', {
          username:form.username.value.trim(), password:password
        });
        var me = await api('/api/me');
        state.profile = me.profile;
        if (state.profile && state.profile.profile_completed) await loadData().catch(function(){});
        render();
      } catch (error) {
        if (box) box.innerHTML = message(error.message || 'Не удалось выполнить запрос.', 'bad');
      }
    } else if (event.target.id === 'forgot-password-form') {
      event.preventDefault();
      var forgotForm = event.target;
      var forgotBox = document.getElementById('auth-error');
      try {
        var resetResult = await post('/api/auth/password-reset/request', { username:forgotForm.username.value.trim() });
        if (forgotBox) forgotBox.innerHTML = message(resetResult.message || 'Если аккаунт существует и Telegram привязан, инструкция отправлена.', 'good');
      } catch (error) {
        if (forgotBox) forgotBox.innerHTML = message(error.message || 'Не удалось отправить ссылку.', 'bad');
      }
    } else if (event.target.id === 'reset-password-form') {
      event.preventDefault();
      var resetForm = event.target;
      var resetBox = document.getElementById('auth-error');
      if (resetForm.newPassword.value !== resetForm.confirmPassword.value) {
        if (resetBox) resetBox.innerHTML = message('Пароли не совпадают.', 'bad');
        return;
      }
      try {
        await post('/api/auth/password-reset/complete', {
          token:state.resetToken, newPassword:resetForm.newPassword.value
        });
        state.resetToken = null;
        state.authMode = 'login';
        state.authNotice = 'Пароль изменён. Теперь войдите с новым паролем.';
        window.history.replaceState({}, '', window.location.pathname);
        renderLogin();
      } catch (error) {
        if (resetBox) resetBox.innerHTML = message(error.message || 'Ссылка недействительна или срок её действия истёк.', 'bad');
      }
    } else if (event.target.id === 'profile-form' || event.target.id === 'settings-profile-form') {
      event.preventDefault();
      var form = event.target;
      var data = {
        firstName:form.firstName.value.trim(),
        lastName:form.lastName.value.trim(),
        birthDate:form.birthDate.value,
        learningGoal:form.learningGoal ? form.learningGoal.value : undefined
      };
      var errorBox = document.getElementById(event.target.id === 'profile-form' ? 'form-error' : 'settings-goal-error');
      try {
        var saved = await post('/api/profile', data);
        state.profile = saved.profile;
        if (event.target.id === 'profile-form') {
          await loadData().catch(function(){});
          state.view = 'home';
        } else {
          await loadData().catch(function(){});
          closeAccount();
        }
        render();
      } catch (error) {
        if (errorBox) errorBox.innerHTML = message(error.message || 'Не удалось сохранить профиль.', 'bad');
      }
    } else if (event.target.id === 'settings-password-form') {
      event.preventDefault();
      var passwordForm = event.target;
      var passwordBox = document.getElementById('settings-password-error');
      if (passwordForm.newPassword.value !== passwordForm.confirmNewPassword.value) {
        if (passwordBox) passwordBox.innerHTML = message('Новые пароли не совпадают.', 'bad');
        return;
      }
      try {
        await post('/api/profile/password', {
          currentPassword:passwordForm.currentPassword.value,
          newPassword:passwordForm.newPassword.value
        });
        passwordForm.reset();
        if (passwordBox) passwordBox.innerHTML = message('Пароль изменён.', 'good');
      } catch (error) {
        if (passwordBox) passwordBox.innerHTML = message(error.message || 'Не удалось изменить пароль.', 'bad');
      }
    } else if (event.target.id === 'vocab-form') {
      event.preventDefault();
      var f = event.target;
      var box = document.getElementById('vocab-error');
      try {
        await post('/api/vocabulary', {
          word:f.word.value.trim(), translation:f.translation.value.trim(), example:f.example.value.trim()
        });
        state.vocabulary = (await api('/api/vocabulary')).items || [];
        renderVocabulary();
      } catch (error) {
        if (box) box.innerHTML = message(error.message || 'Не удалось добавить слово.', 'bad');
      }
    }
  });

  document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeAccount();}});
  document.addEventListener('click',e=>{if(!e.target.closest('.account-menu'))document.querySelector('.account-menu')?.removeAttribute('open');if(e.target.classList?.contains('account-backdrop'))closeAccount();});
  // Публичный контекст для виртуального помощника ioma.
  // Передаём только текущий раздел, CEFR-уровень и видимые действия интерфейса.
  function guideFocus(){requestAnimationFrame(()=>{var el=Array.from(root.querySelectorAll('.lesson-panel')).find(x=>x.textContent.includes('ОБЪЯСНЕНИЕ'))||root.querySelector('.lesson-panel');if(el){el.classList.add('ioma-rule-focus');el.scrollIntoView({block:'start',behavior:'auto'});}});}
  function guideMessage(){
    if(!state.profile?.profile_completed||!root.querySelector('.study-topbar'))return null;
    var name=state.profile.first_name||'ученик',l=state.lesson,d=l?.detail||{},phase=state.lessonPhase||0,fb=state.lessonFeedback,q=d.practice?.[state.lessonIndex],more=state.guideMore||0;
    var buttons=(yes,no)=>[{id:'yes',label:yes},{id:'no',label:no}];
    var example=(d.examples||[])[more%Math.max(1,(d.examples||[]).length)];
    var sample=example?'\n'+example.en+' — '+example.ru+(example.note?'\n'+example.note:''):'';
    var source=d.source?'Ориентир: '+d.source:'Источник: объяснение и примеры текущего урока English Study.';
    var explanation=(d.explanation||[])[Math.max(more-1,0)%Math.max(1,(d.explanation||[]).length)]||d.pedagogy?.idea||d.goal||'Сопоставь форму с примером в уроке.';
    if(state.view==='lesson-result'&&state.guideSummary){var x=state.guideSummary;return {key:'result:'+l.unit.id+':'+x.score,text:'Ты ответил верно на '+x.correct+' из '+x.total+' заданий ('+x.score+'%). '+(x.score>=80?'Хороший результат.':'Есть ошибки, которые нужно закрепить.')+(x.interval?' Повторение через '+x.interval+' дн.':'')+(x.nextLesson?' Пойдём дальше?':' Вернёмся к программе?'),choices:buttons(x.nextLesson?'Да, дальше':'К программе','Разобрать ещё'),mood:x.score>=80?'happy':'pointing'};}
    if(state.view==='home'){var plan=tutorPlan(state.units);if(!plan.unit)return {key:'home-empty',text:'Привет, '+name+'! Открой программу и выбери тему для изучения.',choices:[{id:'yes',label:'К программе'}]};return {key:'home:'+plan.unit.id+':'+!!plan.review+':'+!!plan.draft,text:'Привет, '+name+'! '+(plan.draft?'Мы остановились на теме «'+plan.unit.title+'». Продолжим?':plan.review?'Пора повторить «'+plan.unit.title+'». Проверим знания?':'Начнём с темы «'+plan.unit.title+'»?'),choices:buttons(plan.draft?'Да, продолжим':'Да, начнём','Нет, объясни'),mood:'happy'};}
    if(state.view!=='lesson'||!l)return {key:'view:'+state.view,text:'Я рядом. Когда откроешь урок, помогу разобраться с правилами и ошибками.',choices:[],mood:'idle'};
    var base=l.unit.id+':'+phase+':'+state.lessonIndex+':'+more;
    if(state.guideRepair&&phase<2)return {key:base+':repair',text:'Вернёмся к правилу. '+(fb&&!state.lessonHint?(!fb.correct?'Правильный вариант: '+fb.answer+'. ':'')+fb.explanation+' ':'')+explanation+sample+'\n'+source+'\nТеперь понятнее?',choices:buttons('Да, к заданию','Нет, ещё пример'),mood:'pointing'};
    if(phase<2)return {key:base,text:more?'Объясню иначе. '+explanation+sample+'\n'+source+'\nПонятно?':phase===0?'Сначала пойми смысл темы. '+(d.pedagogy?.idea||d.goal||explanation)+'\n'+sample+'\nГотов разобрать правило?':'Теперь посмотри на правило и формы слева. '+explanation+'\n'+sample+'\nПонятно?',choices:buttons('Да, дальше','Нет, объясни'),mood:'pointing'};
    if(phase===2){
      if(!fb)return {key:base+':question',text:'Задание '+(state.lessonIndex+1)+' из '+(d.practice||[]).length+'. '+(q?.kind==='cloze'?'Напиши ответ в поле задания.':'Выбери ответ в задании.')+' Я проверю его.',choices:[],mood:'idle'};
      if(!fb.correct&&state.lessonHint)return {key:base+':clue',text:'Здесь есть ошибка. Твой ответ: '+answerLabel(q,state.lessonAnswers[state.lessonIndex])+'. '+(q?.kind==='cloze'?'Проверь, кто выполняет действие и какая форма нужна по смыслу.':'Сравни смысл вариантов с правилом.')+' Хочешь увидеть объяснение в уроке?',choices:buttons('Да, покажи','Попробую сам'),mood:'pointing'};
      return {key:base+':feedback:'+!!fb.correct+':'+String(fb.retry),text:(fb.correct?'Верно! ':fb.retry===true?'Во второй попытке ты исправился. ':'Сравни свой ответ с правильным: '+fb.answer+'. ')+fb.explanation+'\nПонятно, почему?',choices:buttons('Да, дальше','Нет, объясни'),mood:fb.correct?'happy':'pointing'};
    }
    if(state.homeworkResult)return {key:base+':hw:'+state.homeworkResult.kind,text:state.homeworkResult.text,choices:buttons('Да, сохранить урок','Ещё поработаю'),mood:'pointing'};
    return {key:base+':homework',text:'Теперь примени правило самостоятельно. Напиши ответ в поле домашнего задания слева. Я могу сравнить его с образцом; свободный текст пока не оценивается нейросетью.',choices:buttons('Проверить задание','Покажи пример'),mood:'pointing'};
  }
  async function guideChoose(choice){
    if(state.lessonSaving||state.lessonSavingAnswer)return;
    var l=state.lesson,yes=choice==='yes',phase=state.lessonPhase||0;
    if(state.view==='home'){var plan=tutorPlan(state.units);if(!plan.unit){state.view='grammar';render();return;}await openLesson(plan.unit.id,false,yes&&(plan.draft?plan.draft.mode==='review':!!plan.review));if(!yes&&state.view==='lesson'){state.lessonPhase=1;state.lessonMaxPhase=Math.max(1,state.lessonMaxPhase||0);state.guideMore=1;renderLesson();guideFocus();}return;}
    if(state.view==='lesson-result'){var x=state.guideSummary;if(yes&&x?.nextLesson)await openLesson(x.nextLesson,x.business);else if(yes){state.view='home';render();}else if(l){await openLesson(l.unit.id,l.module==='business',false);if(state.view==='lesson'){state.lessonPhase=1;state.lessonMaxPhase=Math.max(1,state.lessonMaxPhase||0);state.guideMore=1;renderLesson();guideFocus();}}return;}
    if(state.view!=='lesson'||!l)return;
    if(state.guideRepair&&phase<2){if(yes){state.lessonPhase=2;state.guideRepair=null;state.guideMore=0;renderLesson();root.scrollTo(0,0);}else{state.guideMore=(state.guideMore||0)+1;renderLesson();guideFocus();}return;}
    if(phase<2){if(yes){state.lessonPhase=phase+1;state.lessonMaxPhase=Math.max(state.lessonMaxPhase||0,state.lessonPhase);state.guideMore=0;renderLesson();root.scrollTo(0,0);}else{state.lessonPhase=1;state.lessonMaxPhase=Math.max(1,state.lessonMaxPhase||0);state.guideMore=(state.guideMore||0)+1;renderLesson();guideFocus();}return;}
    if(phase===2&&state.lessonFeedback){if(state.lessonHint){if(yes){state.lessonHint=false;state.guideRepair=true;state.lessonPhase=1;state.guideMore=1;renderLesson();guideFocus();}else{root.querySelector('#tutor-retry')?.focus();}return;}if(yes){root.querySelector('[data-action="lesson-next"]')?.click();}else{state.guideRepair=true;state.lessonPhase=1;state.guideMore=1;renderLesson();guideFocus();}return;}
    if(phase===3){var draft=(state.businessDrafts||{})[l.unit.id]||'',model=l.detail.modelAnswer||'';if(state.homeworkResult){if(yes)await finishLesson();else{state.homeworkResult=null;renderLesson();root.querySelector('#business-draft')?.focus();}return;}if(!yes){state.homeworkResult={kind:'example',text:model?'Вот пример ответа: '+model+'\nСравни структуру и напиши свой вариант.':'Используй примеры и правило текущего урока, затем составь свой вариант.'};renderLesson();return;}if(!draft.trim()){root.querySelector('#business-draft')?.focus();return;}var exact=model&&normalAnswer(draft)===normalAnswer(model);state.homeworkResult={kind:exact?'match':'compare',text:exact?'Твой текст совпадает с образцом. Это корректный образец, но не доказательство самостоятельного владения темой.':'Твой текст находится в черновике на этом устройстве. '+(model?'Образец: '+model+'\n':'')+'Сравни грамматику и смысл. Без отдельной проверки ИИ я не могу подтвердить корректность свободного ответа.'};renderLesson();}
  }
  window.EnglishStudyAssistant = {
    guideMessage:guideMessage,
    dailyGreeting:function(){if(state.view!=='home'||!state.profile||!state.tutor)return null;var plan=tutorPlan(state.units);if(!plan.unit)return null;return {key:plan.unit.id+':'+(plan.draft?.id||plan.review)+':'+new Date().toISOString().slice(0,10),text:'Привет, '+(state.profile.first_name||'ученик')+'! '+(plan.draft?'Мы остановились на теме «'+plan.unit.title+'». Продолжим?':plan.review?'Сегодня повторим «'+plan.unit.title+'». Готов?':'Начнём с темы «'+plan.unit.title+'»?'),topic:plan.unit.title};},
    getContext: function () {
      var buttons = Array.prototype.slice.call(document.querySelectorAll('button[id^="btn-"][data-action], a[id^="btn-"][data-action]'))
        .filter(function (el) {
          var rect = el.getBoundingClientRect();
          return !el.disabled && rect.width > 0 && rect.height > 0;
        })
        .map(function (el) {
          return {
            id: el.id,
            label: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80),
            action: el.getAttribute('data-action') || '',
            view: el.getAttribute('data-view') || ''
          };
        });
      return {
        view: state.view || 'home',
        level: state.profile && state.profile.level ? state.profile.level : null,
        learningGoal: state.profile && state.profile.learning_goal ? state.profile.learning_goal : null,
        lessonTitle: state.lesson && state.lesson.unit ? state.lesson.unit.title : null,
        availableButtons: buttons
      };
    }
  };

  installWordTranslator();
  init();
})();