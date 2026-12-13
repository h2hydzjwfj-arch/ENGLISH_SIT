(function () {
  'use strict';
  if (window.__englishStudyIoma) return;
  window.__englishStudyIoma = true;

  var history = [];
  var pendingTargetId = null;
  var busy = false;
  var hideReturnTimer = null;
  var widget, toggle, panel, messages, input, sendButton, avatarStage, avatarCaption, avatarImage;
  var lastView = null;
  var avatar3DPromise = null;

  var TARGETS = {
    home: 'btn-home',
    grammar: 'btn-grammar',
    vocabulary: 'btn-vocabulary',
    reading: 'btn-reading',
    assessment: 'btn-assessment',
    business: 'btn-business',
    settings: 'btn-settings'
  };

  function context() {
    if (window.EnglishStudyAssistant && typeof window.EnglishStudyAssistant.getContext === 'function') {
      return window.EnglishStudyAssistant.getContext();
    }
    return { view: 'home', level: null, availableButtons: [] };
  }

  function addMessage(role, text) {
    var item = document.createElement('div');
    item.className = 'ioma-message ioma-message-' + role;
    item.textContent = text;
    messages.appendChild(item);
    messages.scrollTop = messages.scrollHeight;
    if (role === 'assistant') {
      setAvatarState('speaking');
      window.setTimeout(function () {
        if (avatarStage && avatarStage.getAttribute('data-state') === 'speaking') setAvatarState('idle');
      }, 1700);
    }
    return item;
  }

  function setCaption(text) {
    if (avatarCaption) avatarCaption.textContent = text || '';
  }

  function setAvatarState(name) {
    if (!avatarStage) return;
    avatarStage.setAttribute('data-state', name || 'idle');
    if (window.Ioma3D) window.Ioma3D.setState(name || 'idle');
    avatarStage.setAttribute('aria-label', {
      idle: 'ioma отдыхает',
      thinking: 'ioma думает',
      attentive: 'ioma внимательно слушает',
      speaking: 'ioma отвечает',
      happy: 'ioma радуется',
      pointing: 'ioma показывает нужный раздел'
    }[name] || 'Персонаж ioma');
  }

  function openPanel() {
    panel.hidden = false;
    widget.classList.add('is-open');
    toggle.setAttribute('aria-expanded', 'true');
    if (window.Ioma3D) {
      window.Ioma3D.setVisible(true);
      if (!avatar3DPromise) {
        avatar3DPromise = window.Ioma3D.mount(widget.querySelector('.ioma-avatar-canvas'));
        avatar3DPromise.then(function () {
          avatarStage.classList.add('is-3d-ready');
          window.Ioma3D.setState(avatarStage.getAttribute('data-state') || 'idle');
          window.Ioma3D.setVisible(widget.classList.contains('is-open'));
          if (widget.classList.contains('is-open')) window.Ioma3D.gesture('Wave');
        }).catch(function (error) {
          console.warn('[ioma] 3D rendering unavailable, using accessible 2D character.', error);
        });
      }
    }
    setTimeout(function () { if (input) input.focus(); }, 220);
  }

  function closePanel() {
    returnAvatarToIdle();
    if (window.Ioma3D) window.Ioma3D.setVisible(false);
    widget.classList.remove('is-open');
    toggle.setAttribute('aria-expanded', 'false');
    window.clearTimeout(hideReturnTimer);
    hideReturnTimer = window.setTimeout(function () {
      if (!widget.classList.contains('is-open')) panel.hidden = true;
    }, 900);
  }

  function targetElement(targetId) {
    var allowed = Object.keys(TARGETS).map(function (key) { return TARGETS[key]; });
    if (allowed.indexOf(targetId) === -1) return null;
    var el = document.getElementById(targetId);
    if (!el || !el.matches('button[data-action="nav"][data-view]') || el.disabled) return null;
    return el;
  }

  function moveAvatarToElement(targetId, caption) {
    var target = targetElement(targetId);
    if (!target || !avatarStage) return false;
    openPanel();
    setCaption(caption || 'Вот нужный раздел.');
    setAvatarState('pointing');

    function place() {
      var rect = target.getBoundingClientRect();
      var width = avatarStage.offsetWidth || 132;
      var height = avatarStage.offsetHeight || 350;
      var left = rect.left + rect.width / 2 - width / 2;
      var top = rect.top - height - 14;
      if (top < 12) top = rect.bottom + 14;
      left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
      top = Math.max(8, Math.min(top, window.innerHeight - height - 8));

      avatarStage.classList.add('is-floating', 'is-pointing');
      avatarStage.style.left = left + 'px';
      avatarStage.style.top = top + 'px';
      avatarStage.style.right = 'auto';
      avatarStage.style.bottom = 'auto';
      window.clearTimeout(hideReturnTimer);
      hideReturnTimer = window.setTimeout(returnAvatarToIdle, 6500);
    }

    var rect = target.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(place, 450);
    } else {
      place();
    }
    return true;
  }

  function returnAvatarToIdle() {
    if (!avatarStage || !avatarStage.classList.contains('is-floating')) {
      setAvatarState('idle');
      pendingTargetId = null;
      return;
    }
    var slot = widget.querySelector('.ioma-avatar-slot');
    if (!slot) return;
    var rect = slot.getBoundingClientRect();
    avatarStage.classList.remove('is-pointing');
    avatarStage.classList.add('is-returning');
    avatarStage.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - avatarStage.offsetWidth - 8)) + 'px';
    avatarStage.style.top = Math.max(8, Math.min(rect.top, window.innerHeight - avatarStage.offsetHeight - 8)) + 'px';
    setAvatarState('idle');
    pendingTargetId = null;
    window.setTimeout(function () {
      avatarStage.classList.remove('is-floating', 'is-returning');
      avatarStage.style.left = '';
      avatarStage.style.top = '';
      avatarStage.style.right = '';
      avatarStage.style.bottom = '';
    }, 900);
  }

  function localNavigationReply(message, current) {
    var value = String(message || '').toLowerCase();
    var key = null;
    if (/диагностик|пройти тест|проверить уровень|определить уровень|assessment/.test(value)) key = 'assessment';
    else if (/грамматик|grammar|урок/.test(value)) key = 'grammar';
    else if (/словар|лексик|слова|vocabulary/.test(value)) key = 'vocabulary';
    else if (/чтен|reading|текст/.test(value)) key = 'reading';
    else if (/business|делов|переговор|бизнес/.test(value)) key = 'business';
    else if (/настройк|профил|settings/.test(value)) key = 'settings';
    else if (/главн|обзор|домой|home/.test(value)) key = 'home';

    if (!key) return null;
    var targetId = TARGETS[key];
    var available = (current.availableButtons || []).some(function (item) { return item.id === targetId; });
    if (!available) {
      return {
        reply: 'Сейчас нужная кнопка не отображается на этой странице. Вернись в обзор — оттуда я покажу нужный раздел.',
        targetId: TARGETS.home,
        caption: 'Вернёмся к обзору.'
      };
    }
    var titles = {
      home: 'обзор обучения', grammar: 'раздел грамматики', vocabulary: 'личный словарь',
      reading: 'раздел чтения', assessment: 'диагностика уровня',
      business: 'Business English', settings: 'настройки профиля'
    };
    if (current.view === key) {
      return { reply: 'Ты уже находишься в разделе «' + titles[key] + '». Можешь продолжать здесь.', targetId: '', caption: '' };
    }
    return {
      reply: 'Чтобы открыть «' + titles[key] + '», нажми на кнопку, рядом с которой я остановился. Я могу перейти туда за тебя только после твоего подтверждения.',
      targetId: targetId,
      caption: 'Нужный раздел — здесь.'
    };
  }

  function confirmPendingAction(message) {
    if (!pendingTargetId) return false;
    var value = String(message || '').trim().toLowerCase();
    if (!/^(да|давай|подтверждаю|нажми|открой|перейди|кликни|yes|go ahead)(\b|[,!. ]|$)/i.test(value)) return false;
    var target = targetElement(pendingTargetId);
    var targetId = pendingTargetId;
    pendingTargetId = null;
    if (!target) {
      addMessage('assistant', 'Кнопка уже изменилась или исчезла. Покажу её заново.');
      return true;
    }
    addMessage('assistant', 'Хорошо, открываю нужный раздел.');
    returnAvatarToIdle();
    setTimeout(function () {
      var freshTarget = targetElement(targetId);
      if (freshTarget) freshTarget.click();
    }, 320);
    return true;
  }

  async function askAssistant(text) {
    var current = context();
    var local = localNavigationReply(text, current);
    if (local) {
      addMessage('assistant', local.reply);
      if (local.targetId) {
        pendingTargetId = local.targetId;
        moveAvatarToElement(local.targetId, local.caption);
      } else {
        pendingTargetId = null;
        setCaption(local.caption);
        setAvatarState('happy');
        setTimeout(function () { if (avatarStage.getAttribute('data-state') === 'happy') setAvatarState('idle'); }, 1800);
      }
      return;
    }

    try {
      var response = await fetch('/api/assistant/chat', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          context: current,
          history: history.slice(-8)
        })
      });
      var data = await response.json().catch(function () { return {}; });
      if (!response.ok || !data.ok) {
        if (data.error === 'assistant_ai_not_configured') {
          addMessage('assistant', 'Я уже встроен в сайт и понимаю, где ты находишься. Для свободных ответов на любые вопросы нужно подключить ключ OpenAI API в настройках сервера. Сейчас я могу показать основные разделы и помочь с навигацией.');
        } else {
          addMessage('assistant', 'Не получилось связаться с AI-моделью. Попробуй ещё раз немного позже.');
        }
        return;
      }
      var reply = String(data.reply || 'Давай разберёмся вместе.');
      addMessage('assistant', reply);
      history.push({ role: 'user', content: text }, { role: 'assistant', content: reply });
      if (data.action && data.action.type === 'point' && data.action.targetId) {
        pendingTargetId = data.action.targetId;
        moveAvatarToElement(data.action.targetId, data.action.caption || 'Посмотри сюда.');
      } else {
        pendingTargetId = null;
        setCaption(reply);
        setAvatarState('speaking');
        setTimeout(function () { if (avatarStage.getAttribute('data-state') === 'speaking') setAvatarState('idle'); }, 2200);
      }
    } catch (_) {
      addMessage('assistant', 'Сейчас не удалось установить связь с сервером. Проверь интернет-соединение и попробуй ещё раз.');
    }
  }

  function submitMessage(event) {
    event.preventDefault();
    if (busy) return;
    var text = String(input.value || '').trim();
    if (!text) return;
    input.value = '';
    addMessage('user', text);

    if (confirmPendingAction(text)) return;
    busy = true;
    sendButton.disabled = true;
    setAvatarState('thinking');
    setCaption('Сейчас разберусь…');
    askAssistant(text).finally(function () {
      busy = false;
      sendButton.disabled = false;
      input.focus();
    });
  }

  function build() {
    widget = document.createElement('div');
    widget.className = 'ioma-assistant-widget';
    widget.id = 'ioma-assistant-widget';
    widget.innerHTML =
      '<button class="ioma-assistant-toggle" type="button" aria-label="Открыть помощника ioma" aria-expanded="false">' +
        '<img src="/ioma-avatar.svg" alt="" draggable="false">' +
        '<span class="ioma-assistant-online"></span>' +
      '</button>' +
      '<section class="ioma-assistant-panel" aria-label="AI-помощник ioma" hidden>' +
        '<header class="ioma-assistant-header">' +
          '<div><p class="ioma-assistant-eyebrow">ENGLISH STUDY</p><h2>ioma</h2><span>Твой персональный помощник</span></div>' +
          '<button class="ioma-assistant-close" type="button" aria-label="Свернуть помощника">×</button>' +
        '</header>' +
        '<div class="ioma-assistant-body">' +
          '<div class="ioma-avatar-slot">' +
            '<div class="ioma-avatar-stage" data-state="idle">' +
              '<div class="ioma-avatar-canvas" aria-hidden="true"></div>' +
              '<img class="ioma-avatar-image" src="/ioma-avatar.svg" alt="Персонаж ioma" draggable="false">' +
              '<div class="ioma-avatar-caption" aria-live="polite">Я рядом, когда понадобится помощь.</div>' +
            '</div>' +
          '</div>' +
          '<div class="ioma-chat-column">' +
            '<div class="ioma-assistant-messages" role="log" aria-live="polite"></div>' +
            '<form class="ioma-assistant-form">' +
              '<input class="ioma-assistant-input" type="text" maxlength="500" autocomplete="off" placeholder="Спроси ioma…" aria-label="Сообщение помощнику">' +
              '<button class="ioma-assistant-send" type="submit" aria-label="Отправить сообщение">↑</button>' +
            '</form>' +
            '<p class="ioma-assistant-hint">Голосовой диалог станет доступен после подключения озвучки.</p>' +
          '</div>' +
        '</div>' +
      '</section>';
    document.body.appendChild(widget);
    toggle = widget.querySelector('.ioma-assistant-toggle');
    panel = widget.querySelector('.ioma-assistant-panel');
    messages = widget.querySelector('.ioma-assistant-messages');
    input = widget.querySelector('.ioma-assistant-input');
    sendButton = widget.querySelector('.ioma-assistant-send');
    avatarStage = widget.querySelector('.ioma-avatar-stage');
    avatarCaption = widget.querySelector('.ioma-avatar-caption');
    avatarImage = widget.querySelector('.ioma-avatar-image');

    toggle.addEventListener('click', function () {
      if (widget.classList.contains('is-open')) closePanel();
      else openPanel();
    });
    widget.querySelector('.ioma-assistant-close').addEventListener('click', closePanel);
    widget.querySelector('.ioma-assistant-form').addEventListener('submit', submitMessage);
    input.addEventListener('focus', function () {
      if (!busy && !avatarStage.classList.contains('is-pointing')) setAvatarState('attentive');
    });
    input.addEventListener('blur', function () {
      if (!busy && avatarStage.getAttribute('data-state') === 'attentive') setAvatarState('idle');
    });
    addMessage('assistant', 'Привет! Я ioma. Могу подсказать, что делать на сайте, объяснить учебный материал и показать нужный раздел.');
  }

  function observePageChanges() {
    var appRoot = document.getElementById('app');
    if (!appRoot || !window.MutationObserver) return;
    var observer = new MutationObserver(function () {
      var currentView = context().view;
      if (lastView !== null && currentView !== lastView) returnAvatarToIdle();
      lastView = currentView;
    });
    observer.observe(appRoot, { childList: true, subtree: true });
    lastView = context().view;
  }

  window.moveAvatarToElement = moveAvatarToElement;
  window.returnAvatarToIdle = returnAvatarToIdle;
  window.addEventListener('pagehide', returnAvatarToIdle);

  function init() {
    if (!document.getElementById('ioma-assistant-widget')) {
      build();
      observePageChanges();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();