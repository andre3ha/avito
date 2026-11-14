/* Пульс / AI-buddy — интерфейс адаптации стажёра.
 * ES-модуль: в браузере подключается <script type="module" src="app.js">,
 * в тестах (vitest + jsdom) импортируется напрямую — поэтому функции экспортируются внизу. */
/* ---------- настройки и справочники ---------- */
const STORAGE = 'pulse_avito_v3';
const API = (window.API_URL || '/api/v1').replace(/\/$/, ''),
  AI_URL = (window.AI_URL || '/ai').replace(/\/$/, '');
const ROLE_USER = { intern: 'intern-1', mentor: 'mentor-1', lead: 'lead-1' };
const WHEN = {
  W1: 'Первая неделя',
  W2: 'Вторая неделя',
  W3: 'Третья неделя',
  W4: 'Четвёртая неделя',
  M1: 'Первый месяц',
  M2: 'Второй месяц',
  M3: 'Третий месяц',
  AFTER_M3: 'После трёх месяцев',
};
const WHEN_ORDER = Object.keys(WHEN);
const TRACK = { 'backend-go': 'Backend', frontend: 'Frontend', qa: 'QA' };
const CAT = {
  learning: 'Обучение',
  organization: 'Организационное',
  team: 'Команда',
  equator: 'Экватор',
  mentor: 'С наставником',
  access: 'Доступы',
  goals: 'Цели',
  graduation: 'Выпускной',
};
const RS = {
  draft: 'Черновик',
  submitted: 'У наставника',
  mentor_confirmed: 'У руководителя',
  returned: 'Возвращена',
  approved: 'Согласована',
  issued: 'Оформлена',
  rejected: 'Отклонена',
};
const TS = {
  pending: 'Не начато',
  done_by_intern: 'Ждёт подтверждения',
  confirmed: 'Выполнено',
  returned: 'Возвращено',
};
const GS = { on_track: 'В работе', at_risk: 'Под риском', achieved: 'Выполнено' },
  GORDER = ['on_track', 'at_risk', 'achieved'];
const KIND = { day_off: 'Отгул', vacation: 'Отпуск', study: 'Учёба', sick: 'Болезнь' };
const LEVEL = { read: 'чтение', edit: 'редактирование' };
const APPROVER = { lead: 'руководитель', devops: 'DevOps', project_owner: 'владелец проекта' };
const EV = {
  'request.created': 'Создана заявка',
  'request.submitted': 'Заявка отправлена наставнику',
  'request.submit': 'Заявка отправлена наставнику',
  'request.confirmed': 'Наставник подтвердил заявку',
  'request.returned': 'Наставник вернул заявку',
  'request.approved': 'Руководитель согласовал заявку',
  'request.rejected': 'Руководитель отклонил заявку',
  'request.issued': 'Заявка оформлена',
  'task.assigned': 'Назначен шаг',
  'task.completed': 'Шаг отмечен выполненным',
  'task.confirmed': 'Шаг подтверждён',
  'task.returned': 'Шаг возвращён',
  'question.asked': 'Вопрос наставнику',
  'question.answered': 'Наставник ответил на вопрос',
  'goal.created': 'Назначена цель',
  'goal.updated': 'Обновлена цель',
  'meeting.created': 'Назначена встреча',
  'chat.question': 'Вопрос помощнику',
  'chat.answered_without_mentor': 'Помощник ответил сам',
  'chat.action.absence': 'Отгул отправлен из чата',
  'chat.action.access': 'Доступ запрошен из чата',
  'chat.action.mentor_question': 'Вопрос наставнику из чата',
  'question.added_to_kb': 'Ответ наставника добавлен в базу знаний',
  'kb.mentor_answer_found': 'AI-buddy ответил ответом наставника из базы',
};

/* ---------- состояние: интерфейс хранится в браузере, данные приходят с бэкенда ---------- */
const blank = () => ({
  me: null,
  ctx: null,
  names: {},
  kbFound: 0,
  aiBusy: null,
  people: [],
  tasks: [],
  requests: [],
  goals: [],
  meetings: [],
  questions: [],
  events: [],
  notifs: [],
  access: [],
  live: false,
  loaded: false,
  err: '',
});
let ui;
try {
  ui = JSON.parse(localStorage.getItem(STORAGE)) || {};
} catch (e) {
  ui = {};
}
let state = Object.assign(
  {
    role: 'intern',
    page: 'home',
    focus: 'intern-1',
    chat: [
      {
        from: 'assistant',
        text: 'Привет! Я AI-buddy. Отвечаю по базе знаний команды, оформляю отгулы и доступы и подсказываю следующий шаг адаптации.',
      },
    ],
    aiConv: null,
    noteCache: {},
  },
  ui,
  blank(),
);
const save = () => {
  try {
    localStorage.setItem(
      STORAGE,
      JSON.stringify({
        role: state.role,
        page: state.page,
        focus: state.focus,
        chat: state.chat,
        aiConv: state.aiConv,
        noteCache: state.noteCache,
      }),
    );
  } catch (e) {}
};

