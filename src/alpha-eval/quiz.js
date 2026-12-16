import { isAlphaWorkPage, LABELS } from './core.js';

const DESCRIPTIONS = [
  'Сравни запись с текстом Spoken Form. Да — фраза прочитана правильно. Нет — есть ошибки, пропуски или лишние слова.',
  'Сравни Spoken Form с Written Form и учти Preamble. Да — это обычный, корректный способ прочитать запись в данном контексте. Нет — форма неправильная или неестественная.',
  'Оцени смысл всего предложения с учётом Preamble. Да — ситуация понятна и правдоподобна. Нет — предложение бессмысленно, противоречиво или нереалистично.',
  'Оцени звучание: интонацию, ритм, паузы и артефакты. Да — речь звучит роботизированно или искусственно. Нет — звучит естественно. Здесь «Да» означает наличие проблемы.'
];
const TITLES = {
  waiting: 'Ожидаю задание',
  starting: 'Готовлю запись с начала',
  loading: 'Загружается аудио',
  listening: 'Прослушай запись',
  answering: 'Сохраняю ответ',
  submitting: 'Отправляю задание',
  next: 'Ожидаю следующее задание',
  error: 'Нужна проверка',
  blocked: 'Повторная отправка остановлена'
};
const SUPPORT = 'button[title^="Copy support ID:"]';
const SUBMITTED = 'babel-eval-quiz-v2:submitted';
const submittedKey = (taskId) => `babel-eval-submitted-task:${taskId}`;
const clean = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
const readStored = (key) => {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
};
const store = (key, value) => {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    /* Duplicate protection also lives in memory. */
  }
};
const disabled = (node) => node.matches(':disabled, [aria-disabled="true"]');

// Validate the full native form before marking it or mounting any controls.
function findView() {
  let view = null;
  for (const fieldset of document.querySelectorAll('section > div > fieldset')) {
    const labels = new Map();
    for (const p of fieldset.querySelectorAll('p')) labels.set(clean(p.textContent), p);
    if (!LABELS.every((label) => labels.has(label))) continue;
    const cards = [];
    for (const label of LABELS) {
      const card = labels.get(label).parentElement?.parentElement?.parentElement;
      const inputs = card?.querySelectorAll('input[type="radio"]');
      if (inputs?.length !== 2) break;
      const choices = {};
      for (const input of inputs) {
        const name = clean((input.closest('label') || input.parentElement).textContent).toLowerCase();
        if (name === 'yes' || name === 'no') choices[name] = input;
      }
      if (!choices.yes || !choices.no || cards.some((previous) => previous.yes === choices.yes)) break;
      cards.push(choices);
    }
    if (cards.length !== LABELS.length) continue;
    const wrapper = fieldset.parentElement;
    const section = wrapper.parentElement;
    const source = section.previousElementSibling;
    if (source?.tagName !== 'DIV') continue;
    const textBlocks = new Map();
    for (const span of source.querySelectorAll('span')) {
      const label = clean(span.textContent).toLowerCase();
      if (label === 'preamble' || label === 'spoken form' || label === 'written form')
        textBlocks.set(label, span.parentElement);
    }
    const texts = ['preamble', 'spoken form', 'written form'].map((label) => textBlocks.get(label));
    if (texts.some((block) => !block)) continue;
    const support = document.querySelector(SUPPORT);
    const taskId = support?.title.slice('Copy support ID:'.length).trim();
    if (!taskId) continue;
    let submit = null;
    for (const button of section.querySelectorAll('button')) {
      if (clean(button.textContent) !== 'Submit' || button.closest('#babel-eval-panel')) continue;
      if (submit) {
        submit = null;
        break;
      }
      submit = button;
    }
    const last = section.querySelector(':scope > div:last-child');
    const actions = submit && last !== wrapper && last?.contains(submit) ? last : null;
    const actionMarkers = new Map();
    if (actions) {
      for (const button of actions.querySelectorAll('button')) {
        const label = clean(button.textContent);
        if (button !== submit && label !== 'Skip') continue;
        let child = button;
        while (child.parentElement !== actions) child = child.parentElement;
        // The shortcut must never resolve to a different button in a shared wrapper.
        actionMarkers.set(child.querySelectorAll('button').length > 1 ? button : child, label.toLowerCase());
      }
    }
    if (view) return null;
    const key = JSON.stringify([taskId, ...texts.map((block) => clean(block.textContent))]);
    view = {
      key,
      taskId,
      support,
      source,
      section,
      wrapper,
      fieldset,
      cards,
      texts,
      actions,
      actionMarkers,
      submit,
      layout: section.parentElement
    };
  }
  return view;
}