const $ = (id) => document.getElementById(id),
  esc = (v) =>
    String(v ?? '').replace(
      /[&<>"']/g,
      (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
const arr = (v) => (Array.isArray(v) ? v : []);
const dmy = (s) => {
  if (!s) return '';
  const d = new Date(s.length === 10 ? s + 'T12:00:00' : s);
  return isNaN(d) ? s : d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
};
const dm = (s) => {
  if (!s) return '';
  const d = new Date(s);
  return isNaN(d) ? s : d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
};
const initials = (n) =>
  String(n || '')
    .split(' ')
    .map((x) => x[0] || '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
const sysName = (s) =>
  ({
    jira: 'Jira',
    gitlab: 'GitLab',
    confluence: 'Confluence',
    grafana: 'Grafana',
    kibana: 'Kibana',
    figma: 'Figma',
    vpn: 'VPN',
    sentry: 'Sentry',
    postman: 'Postman',
    testrail: 'TestRail',
  })[s] || (s ? s[0].toUpperCase() + s.slice(1) : '');

/* ---------- запросы к бэкенду ---------- */
const uid = () => ROLE_USER[state.role] || 'intern-1';
async function api(path, method = 'GET', body) {
  const res = await fetch(API + path, {
    method,
    headers: { 'X-User-ID': uid(), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  let d = null;
  try {
    d = await res.json();
  } catch (e) {}
  if (!res.ok) throw new Error((d && (d.message || d.error)) || 'Ошибка ' + res.status);
  return d;
}
function mapPerson(p, mentorName) {
  return {
    id: p.id,
    name: p.name,
    short: initials(p.name),
    team: p.team || '',
    track: TRACK[p.track] || p.track || '',
    mentor: mentorName || '—',
    start: dmy(p.start_date),
    done: p.Done,
    total: p.Total,
  };
}
function mapTask(t) {
  return {
    id: t.id,
    person: t.intern_id || t.user_id,
    title: t.title,
    desc: arr(t.subtasks).join(' · ') || CAT[t.category] || '',
    phase: WHEN[t.when] || t.when,
    when: t.when,
    order: t.order,
    status: t.status,
    done: t.status === 'confirmed',
    category: t.category,
    byMentor: !!t.assigned_by,
  };
}
function mapReq(r) {
  const f = r.fields || {},
    h = arr(r.history);
  const kind =
    r.type === 'absences'
      ? `${KIND[f.kind] || 'Отсутствие'} · ${f.date_from === f.date_to || !f.date_to ? dmy(f.date_from) : dmy(f.date_from) + ' — ' + dmy(f.date_to)}`
      : `Доступ: ${sysName(f.system)} (${LEVEL[f.level] || f.level || ''})`;
  return {
    id: r.id,
    type: r.type,
    person: r.user_id,
    kind,
    detail: f.comment || f.reason || '',
    raw: r.status,
    status: RS[r.status] || r.status,
    ticket: r.ticket || '',
    approver: APPROVER[r.approver_role] || r.approver_role || '',
    created: dm(h[0] && h[0].at),
    history: h.map((x) => ({
      title: STEP[(x.from || '') + '>' + x.to] || STEP['>' + x.to] || RS[x.to] || x.to,
      to: RS[x.to] || x.to,
      who: who(x.by),
      at: dmt(x.at),
      comment: x.comment || '',
    })),
  };
}
const STEP = {
  '>draft': 'Создан черновик',
  'draft>submitted': 'Отправлена наставнику',
  'returned>submitted': 'Отправлена наставнику повторно',
  'submitted>mentor_confirmed': 'Наставник подтвердил и передал руководителю',
  'submitted>returned': 'Наставник вернул на доработку',
  'mentor_confirmed>approved': 'Руководитель согласовал',
  'mentor_confirmed>rejected': 'Руководитель отклонил',
  'approved>issued': 'Оформлена в корпоративной системе',
};
const dmt = (s) => {
  if (!s) return '';
  const d = new Date(s);
  return isNaN(d)
    ? s
    : d
        .toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
        .replace(',', ' в');
};
const roleOf = (id) =>
  !id || id === 'system'
    ? ''
    : /^mentor/.test(id)
      ? 'наставник'
      : /^lead/.test(id)
        ? 'руководитель'
        : /^hr/.test(id)
          ? 'HR BP'
          : /^intern/.test(id)
            ? 'стажёр'
            : '';
const who = (id) => {
  if (!id || id === 'system') return 'Система';
  const n = state.names[id],
    r = roleOf(id);
  return n ? (r ? `${n}, ${r}` : n) : r ? r[0].toUpperCase() + r.slice(1) : id;
};
function mapGoal(g) {
  return {
    id: g.id,
    person: g.intern_id,
    title: g.title,
    description: g.description || '',
    deadlineRaw: (g.deadline || '').slice(0, 10),
    deadline: dmy((g.deadline || '').slice(0, 10)),
    raw: g.status,
    status: GS[g.status] || g.status,
  };
}
function nameOf(id) {
  if (!id) return 'Система';
  if (state.names[id]) return state.names[id];
  if (/^mentor/.test(id)) return 'Наставник';
  if (/^lead/.test(id)) return 'Руководитель';
  if (/^hr/.test(id)) return 'HR BP';
  if (id === 'system') return 'Система';
  return id;
}

let syncSeq = 0;
async function sync() {
  const seq = ++syncSeq,
    role = state.role,
    D = blank();
  try {
    D.me = await api('/me');
    const [ev, nt] = await Promise.all([api('/events'), api('/notifications')]);
    D.notifs = arr(nt);
    if (role === 'intern') {
      const [ctx, t, ab, ac, g, q, acc] = await Promise.all([
        api('/users/' + D.me.id + '/context'),
        api('/tasks'),
        api('/absences'),
        api('/access-requests'),
        api('/goals').catch(() => []),
        api('/questions'),
        api('/tracks/me/access'),
      ]);
      D.ctx = ctx;
      D.people = [
        mapPerson({ ...D.me, Done: ctx.tasks_done, Total: ctx.tasks_total }, ctx.mentor && ctx.mentor.name),
      ];
      D.tasks = arr(t);
      D.requests = [...arr(ab), ...arr(ac)];
      D.goals = arr(g);
      D.questions = arr(q);
      D.access = arr(acc && acc.accesses);
    } else {
      const list = arr(await api(role === 'mentor' ? '/mentor/trainees' : '/lead/team'));
      const [rq, g, mt] = await Promise.all([
        api(role === 'mentor' ? '/mentor/requests' : '/lead/requests'),
        api('/goals').catch(() => []),
        api('/meetings').catch(() => []),
      ]);
      D.requests = arr(rq);
      D.goals = arr(g);
      D.meetings = arr(mt);
      if (role === 'mentor') {
        const [details, q, c0] = await Promise.all([
          Promise.all(list.map((p) => api('/mentor/trainees/' + p.id))),
          api('/mentor/questions'),
          list[0] ? api('/users/' + list[0].id + '/context').catch(() => null) : null,
        ]);
        D.people = list.map((p) => mapPerson(p, D.me.name));
        D.tasks = details.flatMap((d) => arr(d && d.tasks));
        D.questions = arr(q);
        D.ctxs = [c0];
      } else {
        const ctxs = await Promise.all(list.map((p) => api('/users/' + p.id + '/context').catch(() => null)));
        D.people = list.map((p, i) => mapPerson(p, ctxs[i] && ctxs[i].mentor && ctxs[i].mentor.name));
        D.ctxs = ctxs;
      }
    }
    if (seq !== syncSeq) return;
    /* имена участников для истории заявок: свой профиль, стажёры и их наставник, руководитель, HR BP */
    const names = { [D.me.id]: D.me.name };
    D.people.forEach((p) => (names[p.id] = p.name));
    [D.ctx, ...(D.ctxs || [])].forEach((c) => {
      if (!c) return;
      ['user', 'mentor', 'lead', 'hr_bp'].forEach((k) => {
        if (c[k] && c[k].id) names[c[k].id] = c[k].name;
      });
    });
    state.names = names;
    Object.assign(state, {
      me: D.me,
      ctx: D.ctx,
      people: D.people,
      access: D.access,
      questions: D.questions,
      meetings: D.meetings,
      notifs: D.notifs,
      tasks: D.tasks
        .map(mapTask)
        .sort((a, b) => WHEN_ORDER.indexOf(a.when) - WHEN_ORDER.indexOf(b.when) || a.order - b.order),
    });
    state.requests = D.requests
      .filter((r) => r.status !== 'draft')
      .map(mapReq)
      .sort((a, b) => (b.id < a.id ? -1 : 1));
    state.goals = D.goals.map(mapGoal);
    state.kbFound = arr(ev).filter((e) => e.type === 'kb.mentor_answer_found').length;
    state.events = arr(ev).map((e) => ({
      at: dm(e.at),
      text: (EV[e.type] || e.type) + (e.text ? ': ' + e.text : ''),
      person: e.user_id,
    }));
    if (!state.people.some((p) => p.id === state.focus))
      state.focus = state.people[0] ? state.people[0].id : state.focus;
    state.live = true;
    state.err = '';
  } catch (e) {
    if (seq !== syncSeq) return;
    state.live = false;
    state.err = e.message;
  }
  state.loaded = true;
  render();
}

/* ---------- выборки ---------- */
const person = (id) =>
  state.people.find((p) => p.id === id) ||
  state.people[0] || { id: '', name: '—', short: '—', team: '', track: '', mentor: '—', start: '' };
const mine = () => person(state.focus),
  tasks = (id) => state.tasks.filter((x) => x.person === id),
  requests = (id) => state.requests.filter((x) => x.person === id),
  goals = (id) => state.goals.filter((x) => x.person === id);
const pct = (id) => {
  const t = tasks(id);
  if (t.length) return Math.round((t.filter((x) => x.done).length / t.length) * 100);
  const p = person(id);
  return p.total ? Math.round(((p.done || 0) / p.total) * 100) : 0;
};
const left = (id) => {
  const t = tasks(id);
  if (t.length) return t.filter((x) => !x.done).length;
  const p = person(id);
  return Math.max(0, (p.total || 0) - (p.done || 0));
};
const pendingMine = () =>
  state.requests.filter((r) =>
    state.role === 'mentor'
      ? r.raw === 'submitted'
      : state.role === 'lead'
        ? r.raw === 'mentor_confirmed'
        : !['issued', 'rejected'].includes(r.raw),
  );
const statusClass = (s) =>
  ['Выполнено', 'Согласована', 'Оформлена'].includes(s)
    ? 'green'
    : ['Отклонена', 'Возвращена', 'Возвращено', 'Под риском'].includes(s)
      ? 'orange'
      : ['У наставника', 'У руководителя', 'В работе', 'Ждёт подтверждения'].includes(s)
        ? 'blue'
        : '';
const status = (s) => `<span class="tag ${statusClass(s)}">${esc(s)}</span>`;
const title = (eyebrow, heading, desc) =>
  `<div class="hero"><div><div class="eyebrow">${eyebrow}</div><h1 class="headline">${heading}</h1><p class="lede">${desc}</p></div><div class="date">HACK&CHANGE / 2026<br>${state.live ? 'ДАННЫЕ ИЗ API' : 'API НЕДОСТУПЕН'}</div></div>`;
const btn = (label, action, extra = '') =>
  `<button class="btn ${extra}" data-act="${esc(action)}">${label}</button>`;
const met = (label, num, desc) =>
  `<div class="metric"><span>${label}</span><strong>${num}</strong><small>${desc}</small></div>`;
const banner = () =>
  !state.loaded
    ? '<div class="notice">Загружаю данные…</div><div class="spacer"></div>'
    : state.live
      ? ''
      : `<div class="notice warn">Бэкенд недоступен: ${esc(state.err)}. Проверь, что запущен сервис api.</div><div class="spacer"></div>`;

/* ---------- экраны ---------- */
function navItems() {
  const q = state.questions.filter((x) => !x.answer).length;
  return state.role === 'intern'
    ? [
        ['home', '', 'Главная'],
        ['chat', '', 'Помощник'],
        ['onboard', '', 'Маршрут адаптации'],
        ['requests', '', 'Мои заявки'],
        ['knowledge', '', 'Справочник'],
      ]
    : state.role === 'mentor'
      ? [
          ['home', '', 'Главная'],
          ['people', '', 'Стажёры'],
          ['onboard', '', 'Контроль этапов'],
          ['requests', '', 'Заявки'],
          ['questions', q, 'Вопросы'],
          ['notes', '', 'Встречи и заметки'],
          ['knowledge', '', 'Справочник'],
        ]
      : [
          ['home', '', 'Главная'],
          ['people', '', 'Команда'],
          ['goals', '', 'Цели и ожидания'],
          ['requests', '', 'Согласования'],
          ['knowledge', '', 'База знаний'],
        ];
}
function switchRole(role) {
  state.role = role;
  state.page = 'home';
  state.focus = role === 'intern' ? 'intern-1' : state.focus;
  Object.assign(state, blank());
  save();
  render();
  sync();
}
function render() {
  const role = state.role,
    nav = navItems();
  if (!nav.some((x) => x[0] === state.page)) state.page = 'home';
  $('role').value = role;
  const cnt = { requests: pendingMine().length };
  $('nav').innerHTML = nav
    .map((x) => {
      const c = x[1] || (x[0] === 'requests' && role !== 'intern' ? cnt.requests : 0);
      return `<button data-page="${x[0]}" class="${state.page === x[0] ? 'active' : ''}">${x[2]}${c ? ` <span class="count">${c}</span>` : ''}</button>`;
    })
    .join('');
  $('breadcrumb').textContent = nav.find((x) => x[0] === state.page)[2];
  const me = state.me;
  $('who').textContent = me ? me.name : '…';
  $('initials').textContent = me ? initials(me.name) : '…';
  $('job').textContent = me
    ? role === 'intern'
      ? `${TRACK[me.track] || me.track} · ${me.team}`
      : role === 'mentor'
        ? `Наставник · ${me.team}`
        : `Руководитель · ${me.team}`
    : '';
  const view = {
    home: role === 'intern' ? internHome : role === 'mentor' ? mentorHome : leadHome,
    onboard: role === 'intern' ? onboarding : mentorOnboard,
    chat,
    requests: requestPage,
    knowledge,
    people: peopleView,
    notes,
    goals: goalsView,
    questions: questionsView,
  };
  $('content').innerHTML =
    banner() +
    (view[state.page] || internHome)() +
    `<footer class="footer">ПУЛЬС · Прототип для Hack&Change 2026. Данные синтетические и приходят из бэкенда прототипа; реальные системы Авито не подключены. Роли переключаются в левом меню.</footer>`;
  save();
}

function internHome() {
  const p = mine(),
    tt = tasks(p.id),
    done = tt.filter((t) => t.done).length,
    req = requests(p.id),
    gg = goals(p.id),
    mentor = (state.ctx && state.ctx.mentor && state.ctx.mentor.name) || p.mentor;
  return (
    title(
      '01 / Личный кабинет',
      'Начни с понятного.',
      `Привет, ${esc((p.name || '').split(' ')[0])}. Здесь собраны шаги адаптации, рабочие запросы и ближайшие задачи команды ${esc(p.team)}.`,
    ) +
    `<div class="metrics">${met('Прогресс', pct(p.id) + '%', 'Подтверждено шагов')}${met('Чек-лист', done + '/' + tt.length, 'Пункты адаптации')}${met('Заявки', req.length, 'За всё время')}${met('Цели', gg.filter((x) => x.raw === 'achieved').length + '/' + gg.length, 'Согласованные результаты')}</div>${digestPanel()}
 <div class="duo"><section class="panel"><div class="section-head"><h2>Следующие действия</h2>${btn('Полный маршрут →', 'go:onboard', 'light')}</div><p class="small muted">Не весь онбординг сразу. Только то, что сейчас требует внимания.</p><div class="tasklist">${
   tt
     .filter((x) => !x.done)
     .slice(0, 4)
     .map(taskHTML)
     .join('') || '<div class="empty">Все шаги выполнены.</div>'
 }</div></section>
 <section class="panel dark"><div class="kicker">Точка опоры</div><div class="impact">${String(left(p.id)).padStart(2, '0')}<span style="color:#00aaff">/</span>${String(tt.length).padStart(2, '0')}</div><h2 style="font-size:21px;letter-spacing:-.6px">Не знаешь, с чего начать?</h2><p class="muted small">Спроси помощника: он подскажет шаг, оформит отгул или доступ и передаст вопрос наставнику.</p><div class="quick-links"><button class="quick-link" data-act="go:chat">Задать вопрос помощнику <span>↗</span></button><button class="quick-link" data-act="newrequest">Оформить заявку <span>↗</span></button><button class="quick-link" data-act="go:requests">Проверить заявки <span>↗</span></button></div></section></div><div class="spacer"></div>
 <div class="duo"><section class="panel"><div class="section-head"><h2>Уведомления</h2><span class="overline">Последние</span></div>${
   state.notifs
     .filter((n) => !/^ai\./.test(n.type))
     .slice(0, 5)
     .map(
       (n) =>
         `<div class="person-row"><span class="small">${esc(n.text)}</span><span class="tiny muted">${dm(n.created_at)}</span></div>`,
     )
     .join('') || '<div class="empty">Пока ничего нового.</div>'
 }</section>
 <section class="panel lime"><div class="overline">Твой наставник</div><h2 style="font-size:22px;letter-spacing:-.7px;margin:15px 0 7px">${esc(mentor)}</h2><p class="small">Помогает с первой задачей, обратной связью и ситуациями, которые нельзя решить по инструкции.</p><div class="divider"></div><div class="overline">Текущие цели</div>${gg.map((x) => `<div class="person-row"><div><strong class="small">${esc(x.title)}</strong><div class="tiny">${x.deadline ? 'До ' + esc(x.deadline) : ''}</div></div>${status(x.status)}</div>`).join('') || '<p class="tiny">Цели пока не назначены руководителем.</p>'}</section></div>`
  );
}
/* ---------- проактивность: дайджест стажёру и повестка 1:1 от ИИ-крона ---------- */
const lastAI = (...types) =>
  state.notifs
    .filter((n) => types.includes(n.type))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
const aiWhen = (n) => {
  const d = new Date(n.created_at);
  return isNaN(d)
    ? ''
    : d
        .toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
        .replace(',', ' в');
};
function aiCard(kind, title, n, empty, btnLabel, act) {
  const busy = state.aiBusy === kind;
  return `<section class="panel aicard"><div class="section-head"><h2>${title}</h2><span class="overline">${n ? 'AI-buddy · ' + aiWhen(n) : 'ИИ-крон'}</span></div>${n ? `<div class="md">${md(n.text)}</div>` : `<p class="small muted" style="margin:0">${empty}</p>`}<div class="aicard-foot"><button class="btn light" data-act="${act}" ${busy ? 'disabled' : ''}>${busy ? 'Собираю…' : btnLabel}</button><span class="tiny muted">${kind === 'digest' ? 'Приходит каждое утро в 9:00 и при просрочке шагов' : 'Собирается по будням в 9:30 из вопросов, шагов и заявок за неделю'}</span></div></section><div class="spacer"></div>`;
}
function digestPanel() {
  const n = lastAI('ai.digest', 'ai.overdue');
  return aiCard(
    'digest',
    'Сегодня от AI-buddy',
    n,
    'Утренний дайджест ещё не приходил: что в фокусе, что просрочено, где заявки и встречи.',
    'Обновить дайджест',
    'digest-refresh',
  );
}
function agendaPanel() {
  const n = lastAI('ai.agenda');
  return aiCard(
    'agenda',
    'Повестка к 1:1',
    n,
    'AI-buddy соберёт повестку по каждому стажёру: вопросы за неделю, шаги на подтверждение, просрочки, заявки.',
    'Собрать повестку сейчас',
    'agenda-refresh',
  );
}
async function aiPost(path, kind, okMsg) {
  state.aiBusy = kind;
  render();
  try {
    const res = await fetch(AI_URL + path, { method: 'POST', headers: { 'X-User-ID': uid() } });
    let d = {};
    try {
      d = await res.json();
    } catch (e) {}
    if (!res.ok) throw new Error(d.detail || 'Ошибка ' + res.status);
    toast(okMsg);
  } catch (e) {
    toast('AI-buddy не ответил: ' + e.message);
  }
  state.aiBusy = null;
  await sync();
}
function askStep(id) {
  const t = state.tasks.find((x) => x.id === id);
  if (!t) return;
  const sub = t.desc && t.desc !== CAT[t.category] ? ` Подпункты: ${t.desc.slice(0, 400)}.` : '';
  state.page = 'chat';
  render();
  sendChat(
    `Что нужно сделать на шаге «${t.title}» (${t.phase})?${sub} Объясни по шагам: с чего начать, где найти материалы и кто поможет.`,
  );
}
function taskHTML(t) {
  const locked = t.status === 'confirmed' || t.status === 'done_by_intern';
  return `<div class="taskrow"><input aria-label="Отметить ${esc(t.title)}" type="checkbox" data-task="${t.id}" ${locked ? 'checked disabled' : ''}><div><strong>${esc(t.title)}</strong><small>${esc(t.desc)}${t.byMentor ? ' · от наставника' : ''}</small><button type="button" class="askai" data-act="askstep:${t.id}" title="Открыть чат и спросить AI-buddy, что нужно сделать на этом шаге">Спросить AI, что тут сделать ↗</button></div>${status(t.status === 'pending' ? t.phase : TS[t.status])}</div>`;
}
function phases(tt) {
  return WHEN_ORDER.filter((w) => tt.some((t) => t.when === w)).map((w) => WHEN[w]);
}
function onboarding() {
  const p = mine(),
    tt = tasks(p.id);
  return (
    title(
      '02 / Траектория',
      'Маршрут адаптации.',
      'Обучающие пункты отмечаешь сам. Рабочие шаги и пункты от наставника после отметки ждут его подтверждения.',
    ) +
    `<section class="panel"><div class="section-head"><h2>${esc(p.name)} · ${pct(p.id)}%</h2><span class="overline">${tt.filter((t) => t.done).length} из ${tt.length}</span></div><div class="meter"><i style="width:${pct(p.id)}%"></i></div>${
      phases(tt)
        .map(
          (phase) =>
            `<div class="overline" style="margin-top:28px">${phase}</div><div class="tasklist">${tt
              .filter((t) => t.phase === phase)
              .map(taskHTML)
              .join('')}</div>`,
        )
        .join('') || '<div class="empty">Маршрут пока пуст.</div>'
    }</section>`
  );
}
function chat() {
  if (state.role !== 'intern') return '';
  const open = requests(state.focus).filter((x) => !['issued', 'rejected'].includes(x.raw)).length;
  return (
    title(
      '03 / Консультация',
      'Сначала спроси.',
      'Помощник отвечает по базе знаний со ссылкой на источник, а заявки готовит черновиком: отправляются они только после твоего подтверждения.',
    ) +
    `<div class="layout-chat"><section class="chat-window"><div class="chat-top"><strong style="font-size:12px">ПУЛЬС / Ассистент</strong><span class="tag green" id="aiBadge">AI-buddy</span></div><div class="chat-log" id="chatLog">${state.chat.map((m) => `<div class="bubble ${m.from}"><span class="sender">${m.from === 'user' ? 'Вы' : 'Пульс'}</span>${bubbleText(m)}${chatExtras(m)}</div>`).join('')}</div><div class="suggestions"><button data-ask="Какие доступы мне нужны?">Доступы</button><button data-ask="Что мне делать дальше?">Следующий шаг</button><button data-ask="Как оформить отгул?">Оформить отгул</button><button data-ask="Как меня будут оценивать?">Вопрос наставнику</button></div><form class="chat-compose" id="chatForm"><input id="chatInput" maxlength="600" placeholder="Например: хочу отгул 27 ноября" required autocomplete="off"><button class="btn" type="submit">Отправить ↗</button></form></section><aside class="side-info"><div class="kicker">Контекст ответа</div><h3 style="margin-top:10px">Только то, что относится к тебе</h3><div class="info-line"><b>Профиль</b>${esc(mine().track)} · ${esc(mine().team)}</div><div class="info-line"><b>Адаптация</b>${pct(state.focus)}% выполнено</div><div class="info-line"><b>Открытые заявки</b>${open}</div><p>Ответы основаны на тестовой базе знаний и не являются официальными инструкциями Авито.</p><div class="divider"></div>${btn('Перейти к заявкам ↗', 'go:requests', 'light')}</aside></div>`
  );
}
function respond(q) {
  const a = q.toLowerCase(),
    next = tasks(state.focus).find((t) => !t.done);
  if (/доступ|jira|gitlab|confluence/.test(a))
    return 'Помощник сейчас недоступен. Заявку на доступ можно создать в разделе «Мои заявки».';
  if (/следующ|задач|делать|этап/.test(a))
    return next
      ? `Твой следующий шаг: «${next.title}». Отметить его можно в «Маршруте адаптации».`
      : 'Все шаги выполнены.';
  if (/отгул|отсут|отпуск/.test(a))
    return 'Помощник сейчас недоступен. Отгул можно оформить в разделе «Мои заявки».';
  return 'Помощник сейчас недоступен. Попробуй ещё раз чуть позже или задай вопрос наставнику на встрече 1:1.';
}
function reqRow(r, intern) {
  return `<tr><td><strong>${esc(r.id)}</strong></td>${intern ? '' : `<td>${esc(person(r.person).name)}</td>`}<td>${esc(r.kind)}</td><td>${esc(r.created)}</td><td>${status(r.status)}${r.ticket ? `<div class="tiny muted">${esc(r.ticket)}</div>` : ''}</td><td><button class="linkbutton" data-act="request:${r.id}">Подробнее ↗</button></td></tr>`;
}
function requestPage() {
  const lead = state.role === 'lead',
    intern = state.role === 'intern',
    rows = intern ? requests(state.focus) : state.requests,
    wait = pendingMine().length;
  let h =
    title(
      '04 / Операции',
      intern ? 'Мои заявки.' : lead ? 'Согласования.' : 'Запросы стажёров.',
      intern
        ? 'Заявки из чата и из этой формы. Путь: наставник подтверждает → руководитель согласует → система оформляет.'
        : lead
          ? 'Согласуй заявки, которые уже подтвердил наставник. Отказ — только с причиной.'
          : 'Подтверди заявку и передай руководителю или верни стажёру с комментарием.',
    ) +
    `<section class="panel"><div class="section-head"><h2>Реестр запросов</h2>${intern ? btn('+ Создать заявку', 'newrequest') : `<span class="stat-inline">${wait} ждут ${lead ? 'вашего согласования' : 'вашего решения'}</span>`}</div><div class="tablewrap"><table class="data-table"><thead><tr><th>Номер</th>${intern ? '' : '<th>Стажёр</th>'}<th>Тип запроса</th><th>Создана</th><th>Статус</th><th></th></tr></thead><tbody>${rows.map((r) => reqRow(r, intern)).join('') || `<tr><td colspan="6" class="empty">Заявок ещё нет</td></tr>`}</tbody></table></div></section>`;
  if (intern)
    h += `<div class="spacer"></div><section class="panel"><div class="section-head"><h2>Вопросы наставнику</h2><span class="overline">${state.questions.length}</span></div>${state.questions.map((q) => `<div class="person-row"><div><strong class="small">${esc(q.text)}</strong><div class="tiny muted">${q.answer ? 'Ответ: ' + esc(q.answer) + (q.add_to_kb ? ' · добавлен в базу знаний команды' : '') : 'Ждёт ответа наставника'}</div></div>${status(q.answer ? 'Выполнено' : 'У наставника')}</div>`).join('') || '<div class="empty">Вопросов пока нет. Помощник предложит передать вопрос наставнику, если не найдёт ответ сам.</div>'}</section>`;
  return h;
}
function mentorHome() {
  const open = pendingMine().length,
    block = state.people.reduce((a, p) => a + left(p.id), 0),
    avg = state.people.length
      ? Math.round(state.people.reduce((a, p) => a + pct(p.id), 0) / state.people.length)
      : 0,
    toConfirm = state.tasks.filter((t) => t.status === 'done_by_intern').length,
    qn = state.questions.filter((q) => !q.answer).length;
  return (
    title(
      '01 / Наставник',
      'Видеть, где нужна помощь.',
      'Контроль первых недель без ручного сбора статусов. Не подменяет встречи, ревью и живое наставничество.',
    ) +
    `<div class="metrics">${met('В адаптации', state.people.length, 'Стажёров')}${met('Средний прогресс', avg + '%', 'По чек-листам')}${met('Заявки', open, 'Ждут подтверждения')}${met('Вопросы и шаги', qn + ' / ' + toConfirm, 'Без ответа / на подтверждение')}</div><div class="duo"><section class="panel"><div class="section-head"><h2>Траектории стажёров</h2>${btn('Открыть список →', 'go:people', 'light')}</div>${state.people.map((p) => `<div class="person-row"><div><strong class="small">${esc(p.name)}</strong><div class="tiny muted">${esc(p.track)} · с ${p.start} · осталось ${left(p.id)}</div></div><div style="min-width:120px;text-align:right"><strong>${pct(p.id)}%</strong><div class="meter" style="margin:5px 0;height:5px"><i style="width:${pct(p.id)}%"></i></div></div><button class="linkbutton" data-act="focus:${p.id}">Открыть ↗</button></div>`).join('')}</section><section class="panel dark"><div class="kicker">Работа наставника</div><h2 style="font-size:23px;letter-spacing:-.8px;margin:16px 0 10px">Помогай там, где это важно.</h2><p class="small muted">Подтверждай заявки, отвечай на вопросы, которые помощник не закрыл сам, и проверяй рабочие шаги.</p><div class="quick-links"><button data-act="go:requests" class="quick-link">Разобрать заявки (${open}) <span>↗</span></button><button data-act="go:questions" class="quick-link">Ответить на вопросы (${qn}) <span>↗</span></button><button data-act="go:onboard" class="quick-link">Проверить этапы (${toConfirm}) <span>↗</span></button><button data-act="go:notes" class="quick-link">Добавить заметку 1:1 <span>↗</span></button></div></section></div><div class="spacer"></div>${agendaPanel()}<section class="panel"><div class="section-head"><h2>База знаний команды</h2><span class="overline">Ответы наставника</span></div><div class="kbstats"><div><strong>${state.questions.filter((q) => q.add_to_kb).length}</strong><span>ответов добавлено в базу</span></div><div><strong>${state.kbFound}</strong><span>раз AI-buddy нашёл их для стажёров</span></div></div><p class="small muted" style="margin:10px 0 0">Каждый такой раз — вопрос, который не пришлось задавать наставнику повторно.</p></section><div class="spacer"></div>${activity()}`
  );
}
function leadHome() {
  const avg = state.people.length
    ? Math.round(state.people.reduce((a, p) => a + pct(p.id), 0) / state.people.length)
    : 0;
  return (
    title(
      '01 / Руководитель',
      'Адаптация под контролем.',
      'Ожидания, динамика команды и решения по запросам — в одном месте, без отдельного интерфейса для каждого процесса.',
    ) +
    `<div class="metrics">${met('Стажёров', state.people.length, 'Команда')}${met('Средний прогресс', avg + '%', 'Адаптация')}${met('На согласовании', pendingMine().length, 'Подтверждены наставником')}${met('Активных целей', state.goals.filter((x) => x.raw !== 'achieved').length, 'Ожидания команды')}</div><div class="duo"><section class="panel"><div class="section-head"><h2>Состояние команды</h2>${btn('Все стажёры →', 'go:people', 'light')}</div>${state.people.map((p) => `<div class="person-row"><div><strong class="small">${esc(p.name)}</strong><div class="tiny muted">${esc(p.track)} · ${p.start} · наставник ${esc(p.mentor)}</div></div><strong>${pct(p.id)}%</strong><button class="linkbutton" data-act="focus:${p.id}">Карточка ↗</button></div>`).join('')}</section><section class="panel lime"><div class="overline">Управленческое действие</div><h2 style="font-size:25px;margin:17px 0 8px;letter-spacing:-1px">Согласуй цели.<br>Убери блокеры.</h2><p class="small">Зафиксируй ожидаемые результаты первых недель и принимай решения по запросам, которые требуют руководителя.</p><div class="quick-links" style="margin-top:13px"><button class="quick-link" style="color:#27311f;border-color:#b0c8a8" data-act="go:goals">Перейти к целям <span>↗</span></button><button class="quick-link" style="color:#27311f;border-color:#b0c8a8" data-act="go:requests">Открыть согласования (${pendingMine().length}) <span>↗</span></button></div></section></div><div class="spacer"></div>${activity()}`
  );
}
function activity() {
  return `<section class="panel"><div class="section-head"><h2>Лента событий</h2><span class="overline">Последние действия</span></div>${
    state.events
      .slice(0, 8)
      .map(
        (e) =>
          `<div class="person-row"><span class="small">${esc(e.text)}</span><span class="tiny muted">${esc(nameOf(e.person))} · ${esc(e.at)}</span></div>`,
      )
      .join('') || '<div class="empty">Событий пока нет.</div>'
  }</section>`;
}
function peopleView() {
  return (
    title(
      '02 / Люди',
      'Контекст каждого.',
      'Здесь наставник видит подробные шаги, а руководитель — прогресс и согласованные цели.',
    ) +
    `<div class="people-overview">${state.people.map((p) => `<div class="student-card"><div class="overline">${esc(p.track)} / ${esc(p.team)}</div><h2 style="margin:12px 0 4px;font-size:21px;letter-spacing:-.5px">${esc(p.name)}</h2><p>Старт ${p.start} · Наставник ${esc(p.mentor)}</p><div class="row"><span class="tiny muted">Пройдено</span><strong>${pct(p.id)}%</strong></div><div class="progress"><i style="width:${pct(p.id)}%"></i></div><div class="row"><span class="tiny muted">${left(p.id)} шагов осталось · ${requests(p.id).length} заявок · ${goals(p.id).length} целей</span>${state.role === 'mentor' ? `<button data-act="focus:${p.id}">Открыть →</button>` : ''}</div></div>`).join('')}</div>`
  );
}
function personSelect(p) {
  return `<select id="personSelect">${state.people.map((x) => `<option value="${x.id}" ${x.id === p.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`;
}
function mentorOnboard() {
  const p = mine(),
    tt = tasks(p.id);
  return (
    title(
      '03 / Контроль этапов',
      'Маршрут и блокеры.',
      'Выбери стажёра, подтверди выполненные шаги или верни их на доработку, назначь новый шаг.',
    ) +
    `<div class="filterrow">${personSelect(p)}${state.role === 'mentor' ? btn('+ Назначить шаг', 'newtask') : ''}</div><section class="panel"><div class="section-head"><h2>${esc(p.name)}</h2><span class="overline">${pct(p.id)}% завершено</span></div><div class="meter"><i style="width:${pct(p.id)}%"></i></div>${
      phases(tt)
        .map(
          (phase) =>
            `<div class="overline" style="margin-top:22px">${phase}</div>${tt
              .filter((t) => t.phase === phase)
              .map(
                (x) =>
                  `<div class="taskrow"><div style="font-size:17px">${x.done ? '✓' : x.status === 'done_by_intern' ? '◐' : '○'}</div><div><strong>${esc(x.title)}</strong><small>${esc(x.desc)}${x.byMentor ? ' · назначен наставником' : ''}</small></div><div class="action-row">${status(TS[x.status])} ${state.role === 'mentor' && x.status === 'done_by_intern' ? `<button class="linkbutton" data-act="taskconfirm:${x.id}">Подтвердить</button> <button class="linkbutton" data-act="taskreturn:${x.id}">Вернуть</button>` : ''}</div></div>`,
              )
              .join('')}`,
        )
        .join('') || '<div class="empty">Шагов нет.</div>'
    }</section>`
  );
}
function questionsView() {
  const qs = state.questions.slice().sort((a, b) => !!a.answer - !!b.answer);
  return (
    title(
      '05 / Вопросы',
      'То, что не закрыл помощник.',
      'Сюда приходят вопросы, которые стажёр передал через AI-buddy: с контекстом и тем, что помощник уже ответил.',
    ) +
    `<section class="panel">${qs.map((q) => `<div class="person-row" style="display:block"><div class="overline">${esc(nameOf(q.intern_id))} · ${dm(q.created_at)}</div><p class="small" style="margin:8px 0 4px"><strong>${esc(q.text)}</strong></p>${q.context ? `<p class="tiny muted" style="margin:0 0 8px">Контекст: ${esc(q.context)}</p>` : ''}${q.answer ? `<div class="notice">Ответ: ${esc(q.answer)}</div><div style="margin-top:8px">${q.add_to_kb ? '<span class="tag green">В базе знаний команды</span>' : '<span class="tag">Только стажёру</span>'}</div>` : `<div class="field"><label for="ans-${q.id}">Ответ стажёру</label><textarea id="ans-${q.id}" maxlength="1000" placeholder="Ответ придёт стажёру уведомлением"></textarea></div><label class="kbchk" for="kb-${q.id}"><input type="checkbox" id="kb-${q.id}" checked><span><b>Добавить ответ в базу знаний команды</b><small>Следующий стажёр получит этот ответ сразу от AI-buddy, без повторного вопроса. Сними галочку, если ответ личный.</small></span></label><div style="margin-top:10px">${btn('Ответить', 'answer:' + q.id)}</div>`}</div>`).join('') || '<div class="empty">Вопросов пока нет.</div>'}</section>`
  );
}
function notes() {
  const pp = mine(),
    mm = state.meetings
      .filter((m) => m.participant_id === pp.id)
      .sort((a, b) => (a.starts_at < b.starts_at ? 1 : -1));
  return (
    title(
      '06 / Работа с наставником',
      'Разговоры в контексте.',
      'Каждая запись создаёт встречу 1:1 в бэкенде и прикрепляет к ней заметку. Решения руководителя хранятся отдельно.',
    ) +
    `<div class="filterrow">${personSelect(pp)}${btn('+ Добавить запись 1:1', 'newnote')}</div><section class="panel"><h2 style="font-size:17px">Встречи с ${esc(pp.name)}</h2>${mm.map((m) => `<div class="person-row"><div><span class="overline">${esc(m.title)} / ${dmy(m.starts_at)}</span><p class="small">${esc(state.noteCache[m.id] || 'Заметка сохранена в бэкенде.')}</p></div></div>`).join('') || '<div class="empty">Встреч ещё нет</div>'}</section>`
  );
}
function goalsView() {
  return (
    title(
      '03 / Ожидания',
      'Результат, а не формальность.',
      'Управляй целями адаптации: формулируй ожидаемый результат, назначай срок и отслеживай выполнение.',
    ) +
    `<div class="section-head"><h2>Цели стажёров</h2>${btn('+ Назначить цель', 'newgoal')}</div><div class="board">${GORDER.map(
      (s, i) =>
        `<div class="board-col"><h3>${GS[s]} · ${state.goals.filter((x) => x.raw === s).length}</h3>${state.goals
          .filter((x) => x.raw === s)
          .map(
            (g) =>
              `<div class="ticket"><strong>${esc(g.title)}</strong><p>${esc(person(g.person).name)}${g.deadline ? ' · до ' + esc(g.deadline) : ''}</p><div class="mini">${i > 0 ? `<button data-act="goal:${g.id}:prev">← ${GS[GORDER[i - 1]]}</button>` : ''}${i < 2 ? `<button data-act="goal:${g.id}:next">${GS[GORDER[i + 1]]} →</button>` : ''}</div></div>`,
          )
          .join('')}</div>`,
    ).join('')}</div>`
  );
}
function knowledge() {
  const cards = [
    [
      '01',
      'Доступы и инструменты',
      'Какие доступы нужны твоему направлению и кто их согласует. Помощник покажет список и подготовит заявку.',
      'go:chat',
    ],
    [
      '02',
      'Отсутствия',
      'Отгул, отпуск, учёба: сроки подачи и путь согласования. Заявку можно оформить в чате.',
      'go:chat',
    ],
    ['03', 'Первая неделя', 'Знакомство, доступы, локальная среда и первая небольшая задача.', 'go:onboard'],
    [
      '04',
      'Работа с наставником',
      'Встречи 1:1, обратная связь, вопросы по задачам и когда идти к наставнику.',
      'go:chat',
    ],
    ['05', 'Цели адаптации', 'Ожидаемые результаты и критерии завершения первых этапов.', 'go:home'],
    [
      '06',
      'Права и безопасность',
      'Права проверяет бэкенд: каждая роль видит только своё, помощник не обходит ограничения.',
      'go:home',
    ],
  ];
  return (
    title(
      '05 / База знаний',
      'Знание — в действии.',
      'Компактная библиотека демонстрационных инструкций. Источники не выдаются за официальные внутренние регламенты компании.',
    ) +
    `<div class="columns3">${cards.map((c) => `<article class="document-card"><div class="num">ПАМЯТКА / ${c[0]}</div><h3>${c[1]}</h3><p>${c[2]}</p><button class="linkbutton" data-act="${state.role === 'intern' ? c[3] : 'go:home'}">Перейти ↗</button></article>`).join('')}</div>`
  );
}

/* ---------- модальные окна ---------- */
function modal(t, body, actions) {
  $('modalTitle').textContent = t;
  $('modalBody').innerHTML = body;
  $('modalFoot').innerHTML = actions;
  $('modal').classList.add('open');
}
function closeModal() {
  $('modal').classList.remove('open');
}
const modalOpen = () => $('modal').classList.contains('open');
function field(label, id, value = '', type = 'text') {
  return `<div class="field"><label for="${id}">${label}</label><input id="${id}" type="${type}" value="${esc(value)}"></div>`;
}
function newRequest() {
  const acc = state.access.filter((a) => !a.requested);
  modal(
    'Новая заявка',
    `<p class="small muted" style="margin-top:0">Заявка уйдёт наставнику, затем руководителю. Проще всего оформить её через помощника в чате.</p><div class="form-grid"><div class="field span2"><label for="rKind">Тип запроса</label><select id="rKind"><option value="abs:day_off">Отгул</option><option value="abs:vacation">Отпуск</option><option value="abs:study">Учёба</option>${acc.map((a) => `<option value="acc:${esc(a.system)}:${esc(a.level)}">Доступ: ${esc(sysName(a.system))} (${LEVEL[a.level] || a.level}) · согласует ${esc(APPROVER[a.approver] || a.approver)}</option>`).join('')}</select></div>${field('Дата начала (для отсутствия)', 'rDate', '', 'date')}${field('Дата окончания', 'rDateTo', '', 'date')}<div class="field span2"><label for="rDetail">Комментарий</label><textarea id="rDetail" placeholder="Причина отсутствия или зачем нужен доступ" maxlength="300"></textarea></div></div>`,
    `${btn('Отмена', 'close', 'light')}${btn('Отправить наставнику', 'submitrequest')}`,
  );
}
function requestDetails(id) {
  const r = state.requests.find((x) => x.id === id);
  if (!r) return;
  const role = state.role,
    canMentor = role === 'mentor' && r.raw === 'submitted',
    canLead = role === 'lead' && r.raw === 'mentor_confirmed',
    canResubmit = role === 'intern' && r.raw === 'returned';
  modal(
    'Заявка ' + r.id,
    `<div class="overline">${esc(person(r.person).name)}${r.approver ? ' · согласует ' + esc(r.approver) : ''}</div><h2 style="font-size:23px;letter-spacing:-.8px;margin:9px 0">${esc(r.kind)}</h2>${status(r.status)}${r.ticket ? ` <span class="tag green">${esc(r.ticket)}</span>` : ''}${r.detail ? `<p class="small" style="margin:18px 0 0">${esc(r.detail)}</p>` : ''}<div class="overline" style="margin-top:26px">История</div><div class="timeline">${r.history
      .slice()
      .reverse()
      .map(
        (h) =>
          `<div class="timeline-item hist"><div class="hist-title"><span>${esc(h.title)}</span>${status(h.to)}</div><div class="hist-meta">${esc(h.who)} · ${esc(h.at)}</div>${h.comment ? `<div class="hist-note">«${esc(h.comment)}»</div>` : ''}</div>`,
      )
      .join(
        '',
      )}</div>${role === 'lead' && r.raw === 'submitted' ? '<div class="notice" style="margin-top:14px">Заявку сначала подтверждает наставник.</div>' : ''}${canMentor || canLead ? `<div class="field"><label for="reqComment">${canMentor ? 'Комментарий (обязателен, если возвращаешь)' : 'Причина (обязательна при отклонении)'}</label><textarea id="reqComment" maxlength="240"></textarea></div>` : ''}`,
    `${btn('Закрыть', 'close', 'light')}${canMentor ? btn('Вернуть стажёру', 'return:' + r.id, 'light') + btn('Подтвердить и передать руководителю', 'mconfirm:' + r.id) : ''}${canLead ? btn('Отклонить', 'reject:' + r.id, 'danger') + btn('Согласовать', 'approve:' + r.id) : ''}${canResubmit ? btn('Отправить снова', 'resubmit:' + r.id) : ''}`,
  );
}
function newTask() {
  modal(
    'Назначить шаг',
    `<p class="tiny muted">Шаг появится в маршруте ${esc(mine().name)}. После отметки стажёром его подтверждаешь ты.</p><div class="form-grid">${field('Название шага', 'tTitle')}<div class="field"><label for="tPhase">Этап</label><select id="tPhase">${WHEN_ORDER.map((w) => `<option value="${w}">${WHEN[w]}</option>`).join('')}</select></div><div class="field span2"><label for="tDesc">Пояснение (необязательно)</label><textarea id="tDesc" maxlength="200"></textarea></div></div>`,
    `${btn('Отмена', 'close', 'light')}${btn('Назначить', 'submittask')}`,
  );
}
function newNote() {
  modal(
    'Запись встречи 1:1',
    `<p class="tiny muted">Создаст встречу 1:1 с ${esc(mine().name)} на текущее время и прикрепит заметку.</p><div class="form-grid"><div class="field span2"><label for="nText">Итоги и следующие шаги</label><textarea id="nText" maxlength="500"></textarea></div></div>`,
    `${btn('Отмена', 'close', 'light')}${btn('Сохранить запись', 'submitnote')}`,
  );
}
function newGoal() {
  modal(
    'Новая цель',
    `<div class="form-grid"><div class="field span2"><label for="gPerson">Стажёр</label><select id="gPerson">${state.people.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div><div class="field span2">${field('Ожидаемый результат', 'gTitle')}</div>${field('Дедлайн', 'gDate', '', 'date')}</div>`,
    `${btn('Отмена', 'close', 'light')}${btn('Создать цель', 'submitgoal')}`,
  );
}
let toastTimer;
function toast(m) {
  const t = $('toast');
  t.textContent = m;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3500);
}

/* ---------- действия: каждое идёт в бэкенд, затем данные перечитываются ---------- */
async function run(fn, okMsg, after) {
  try {
    await fn();
    closeModal();
    if (okMsg) toast(okMsg);
    await sync();
    if (after) after();
  } catch (e) {
    toast(e.message);
  }
}
const val = (id) => (($(id) && $(id).value) || '').trim();
const typeOf = (id) => (state.requests.find((x) => x.id === id) || {}).type || 'absences';
function act(a) {
  if (a === 'close') {
    closeModal();
    return;
  }
  if (a.startsWith('go:')) {
    state.page = a.split(':')[1];
    render();
    return;
  }
  if (a.startsWith('focus:')) {
    state.focus = a.split(':')[1];
    state.page = state.role === 'mentor' ? 'onboard' : 'people';
    render();
    return;
  }
  if (a === 'newrequest') {
    if (state.role !== 'intern') {
      toast('Создавать заявки может стажёр');
      return;
    }
    newRequest();
    return;
  }
  if (a === 'newtask' && state.role === 'mentor') {
    newTask();
    return;
  }
  if (a === 'newnote' && state.role === 'mentor') {
    newNote();
    return;
  }
  if (a === 'newgoal' && state.role === 'lead') {
    newGoal();
    return;
  }
  const [k, id, dir] = a.split(':');
  if (k === 'request') {
    requestDetails(id);
    return;
  }
  if (k === 'mconfirm')
    return run(() => api(`/requests/${typeOf(id)}/${id}/confirm`, 'POST'), 'Заявка передана руководителю');
  if (k === 'return') {
    const c = val('reqComment');
    if (!c) {
      toast('Напиши, что исправить');
      return;
    }
    return run(
      () => api(`/requests/${typeOf(id)}/${id}/return`, 'POST', { comment: c }),
      'Заявка возвращена стажёру',
    );
  }
  if (k === 'approve')
    return run(
      () => api(`/requests/${typeOf(id)}/${id}/approve`, 'POST'),
      'Согласовано. Через несколько секунд заявка будет оформлена',
      () => setTimeout(sync, 6000),
    );
  if (k === 'reject') {
    const c = val('reqComment');
    if (!c) {
      toast('Укажи причину отказа');
      return;
    }
    return run(() => api(`/requests/${typeOf(id)}/${id}/reject`, 'POST', { comment: c }), 'Заявка отклонена');
  }
  if (k === 'resubmit')
    return run(() => api(`/${typeOf(id)}/${id}/submit`, 'POST'), 'Заявка отправлена снова');
  if (a === 'submitrequest' && state.role === 'intern') {
    const kind = $('rKind').value,
      from = $('rDate').value,
      to = $('rDateTo').value || from,
      detail = val('rDetail');
    if (kind.startsWith('abs:')) {
      if (!from) {
        toast('Укажи дату');
        return;
      }
      if (to < from) {
        toast('Дата окончания раньше начала');
        return;
      }
      return run(async () => {
        const d = await api('/absences/draft', 'POST', {
          kind: kind.split(':')[1],
          date_from: from,
          date_to: to,
          comment: detail,
        });
        await api('/absences/' + d.id + '/submit', 'POST');
      }, 'Заявка отправлена наставнику');
    }
    const [, system, level] = kind.split(':');
    return run(async () => {
      const d = await api('/access-requests/draft', 'POST', {
        system,
        level,
        reason: detail || 'Нужно для задач стажировки',
      });
      await api('/access-requests/' + d.id + '/submit', 'POST');
    }, 'Заявка отправлена наставнику');
  }
  if (a === 'submittask' && state.role === 'mentor') {
    const t = val('tTitle'),
      d = val('tDesc');
    if (!t) {
      toast('Заполни название шага');
      return;
    }
    return run(
      () =>
        api('/mentor/trainees/' + state.focus + '/tasks', 'POST', {
          title: d ? `${t}: ${d}` : t,
          when: $('tPhase').value,
        }),
      'Шаг назначен',
    );
  }
  if (a === 'submitnote' && state.role === 'mentor') {
    const t = val('nText');
    if (!t) {
      toast('Добавь текст записи');
      return;
    }
    return run(async () => {
      const m = await api('/meetings', 'POST', {
        title: 'Встреча 1:1',
        type: 'one_on_one',
        participant_id: state.focus,
        starts_at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
      });
      await api('/meetings/' + m.id + '/notes', 'POST', { content: t });
      state.noteCache[m.id] = t;
    }, 'Заметка сохранена');
  }
  if (a === 'submitgoal' && state.role === 'lead') {
    const t = val('gTitle'),
      d = $('gDate').value;
    if (!t || !d) {
      toast('Заполни цель и срок');
      return;
    }
    return run(
      () => api('/goals', 'POST', { intern_id: $('gPerson').value, title: t, deadline: d }),
      'Цель добавлена',
    );
  }
  if (k === 'taskconfirm')
    return run(() => api('/tasks/' + id, 'PUT', { action: 'confirm' }), 'Шаг подтверждён');
  if (k === 'taskreturn')
    return run(() => api('/tasks/' + id, 'PUT', { action: 'return' }), 'Шаг возвращён стажёру');
  if (k === 'askstep') {
    askStep(id);
    return;
  }
  if (a === 'digest-refresh' && state.role === 'intern') {
    aiPost('/proactive/digest', 'digest', 'Дайджест обновлён');
    return;
  }
  if (a === 'agenda-refresh' && state.role === 'mentor') {
    aiPost('/proactive/agenda', 'agenda', 'Повестка собрана');
    return;
  }
  if (k === 'answer') {
    const t = val('ans-' + id),
      kb = !!($('kb-' + id) && $('kb-' + id).checked);
    if (!t) {
      toast('Напиши ответ');
      return;
    }
    return run(
      () => api('/mentor/questions/' + id + '/answer', 'POST', { answer: t, add_to_kb: kb }),
      kb ? 'Ответ отправлен и добавлен в базу знаний' : 'Ответ отправлен стажёру',
    );
  }
  if (k === 'goal' && state.role === 'lead') {
    const g = state.goals.find((x) => x.id === id);
    if (!g) return;
    const i = GORDER.indexOf(g.raw),
      ns = GORDER[Math.min(2, Math.max(0, i + (dir === 'next' ? 1 : -1)))];
    return run(
      () =>
        api('/goals/' + id, 'PUT', {
          title: g.title,
          description: g.description,
          deadline: g.deadlineRaw,
          status: ns,
        }),
      'Статус цели обновлён',
    );
  }
}

/* ---------- события интерфейса ---------- */
$('role').addEventListener('change', (e) => switchRole(e.target.value));
$('reset').addEventListener('click', () => {
  if (confirm('Очистить историю чата в этом браузере? Данные в бэкенде не изменятся.')) {
    state.chat = state.chat.slice(0, 1);
    state.aiConv = null;
    save();
    render();
    toast('История чата очищена');
  }
});
$('closeModal').onclick = closeModal;
$('modal').addEventListener('click', (e) => {
  if (e.target === $('modal')) closeModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal();
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act],[data-page],[data-ask]');
  if (!b) return;
  if (b.dataset.page) {
    state.page = b.dataset.page;
    render();
  } else if (b.dataset.act) act(b.dataset.act);
  else if (b.dataset.ask) {
    sendChat(b.dataset.ask);
  }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'personSelect') {
    state.focus = e.target.value;
    render();
  } else if (e.target.dataset.task) {
    if (state.role !== 'intern') return;
    const t = state.tasks.find((x) => x.id === e.target.dataset.task);
    if (t)
      run(
        () => api('/tasks/' + t.id, 'PUT', { action: 'complete' }),
        t.category && ['learning', 'organization', 'team'].includes(t.category) && !t.byMentor
          ? 'Шаг выполнен'
          : 'Отмечено. Ждёт подтверждения наставника',
      );
  }
});

/* ---------- чат с AI-buddy ---------- */
function aiUser() {
  return ROLE_USER.intern;
}
/* ---------- Markdown в ответах помощника: сначала экранируем HTML, потом размечаем ---------- */
function mdInline(s) {
  const codes = [];
  s = esc(s).replace(/`([^`\n]+)`/g, (_, c) => {
    codes.push(c);
    return '\u0000' + (codes.length - 1) + '\u0000';
  });
  s = s
    .replace(
      /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,
      (_, t, u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`,
    )
    .replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_\n]+?)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~([^~\n]+?)~~/g, '<del>$1</del>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[+i]}</code>`);
}
function md(src) {
  const lines = String(src || '')
    .replace(/\r/g, '')
    .split('\n');
  let out = '',
    i = 0;
  const sep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l),
    isTable = (k) => lines[k].includes('|') && k + 1 < lines.length && sep(lines[k + 1]);
  const cells = (l) =>
    l
      .trim()
      .replace(/^\||\|$/g, '')
      .split('|')
      .map((c) => mdInline(c.trim()));
  const LI = /^(\s*)([-*•+]|\d+[.)])\s+(.*)$/;
  while (i < lines.length) {
    const l = lines[i];
    if (/^\s*```/.test(l)) {
      const code = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        code.push(lines[i]);
        i++;
      }
      i++;
      out += `<pre><code>${esc(code.join('\n'))}</code></pre>`;
      continue;
    }
    if (!l.trim()) {
      i++;
      continue;
    }
    const h = l.match(/^\s*(#{1,6})\s+(.*)$/);
    if (h) {
      out += `<div class="md-h md-h${Math.min(h[1].length, 3)}">${mdInline(h[2].replace(/\s*#+\s*$/, ''))}</div>`;
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) {
      out += '<hr>';
      i++;
      continue;
    }
    if (isTable(i)) {
      const head = cells(l);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(cells(lines[i]));
        i++;
      }
      out += `<div class="md-table"><table><thead><tr>${head.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      continue;
    }
    if (/^\s*>/.test(l)) {
      const q = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        q.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      out += `<blockquote>${md(q.join('\n'))}</blockquote>`;
      continue;
    }
    const m = l.match(LI);
    if (m) {
      const ordered = /\d/.test(m[2]),
        start = ordered ? parseInt(m[2], 10) : 1,
        items = [];
      while (i < lines.length) {
        const mm = lines[i].match(LI);
        if (mm && (/\d/.test(mm[2]) === ordered || mm[1].length >= 2)) {
          items.push({ sub: mm[1].length >= 2, text: mm[3] });
          i++;
        } else if (items.length && /^\s{2,}\S/.test(lines[i])) {
          items[items.length - 1].text += ' ' + lines[i].trim();
          i++;
        } else break;
      }
      const tag = ordered ? 'ol' : 'ul';
      out += `<${tag}${ordered && start !== 1 ? ` start="${start}"` : ''}>${items.map((x) => `<li${x.sub ? ' class="md-sub"' : ''}>${mdInline(x.text)}</li>`).join('')}</${tag}>`;
      continue;
    }
    const p = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(#{1,6}\s|```|>)/.test(lines[i]) &&
      !LI.test(lines[i]) &&
      !isTable(i)
    ) {
      p.push(mdInline(lines[i].trim()));
      i++;
    }
    if (!p.length) {
      p.push(mdInline(l.trim()));
      i++;
    }
    out += `<p>${p.join('<br>')}</p>`;
  }
  return out;
}
const bubbleText = (m) => (m.from === 'assistant' ? `<div class="md">${md(m.text)}</div>` : esc(m.text));
function chatExtras(m) {
  let h = '';
  if (m.status) h += `<span class="ai-status">${esc(m.status)}</span>`;
  if (m.sources && m.sources.length) {
    const uniq = [
      ...new Set(
        m.sources.map((x) => (x.title || '') + (x.section && x.section !== x.title ? ' → ' + x.section : '')),
      ),
    ];
    h += `<div class="ai-sources">Источник: ${uniq.map(esc).join('; ')}</div>`;
  }
  (m.actions || []).forEach((a) => {
    const f = Object.entries(a.fields || {})
      .map(([k, v]) => `<div><b>${esc(k)}:</b> ${esc(v)}</div>`)
      .join('');
    const st =
      a.state === 'confirmed'
        ? `<div class="ai-done">✓ ${esc(a.result || 'Отправлено')}</div>`
        : a.state === 'cancelled'
          ? `<div class="ai-muted">Отменено</div>`
          : a.state === 'error'
            ? `<div class="ai-err">${esc(a.result || 'Ошибка')}</div>`
            : `<div class="ai-btns"><button class="btn" data-chat-act="confirm:${esc(a.action_id)}">Подтвердить</button><button class="btn light" data-chat-act="cancel:${esc(a.action_id)}">Отменить</button></div>`;
    h += `<div class="ai-card"><strong>${esc(a.summary || 'Черновик')}</strong>${f}${st}</div>`;
  });
  if (m.error)
    h += `<div class="ai-err">${esc(m.error)} <button class="linkbutton" data-chat-act="retry:${esc(m.retry || '')}">Повторить</button></div>`;
  return h;
}
function scrollChat() {
  const c = $('chatLog');
  if (c) c.scrollTop = c.scrollHeight;
}
function paintLast() {
  const log = $('chatLog');
  if (!log) {
    render();
    return;
  }
  const m = state.chat[state.chat.length - 1],
    el = log.lastElementChild;
  if (el) el.innerHTML = `<span class="sender">Пульс</span>${bubbleText(m)}${chatExtras(m)}`;
  scrollChat();
}
let chatBusy = false;
async function sendChat(q) {
  q = q.trim();
  if (!q || chatBusy) return;
  chatBusy = true;
  state.chat.push({ from: 'user', text: q });
  const m = { from: 'assistant', text: '', status: 'Думаю…', sources: [], actions: [] };
  state.chat.push(m);
  state.chat = state.chat.slice(-24);
  render();
  scrollChat();
  try {
    const res = await fetch(AI_URL + '/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-ID': aiUser() },
      body: JSON.stringify({ message: q, conversation_id: state.aiConv || undefined }),
    });
    if (!res.ok) {
      let d = {};
      try {
        d = await res.json();
      } catch (e) {}
      if (res.status === 404 && state.aiConv) {
        state.aiConv = null;
      }
      throw new Error(d.detail || 'Ошибка ' + res.status);
    }
    const reader = res.body.getReader(),
      dec = new TextDecoder();
    let buf = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const parts = buf.split('\n\n');
      buf = parts.pop();
      for (const part of parts) {
        const ev = (part.match(/^event: (.*)$/m) || [])[1];
        let data = {};
        try {
          data = JSON.parse((part.match(/^data: (.*)$/m) || [])[1] || '{}');
        } catch (e) {}
        if (ev === 'conversation') state.aiConv = data.conversation_id;
        else if (ev === 'status') m.status = data.text;
        else if (ev === 'token') {
          m.text += data.text;
          m.status = '';
        } else if (ev === 'sources') m.sources = data;
        else if (ev === 'action_draft') m.actions.push({ ...data, state: 'pending' });
        else if (ev === 'error') {
          m.error = data.message || 'Ошибка модели';
          m.retry = q;
        } else if (ev === 'done') m.status = '';
        paintLast();
      }
    }
  } catch (e) {
    m.status = '';
    m.text = respond(q);
    m.error = 'AI-сервис недоступен (' + e.message + ').';
    m.retry = q;
  }
  chatBusy = false;
  save();
  render();
  scrollChat();
}
async function chatAction(kind, id) {
  const m = state.chat.find((x) => (x.actions || []).some((a) => a.action_id === id));
  if (!m) return;
  const a = m.actions.find((x) => x.action_id === id);
  try {
    const res = await fetch(`${AI_URL}/chat/actions/${encodeURIComponent(id)}/${kind}`, {
      method: 'POST',
      headers: { 'X-User-ID': aiUser() },
    });
    const d = await res.json();
    if (!res.ok) throw new Error(d.detail || 'Ошибка ' + res.status);
    a.state = kind === 'confirm' ? 'confirmed' : 'cancelled';
    a.result =
      kind === 'confirm'
        ? d.type === 'mentor_question'
          ? 'Вопрос отправлен наставнику'
          : 'Заявка отправлена наставнику'
        : '';
    if (kind === 'confirm') {
      toast(a.result);
      sync();
    }
  } catch (e) {
    a.state = 'error';
    a.result = e.message;
  }
  save();
  render();
  scrollChat();
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-chat-act]');
  if (!b) return;
  e.preventDefault();
  const [k, ...rest] = b.dataset.chatAct.split(':');
  const v = rest.join(':');
  if (k === 'retry') {
    if (v) sendChat(v);
  } else chatAction(k, v);
});
document.addEventListener('submit', (e) => {
  if (e.target.id === 'chatForm') {
    e.preventDefault();
    sendChat($('chatInput').value);
  }
});

/* ---------- старт и фоновое обновление ---------- */
render();
sync();
setInterval(() => {
  if (document.hidden || modalOpen() || chatBusy || state.page === 'chat' || state.page === 'questions')
    return;
  const a = document.activeElement;
  if (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return;
  sync();
}, 15000);

export {
  esc,
  arr,
  dmy,
  dm,
  initials,
  sysName,
  api,
  mapPerson,
  mapTask,
  mapReq,
  mapGoal,
  nameOf,
  who,
  roleOf,
  dmt,
  sync,
  render,
  act,
  switchRole,
  mdInline,
  md,
  bubbleText,
  chatExtras,
  sendChat,
  chatAction,
  aiPost,
  askStep,
  lastAI,
  pct,
  left,
  pendingMine,
  statusClass,
  respond,
  state,
  save,
};