function player(source) {
  return {
    seek: source.querySelector('input[aria-label="Seek Audio"]'),
    play: source.querySelector('button[aria-label="Play Audio"]'),
    pause: source.querySelector('button[aria-label="Pause Audio"]'),
    loading:
      Boolean(source.querySelector('[aria-busy="true"]')) ||
      /Loading audio|Загрузка аудио/i.test(source.textContent)
  };
}

/** Mount a single toolbar for the dashboard; its DOM node is shared with the D1 caller. */
export function mountQuiz(modes) {
  const root = document.createElement('div');
  root.id = 'babel-eval-panel';
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Babel Eval modes');
  root.innerHTML = `
    <div class="bha-toolbar">
      <button type="button" class="bha-toggle" aria-pressed="false">Quiz Mode</button>
      <button type="button" class="bha-semi" aria-pressed="false">Semi-Auto</button>
      <button type="button" class="bha-auto" aria-pressed="false">Auto</button>
      <button type="button" class="bha-settings" title="Настройки" aria-label="Настройки">
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m9 3-.7 2.2-2 .9L4 5.6 2 9l1.6 1.7v2.6L2 15l2 3.4 2.3-.5 2 .9L9 21h4l.7-2.2 2-.9 2.3.5 2-3.4-1.6-1.7v-2.6L20 9l-2-3.4-2.3.5-2-.9L13 3z"/><circle cx="11" cy="12" r="3"/></svg>
      </button>
      <span class="bha-status" role="status" aria-live="polite"></span>
    </div>
    <div class="bed-d1" hidden>
      <p class="bed-status" role="status" aria-live="polite"></p>
      <ol class="bed-choices" hidden></ol>
    </div>
    <div class="bha-content" hidden>
      <div class="bha-step"></div>
      <h2 class="bha-title"></h2>
      <p class="bha-description"></p>
      <div class="bha-progress" hidden><div></div></div>
      <div class="bha-options" hidden>
        <button type="button" data-answer="yes" aria-pressed="false"><kbd>1</kbd> Да / Yes</button>
        <button type="button" data-answer="no" aria-pressed="false"><kbd>2</kbd> Нет / No</button>
      </div>
      <div class="bha-answers"></div>
      <div class="bha-bottom">
        <button type="button" class="bha-previous">Предыдущий вопрос · 3</button>
        <button type="button" class="bha-replay">Повторить запись · R</button>
        <span>Esc — выключить</span>
      </div>
    </div>`;
  const ui = Object.fromEntries(
    [
      'toggle',
      'status',
      'content',
      'step',
      'title',
      'description',
      'progress',
      'options',
      'answers',
      'previous',
      'replay'
    ].map((name) => [name, root.querySelector(`.bha-${name}`)])
  );
  const options = ui.options.querySelectorAll('button');
  const held = new Set();
  const marks = [];
  const submittedIds = new Set();
  const legacySubmission = readStored(SUBMITTED);
  const navigation = window.navigation;
  let pageVisible = true;
  let onWorkPage = false;
  let view = null;
  let active = false;
  let phase = 'off';
  let task = null;
  let candidateKey = null;
  let candidateSince = 0;
  let index = 0;
  const answers = LABELS.map(() => null);
  let message = '';
  let progress = 0;
  let timer;

  function mark(element, name, value = '') {
    if (!element) return;
    marks.push([element, name]);
    element.setAttribute(name, value);
  }

  function clearMarks() {
    for (const [element, name] of marks) element.removeAttribute(name);
    marks.length = 0;
  }

  function positionRoot() {
    if (view) {
      // The mandatory-listen overlay belongs to the fieldset wrapper, not this toolbar.
      if (root.parentElement !== view.section || root.nextElementSibling !== view.wrapper)
        view.section.insertBefore(root, view.wrapper);
    } else if (active) {
      if (root.parentElement !== document.body) document.body.append(root);
    } else {
      root.remove();
    }
    root.classList.toggle('bha-floating', active && !view);
  }

  function refreshView() {
    const previousKey = view?.key;
    const next = findView();
    clearMarks();
    view = next;
    if (view) {
      mark(view.layout.closest('.max-w-6xl'), 'data-bha-width');
      mark(view.layout, 'data-bha-layout');
      mark(view.section, 'data-bha-section');
      mark(view.source, 'data-bha-source');
      mark(view.fieldset, 'data-bha-questions');
      for (const block of view.texts) mark(block, 'data-bha-source-text');
      mark(view.actions, 'data-be-actions');
      for (const [element, action] of view.actionMarkers) mark(element, 'data-be-action', action);
    }
    positionRoot();
    if (active && previousKey !== view?.key) tick();
  }

  function canGoBack() {
    return active && task && ((['question', 'answering'].includes(phase) && index > 0) || phase === 'submitting');
  }

  function render() {
    root.dataset.phase = phase;
    ui.toggle.setAttribute('aria-pressed', String(active));
    ui.content.hidden = !active;
    ui.options.hidden = !active || phase !== 'question';
    ui.progress.hidden = phase !== 'listening';
    ui.progress.firstElementChild.style.width = `${progress}%`;
    ui.replay.disabled = !task || ['answering', 'submitting', 'next', 'waiting', 'blocked'].includes(phase);
    ui.previous.disabled = !canGoBack();
    for (const button of options)
      button.setAttribute('aria-pressed', String(answers[index] === (button.dataset.answer === 'yes')));
    ui.answers.textContent = answers.some((answer) => answer !== null)
      ? answers.map((answer, i) => `${i + 1}: ${answer === null ? '—' : answer ? 'Yes' : 'No'}`).join('   ·   ')
      : '';
    if (!active) {
      ui.status.textContent = message;
    } else if (phase === 'question') {
      ui.status.textContent = '1 — Да · 2 — Нет · 3 — Назад';
      ui.step.textContent = `Вопрос ${index + 1} из ${LABELS.length}`;
      ui.title.textContent = LABELS[index];
      ui.description.textContent = DESCRIPTIONS[index];
    } else {
      ui.status.textContent = phase === 'listening' ? `Аудио · ${progress}%` : TITLES[phase];
      ui.step.textContent = ['listening', 'starting', 'loading'].includes(phase) ? 'Сначала аудио' : 'Quiz Mode';
      ui.title.textContent = TITLES[phase];
      ui.description.textContent =
        message ||
        (phase === 'listening' ? 'Тексты остаются слева. Первый вопрос появится после окончания записи.' : '');
    }
  }

  function show(nextPhase, text = '', percent = progress) {
    if (phase === nextPhase && message === text && progress === percent) return;
    phase = nextPhase;
    message = text;
    progress = percent;
    render();
  }

  function stop(pauseAudio = true) {
    if (!active) return;
    active = false;
    clearInterval(timer);
    document.documentElement.removeAttribute('data-bha-active');
    held.clear();
    if (pauseAudio && task && view?.key === task.key && view.source.isConnected && isAlphaWorkPage()) {
      view.source.querySelector('button[aria-label="Pause Audio"]')?.click();
    }
    task = null;
    candidateKey = null;
    index = 0;
    answers.fill(null);
    positionRoot();
    show('off', '', 0);
    modes.finish('quiz');
  }

  function leave() {
    clearMarks();
    view = null;
    stop(false);
    root.remove();
  }

  function updateRoute() {
    const next = pageVisible && isAlphaWorkPage();
    if (next === onWorkPage) return;
    onWorkPage = next;
    observer.disconnect();
    if (next) {
      observer.observe(document.documentElement, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['title']
      });
      refreshView();
    } else {
      leave();
    }
  }

  const observer = new MutationObserver((records) => {
    if (!isAlphaWorkPage()) {
      updateRoute();
      return;
    }
    // While mounted, audio updates must not rediscover the questions and source every frame.
    if (
      view &&
      root.parentElement === view.section &&
      view.fieldset.isConnected &&
      view.source.isConnected &&
      view.support.isConnected &&
      !records.some(
        ({ target }) =>
          !root.contains(target) &&
          (target === view.support ||
            target === view.layout ||
            view.section.contains(target) ||
            view.texts.some((block) => block.contains(target)) ||
            (view.source.contains(target) && view.texts.some((block) => !view.source.contains(block))))
      )
    )
      return;
    refreshView();
  });

  function isCurrent() {
    return active && isAlphaWorkPage() && view?.key === task?.key && !!view?.fieldset.isConnected;
  }

  function wasSubmitted(current) {
    return (
      current.key === legacySubmission ||
      submittedIds.has(current.taskId) ||
      readStored(submittedKey(current.taskId))
    );
  }

  function begin(replay = false) {
    if (!replay) {
      index = 0;
      answers.fill(null);
    }
    task = { key: view.key, startedAt: Date.now(), playAt: 0, playAttempts: 0 };
    phase = 'waiting';
    if (wasSubmitted(view)) {
      show(
        'blocked',
        'Для этого задания Submit уже был нажат. Проверь результат на странице; повторной автоматической отправки не будет.',
        0
      );
      return;
    }
    show('starting', '', 0);
    view.source.querySelector('button[aria-label="Pause Audio"]')?.click();
    if (isCurrent()) advanceAudio();
  }

  function advanceAudio() {
    const { seek, play, pause, loading } = player(view.source);
    const now = Date.now();
    const duration = Number(seek?.max);
    const current = Number(seek?.value);
    if (phase === 'starting' || phase === 'loading') {
      // Play loads on demand; Seek stays disabled until the first full listen.
      const startTimeout = Math.max(90000, (duration || 0) * 5000 + 30000);
      if (now - task.startedAt > startTimeout) {
        show(
          'error',
          'Аудио не начало воспроизводиться. Проверь загрузку или ошибку плеера и нажми «Повторить запись».'
        );
        return;
      }
      if (!Number.isFinite(duration) || duration <= 0) {
        show(phase, 'Жду появления дорожки и её длительности.');
        return;
      }
      if (task.playAttempts) {
        if (pause) task.sawPlaying = true;
        if (current > 0.02) task.sawProgress = true;
        if (task.sawPlaying && task.sawProgress && !loading) {
          show('listening');
          return;
        }
        show(
          'loading',
          loading
            ? 'Плеер загружает запись. Жду фактического начала воспроизведения.'
            : 'Жду, пока плеер начнёт воспроизведение.'
        );
        // Never toggle Pause/Play while the site is loading or preparing playback.
        if (
          play &&
          !disabled(play) &&
          !loading &&
          !task.sawProgress &&
          now - task.playAt > 2500 &&
          task.playAttempts < 3
        ) {
          task.playAt = now;
          task.playAttempts++;
          play.click();
        }
        return;
      }
      if (task.finishingLocked || (seek.disabled && current > 0.02)) {
        // Complete the locked first listen normally before asking the player to rewind.
        if (seek.disabled) {
          task.finishingLocked = true;
          show('starting', 'Пока перемотка заблокирована. Завершаю текущий проход, затем запущу запись с начала.');
          if (play && !disabled(play) && !loading && now - task.playAt > 2500) {
            task.playAt = now;
            play.click();
          }
          return;
        }
        task.finishingLocked = false;
        if (pause) {
          pause.click();
          return;
        }
      }
      if (loading || pause || !play || disabled(play)) {
        show('starting', 'Жду готовности плеера.');
        return;
      }
      if (task.zeroAt === undefined) {
        task.zeroAt = now;
        if (!seek.disabled) {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          setter.call(seek, String(Number(seek.min) || 0));
          seek.dispatchEvent(new Event('input', { bubbles: true }));
          if (isCurrent() && seek.isConnected) seek.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return;
      }
      // Confirm the reset in the rendered player rather than estimating playback time.
      if (current > 0.02) {
        if (now - task.zeroAt > 2000)
          show('error', 'Плеер не вернулся к началу. Перемести дорожку в начало и нажми «Повторить запись».');
        return;
      }
      if (now - task.zeroAt < 200) return;
      task.playAt = now;
      task.playAttempts = 1;
      show('loading', 'Запускаю запись. Если аудио ещё загружается, дождусь начала воспроизведения.');
      play.click();
      return;
    }
    if (!Number.isFinite(duration) || duration <= 0) return;
    const percent = Math.max(0, Math.min(100, Math.floor((current / duration) * 100)));
    if (!loading && !view.fieldset.disabled && play && current >= duration - 0.04) {
      show('question', '', percent);
    } else {
      show(
        'listening',
        loading
          ? 'Аудио загружается; жду продолжения.'
          : play
            ? 'Запись на паузе. Продолжи её плеером слева или нажми R для повтора.'
            : '',
        percent
      );
    }
  }

  function choose(yes) {
    if (phase !== 'question' || !isCurrent()) return;
    const choice = view.cards[index][yes ? 'yes' : 'no'];
    if (view.fieldset.disabled || disabled(choice)) {
      show('error', 'Ответы на странице пока заблокированы. Дождись полной загрузки и повтори запись.');
      return;
    }
    task.pendingAnswer = yes;
    task.answerDeadline = Date.now() + 1800;
    show('answering');
    choice.click();
  }

  function confirmAnswer(now) {
    const yes = task.pendingAnswer;
    if (!view.cards[index][yes ? 'yes' : 'no'].checked) {
      if (now >= task.answerDeadline)
        show('error', 'Сайт не подтвердил выбор ответа. Режим остановлен до проверки; ответы не отправлены.');
      return;
    }
    answers[index] = yes;
    if (index + 1 < LABELS.length) {
      index++;
      show('question');
    } else {
      task.submitReadyAt = now + 350;
      task.submitDeadline = now + 8000;
      show(
        'submitting',
        'Все четыре ответа получены. 3 — вернуться к последнему вопросу, Esc — остановить отправку.'
      );
    }
  }

  function advanceSubmit(now) {
    if (now < task.submitReadyAt) return;
    if (!answers.every((answer, i) => answer !== null && view.cards[i][answer ? 'yes' : 'no'].checked)) {
      show(
        'error',
        'Выбранные на странице ответы изменились. Проверь их вручную; автоматическая отправка остановлена.'
      );
      return;
    }
    if (view.fieldset.disabled || !view.submit || disabled(view.submit)) {
      if (now > task.submitDeadline)
        show('error', 'Submit остаётся недоступным. Проверь сообщение сайта и отправь задание вручную.');
      return;
    }
    if (wasSubmitted(view)) {
      show('blocked', 'Для этого задания отправка уже была запущена. Проверь результат вручную.');
      return;
    }
    // Record before clicking: never click again if the task remains after submission.
    submittedIds.add(view.taskId);
    store(submittedKey(view.taskId), '1');
    store(SUBMITTED, view.key);
    task.submittedAt = now;
    show('next', 'Submit нажат один раз. Жду появления нового задания.');
    view.submit.click();
  }

  function tick() {
    if (!active) return;
    if (!isAlphaWorkPage()) {
      updateRoute();
      return;
    }
    try {
      const now = Date.now();
      if (!view) {
        candidateKey = null;
        if (phase === 'next') {
          if (now - task.submittedAt > 30000)
            show('next', 'Новое задание ещё не появилось. Жду; старое повторно не отправляется.');
        } else {
          task = null;
          answers.fill(null);
          show('waiting', '', 0);
        }
        return;
      }
      if (view.key !== task?.key) {
        if (candidateKey !== view.key) {
          candidateKey = view.key;
          candidateSince = now;
          task = null;
          answers.fill(null);
          show('waiting', 'Загружается следующее задание…', 0);
        } else if (now - candidateSince >= 300) {
          begin();
        }
        return;
      }
      if (phase === 'starting' || phase === 'loading' || phase === 'listening') advanceAudio();
      else if (phase === 'answering') confirmAnswer(now);
      else if (phase === 'submitting') advanceSubmit(now);
      else if (phase === 'next' && now - task.submittedAt > 30000) {
        show(
          'blocked',
          'После Submit страница не перешла к новому заданию. Проверь результат или ошибку сайта. Повторной автоматической отправки не будет.'
        );
      }
    } catch (error) {
      if (active) show('error', `Не удалось управлять заданием: ${error.message}`);
    }
  }

  function toggle() {
    if (active) {
      stop();
      return;
    }
    if (!pageVisible || !isAlphaWorkPage() || !root.isConnected || !view) return;
    if (document.getElementById('babel-half-auto')) {
      show('off', 'Отключи отдельное расширение Babel Eval — Two Columns: теперь оно входит в эту сборку.');
      return;
    }
    if (!modes.select('quiz')) return;
    active = true;
    document.documentElement.setAttribute('data-bha-active', '');
    show('waiting');
    timer = setInterval(tick, 100);
    tick();
  }

  function replay() {
    if (!ui.replay.disabled && isCurrent()) begin(true);
  }

  function previous() {
    if (!canGoBack() || !isCurrent()) return;
    if (phase !== 'submitting') index--;
    phase = 'question';
    message = '';
    render();
  }

  function eventKey(event) {
    return /^Numpad[123]$/.test(event.code)
      ? event.code.slice(-1)
      : event.code === 'KeyR'
        ? 'r'
        : event.key.toLowerCase();
  }

  function keydown(event) {
    if (
      !active ||
      !isAlphaWorkPage() ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.isComposing ||
      !document.hasFocus()
    )
      return;
    const target = event.composedPath()[0];
    if (target instanceof Element) {
      if (
        target.closest(
          'textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], input:not([type="radio"]):not([type="range"]):not([type="button"])'
        )
      )
        return;
      if (
        target.closest('form, dialog, [role="dialog"], input, button') &&
        !root.contains(target) &&
        !view?.source.contains(target) &&
        !view?.section.contains(target)
      )
        return;
    }
    const key = eventKey(event);
    if (!['1', '2', '3', 'r', 'escape'].includes(key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat || held.has(key)) return;
    held.add(key);
    if (key === 'escape') stop();
    else if (key === 'r') replay();
    else if (key === '3') previous();
    else choose(key === '1');
  }

  modes.register('quiz', () => stop());
  ui.toggle.addEventListener('click', toggle);
  ui.replay.addEventListener('click', replay);
  ui.previous.addEventListener('click', previous);
  for (const button of options) button.addEventListener('click', () => choose(button.dataset.answer === 'yes'));
  document.addEventListener('keydown', keydown, true);
  document.addEventListener(
    'keyup',
    (event) => {
      if (active) held.delete(eventKey(event));
    },
    true
  );
  window.addEventListener('blur', () => held.clear());
  navigation?.addEventListener('currententrychange', updateRoute);
  window.addEventListener('popstate', updateRoute);
  window.addEventListener('pagehide', () => {
    stop();
    pageVisible = false;
    updateRoute();
  });
  window.addEventListener('pageshow', () => {
    pageVisible = true;
    updateRoute();
  });
  updateRoute();
  return root;
}
