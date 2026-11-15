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
  'ai.digest.sent': 'AI-buddy прислал утренний дайджест',
  'ai.overdue.sent': 'AI-buddy напомнил о просроченных шагах',
  'ai.agenda.sent': 'AI-buddy собрал повестку 1:1',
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
    chat: [],
    aiConv: null,
    noteCache: {},
    open: null,
    calMonth: 0,
  },
  ui,
  blank(),
);
/* Приветствие больше не хранится в истории (раньше оно было первым сообщением, а после обрезки
 * истории до 24 сообщений «первым» становилось любое старое — и оно переживало очистку чата). */
state.chat = (Array.isArray(state.chat) ? state.chat : []).filter(
  (m) => !(m.from === 'assistant' && /^Привет! Я AI-buddy\./.test(m.text || '')),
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
        open: state.open,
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
    startRaw: p.start_date || '',
    done: p.Done,
    total: p.Total,
  };
}
/* Шаг наставника к цели руководителя хранится в названии: «Шаг (цель: Название цели)». */
const GOAL_TAG = /\s*\(цель: (.+)\)$/;
function mapTask(t) {
  const g = String(t.title || '').match(GOAL_TAG);
  return {
    id: t.id,
    person: t.intern_id || t.user_id,
    title: g ? t.title.replace(GOAL_TAG, '') : t.title,
    goal: g ? g[1] : '',
    subs: arr(t.subtasks),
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
    from: f.date_from || '',
    to: f.date_to || f.date_from || '',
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
/* Период цели хранится в начале описания: «Период: 2026-11-16 — 2026-12-31. Критерии». */
const PERIOD = /^Период: (\d{4}-\d\d-\d\d) — (\d{4}-\d\d-\d\d)\.?\s*/;
function mapGoal(g) {
  const pm = String(g.description || '').match(PERIOD);
  return {
    id: g.id,
    person: g.intern_id,
    title: g.title,
    description: g.description || '',
    period: pm ? `${dmy(pm[1])} — ${dmy(pm[2])}` : '',
    criteria: String(g.description || '').replace(PERIOD, ''),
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
      const [ctx, t, ab, ac, g, q, acc, mt] = await Promise.all([
        api('/users/' + D.me.id + '/context'),
        api('/tasks'),
        api('/absences'),
        api('/access-requests'),
        api('/goals').catch(() => []),
        api('/questions'),
        api('/tracks/me/access'),
        api('/meetings').catch(() => []),
      ]);
      D.meetings = arr(mt);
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
        D.tasks = ctxs.flatMap((c) => arr(c && c.tasks)); // шаги стажёров — для «Команды» как у наставника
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
    if (state.open && !state.people.some((p) => p.id === state.open)) state.open = null;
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
    : ['Отклонена', 'Возвращена', 'Возвращено', 'Под риском', 'Долг'].includes(s)
      ? 'orange'
      : ['У наставника', 'У руководителя', 'В работе', 'Ждёт подтверждения'].includes(s)
        ? 'blue'
        : '';
const status = (s) => `<span class="tag ${statusClass(s)}">${esc(s)}</span>`;
const title = (eyebrow, heading) =>
  `<div class="hero"><div><div class="eyebrow">${eyebrow}</div><h1 class="headline">${heading}</h1></div></div>`;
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
const firstName = (n) => esc(String(n || '').split(' ')[0]);

/* ---------- даты: сроки этапов считаются от даты старта стажёра ---------- */
const WHEN_DAYS = { W1: 7, W2: 14, W3: 21, W4: 28, M1: 30, M2: 60, M3: 90 };
const now = () => new Date(window.PULSE_TODAY || Date.now());
const pad = (n) => String(n).padStart(2, '0');
const dkey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDT = (s) => {
  if (!s) return null;
  let v = String(s).trim();
  if (/^\d{4}-\d\d-\d\d$/.test(v)) v += 'T12:00:00';
  v = v.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00');
  const d = new Date(v);
  return isNaN(d) ? null : d;
};
const addDays = (d, n) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
const daysSince = (s) => Math.round((parseDT(dkey(now())) - s) / 864e5); // 0 — день старта
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const startOf = (id) => parseDT((state.people.find((p) => p.id === id) || {}).startRaw);
function dueOf(t) {
  const s = startOf(t.person),
    n = WHEN_DAYS[t.when];
  return s && n ? addDays(s, n - 1) : null; // последний день этапа
}
/* Текущий этап: первый, чей срок ещё не прошёл. Долг — незакрытый шаг прошедшего этапа. */
function currentPhase(id) {
  const tt = tasks(id),
    list = WHEN_ORDER.filter((w) => tt.some((t) => t.when === w)),
    s = startOf(id);
  if (!list.length) return '';
  if (!s) return list[0];
  const d = daysSince(s);
  return list.find((w) => !(w in WHEN_DAYS) || WHEN_DAYS[w] > d) || list[list.length - 1];
}
const isDebt = (t) => {
  if (t.done || t.status === 'done_by_intern') return false;
  const due = dueOf(t);
  return !!due && dkey(due) < dkey(now());
};
const debts = (id) => tasks(id).filter(isDebt);

/* ---------- экраны ---------- */
function navItems() {
  const q = state.questions.filter((x) => !x.answer).length;
  return state.role === 'intern'
    ? [
        ['home', '', 'Главная'],
        ['chat', '', 'Помощник'],
        ['onboard', '', 'Маршрут адаптации'],
        ['requests', '', 'Мои заявки'],
      ]
    : state.role === 'mentor'
      ? [
          ['home', '', 'Главная'],
          ['people', '', 'Стажёры'],
          ['requests', '', 'Заявки'],
          ['questions', q, 'Вопросы'],
          ['notes', '', 'Встречи'],
        ]
      : [
          ['home', '', 'Главная'],
          ['people', '', 'Команда'],
          ['goals', '', 'Цели'],
          ['requests', '', 'Согласования'],
          ['notes', '', 'Встречи'],
        ];
}
function setPage(p) {
  if (state.page !== p) {
    state.phaseOpen = null; // в маршрут заходим с открытым текущим этапом
    state.calDay = null;
  }
  const moved = state.page !== p;
  state.page = p;
  render();
  if (moved) window.scrollTo?.(0, 0);
}
function switchRole(role) {
  state.role = role;
  state.page = 'home';
  state.focus = role === 'intern' ? 'intern-1' : state.focus;
  state.open = null;
  state.phaseOpen = null;
  state.calMonth = 0;
  state.calDay = null;
  Object.assign(state, blank());
  save();
  render();
  sync();
}
function render() {
  const role = state.role,
    nav = navItems();
  if (state.page !== 'profile' && !nav.some((x) => x[0] === state.page)) state.page = 'home';
  $('role').value = role;
  const cnt = { requests: pendingMine().length };
  $('nav').innerHTML = nav
    .map((x) => {
      const c = x[1] || (x[0] === 'requests' && role !== 'intern' ? cnt.requests : 0);
      return `<button data-page="${x[0]}" class="${state.page === x[0] ? 'active' : ''}">${x[2]}${c ? ` <span class="count">${c}</span>` : ''}</button>`;
    })
    .join('');
  $('breadcrumb').textContent =
    state.page === 'profile' ? 'Профиль' : nav.find((x) => x[0] === state.page)[2];
  $('env').textContent = !state.loaded ? 'Загрузка…' : state.live ? 'Данные из API' : 'API недоступен';
  $('profileLink').classList.toggle('active', state.page === 'profile');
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
    onboard: onboarding,
    chat,
    requests: requestPage,
    people: peopleView,
    notes,
    goals: goalsView,
    questions: questionsView,
    profile: profileView,
  };
  $('content').innerHTML = banner() + (view[state.page] || internHome)();
  save();
}

/* ---------- календарь: шаги и долги, встречи, уведомления, отсутствия, сроки целей ---------- */
const KINDL = {
  task: 'Срок шага',
  debt: 'Долг',
  meeting: 'Встреча',
  notif: 'Уведомление',
  goal: 'Срок цели',
  absence: 'Отсутствие',
};
function meetingItems(list, out) {
  list.forEach((m) => {
    const d = parseDT(m.starts_at);
    if (d)
      out.push({
        date: dkey(d),
        kind: 'meeting',
        text: `${m.title} · ${hm(d)}${state.role === 'intern' ? '' : ' · ' + nameOf(m.participant_id)}`,
      });
  });
}
function absenceItems(reqs, out) {
  reqs
    .filter(
      (r) => r.type === 'absences' && ['submitted', 'mentor_confirmed', 'approved', 'issued'].includes(r.raw),
    )
    .forEach((r) => {
      const to = parseDT(r.to) || parseDT(r.from);
      for (let d = parseDT(r.from), i = 0; d && d <= to && i < 31; d = addDays(d, 1), i++)
        out.push({
          date: dkey(d),
          kind: 'absence',
          text: `${r.kind.split(' · ')[0]}${state.role === 'intern' ? '' : ' · ' + nameOf(r.person)} — ${r.status.toLowerCase()}`,
        });
    });
}
function internCal() {
  const id = state.focus,
    out = [];
  tasks(id).forEach((t) => {
    const due = !t.done && dueOf(t);
    if (due)
      out.push({
        date: dkey(due),
        kind: isDebt(t) ? 'debt' : 'task',
        text: (isDebt(t) ? 'Долг: ' : '') + t.title,
      });
  });
  meetingItems(
    state.meetings.filter((m) => m.participant_id === id),
    out,
  );
  state.notifs.forEach((n) => {
    const d = parseDT(n.created_at);
    if (d)
      out.push({
        date: dkey(d),
        kind: 'notif',
        text: /^ai\./.test(n.type)
          ? n.type === 'ai.overdue'
            ? 'AI-buddy: напоминание о просрочках'
            : 'AI-buddy: утренний дайджест'
          : n.text,
      });
  });
  absenceItems(requests(id), out);
  return out;
}
function staffCal() {
  const out = [];
  meetingItems(state.meetings, out);
  absenceItems(state.requests, out);
  if (state.role === 'lead')
    state.goals.forEach((g) => {
      if (g.deadlineRaw)
        out.push({ date: g.deadlineRaw, kind: 'goal', text: `${g.title} · ${nameOf(g.person)}` });
    });
  return out;
}
function calendarHTML(items, heading) {
  const t = now(),
    base = new Date(t.getFullYear(), t.getMonth() + (state.calMonth || 0), 1),
    y = base.getFullYear(),
    m = base.getMonth(),
    lead = (base.getDay() + 6) % 7,
    days = new Date(y, m + 1, 0).getDate(),
    today = dkey(t),
    sel = state.calDay,
    by = {};
  items.forEach((i) => (by[i.date] = by[i.date] || []).push(i));
  let cells = '<div class="cal-cell blank"></div>'.repeat(lead);
  for (let d = 1; d <= days; d++) {
    const k = `${y}-${pad(m + 1)}-${pad(d)}`,
      list = by[k] || [];
    cells += `<button class="cal-cell${k === today ? ' today' : ''}${k === sel ? ' sel' : ''}${list.length ? ' has' : ''}" data-act="day:${k}" aria-label="${dmy(k)}: событий ${list.length}"><span class="cal-num">${d}</span><span class="cal-dots">${list
      .slice(0, 3)
      .map((i) => `<i class="k-${i.kind}"></i>`)
      .join('')}${list.length > 3 ? `<em>+${list.length - 3}</em>` : ''}</span></button>`;
  }
  const kinds = Object.keys(KINDL).filter((k) => items.some((i) => i.kind === k)),
    side = sel
      ? by[sel] || []
      : items
          .filter((i) => i.date >= today)
          .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
          .slice(0, 7);
  return `<section class="panel cal"><div class="section-head"><h2>${heading}</h2><div class="cal-nav"><button data-act="cal:-1" aria-label="Предыдущий месяц">‹</button><span>${base.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' })}</span><button data-act="cal:1" aria-label="Следующий месяц">›</button></div></div><div class="cal-grid"><div><div class="cal-week">${['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((x) => `<span>${x}</span>`).join('')}</div><div class="cal-days">${cells}</div><div class="cal-legend">${kinds.map((k) => `<span><i class="k-${k}"></i>${KINDL[k]}</span>`).join('')}</div></div><div class="cal-side"><div class="cal-side-head"><strong>${sel ? dmy(sel) : 'Ближайшее'}</strong>${sel ? '<button class="linkbutton" data-act="day:">Показать ближайшее</button>' : ''}</div>${
    side
      .map(
        (i) =>
          `<div class="cal-item k-${i.kind}"><span>${esc(i.text)}</span><small>${sel ? KINDL[i.kind] : dm(i.date) + ' · ' + KINDL[i.kind]}</small></div>`,
      )
      .join('') || `<div class="empty">${sel ? 'На этот день ничего нет.' : 'Ничего не запланировано.'}</div>`
  }</div></div></section>`;
}

/* ---------- стажёр: главная с инструкцией, командой и календарём ---------- */
const GUIDE = [
  [
    'go:chat',
    'Помощник',
    'Спроси своими словами или выбери сценарий: оформить заявление, получить доступы, узнать следующий шаг, передать вопрос наставнику. Заявку помощник готовит черновиком — она уходит только после твоего «Подтвердить».',
  ],
  [
    'go:onboard',
    'Маршрут адаптации',
    'Чек-лист стажировки по неделям и месяцам. Открыта текущая неделя — нажми на другую, чтобы раскрыть её шаги. Отмечай выполненное, у каждого шага есть «Спросить AI».',
  ],
  [
    'go:requests',
    'Мои заявки',
    'Отгулы, отпуска и доступы с текущим статусом и твои вопросы наставнику. Нажми на заявку — увидишь, кто и когда её рассматривал.',
  ],
  [
    'go:profile',
    'Профиль',
    'Личная статистика: прогресс по этапам, долги, заявки и цели. Открывается по клику на твоё имя внизу меню.',
  ],
];
const FLOW = [
  ['Спроси', 'помощника в чате или выбери готовый сценарий'],
  ['Проверь черновик', 'помощник собирает заявку — подтверди или отмени'],
  ['Наставник и руководитель', 'наставник подтверждает, руководитель согласует'],
  ['Получи результат', 'статус в «Моих заявках» и уведомление в календаре'],
];
const CONTACTS = [
  [
    'mentor',
    'Наставник',
    'Первая задача, ревью и обратная связь, вопросы, которых нет в базе знаний. Подтверждает заявки и рабочие шаги.',
  ],
  [
    'lead',
    'Руководитель',
    'Цели стажировки и ожидания по результату. Согласует отгулы и доступы после наставника.',
  ],
  ['hr_bp', 'HR BP', 'Оформление, отпуск и больничный, экватор и выпускной, вопросы о стажировке в целом.'],
];
function internHome() {
  const p = mine(),
    c = state.ctx || {};
  return (
    title('Avito Start · Пульс', `Привет, ${firstName(p.name)}!`) +
    `<section class="panel intro"><div class="section-head"><h2>Что такое Пульс</h2></div><p class="intro-text">Пульс — рабочее место стажёра Avito Start. Здесь твой маршрут адаптации, AI-помощник, который отвечает по базе знаний команды и оформляет заявки, и связь с наставником. Наставник и руководитель видят твой прогресс и заявки у себя — отдельно ничего докладывать не нужно.</p><div class="flow">${FLOW.map((f, i) => `<div class="flow-step"><b>${i + 1}</b><div><strong>${f[0]}</strong><span>${f[1]}</span></div></div>`).join('')}</div><div class="overline" style="margin:22px 0 10px">Разделы и как ими пользоваться</div><div class="guide">${GUIDE.map((g) => `<button class="guide-card" data-act="${g[0]}"><strong>${g[1]} <span>↗</span></strong><span>${g[2]}</span></button>`).join('')}</div></section><div class="spacer"></div>` +
    `<section class="panel"><div class="section-head"><h2>Твоя команда</h2></div><div class="contacts">${CONTACTS.map(
      ([k, r, d]) => {
        const n = (c[k] && c[k].name) || (k === 'mentor' ? p.mentor : '—');
        return `<div class="contact"><div class="avatar">${initials(n)}</div><div><div class="overline">${r}</div><strong>${esc(n)}</strong><p>${d}</p></div></div>`;
      },
    ).join('')}</div></section><div class="spacer"></div>` +
    calendarHTML(internCal(), 'Календарь: задачи и уведомления') +
    '<div class="spacer"></div>' +
    digestPanel()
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
function aiCard(kind, heading, n, empty, btnLabel, act) {
  const busy = state.aiBusy === kind;
  return `<section class="panel aicard"><div class="section-head"><h2>${heading}</h2><span class="overline">${n ? 'AI-buddy · ' + aiWhen(n) : 'ИИ-крон'}</span></div>${n ? `<div class="md">${md(n.text)}</div>` : `<p class="small muted" style="margin:0">${empty}</p>`}<div class="aicard-foot"><button class="btn light" data-act="${act}" ${busy ? 'disabled' : ''}>${busy ? 'Собираю…' : btnLabel}</button></div></section><div class="spacer"></div>`;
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
  const sub = t.subs.length ? ` Подпункты: ${t.subs.join(' · ').slice(0, 400)}.` : '';
  setPage('chat');
  sendChat(
    `Что нужно сделать на шаге «${t.title}» (${t.phase})?${sub} Объясни по шагам: с чего начать, где найти материалы и кто поможет.`,
  );
}
function askDebts() {
  const list = debts(state.focus);
  if (!list.length) return;
  setPage('chat');
  sendChat(
    `У меня долги по маршруту адаптации: ${list
      .slice(0, 8)
      .map((t) => `«${t.title}» (${t.phase})`)
      .join(', ')}. С чего начать и как закрыть их быстрее?`,
  );
}

/* ---------- маршрут: этапы-аккордеоны, как в Excel-чек-листе ---------- */
function phaseOpen(w, id) {
  const o = state.phaseOpen;
  return o && o.id === id ? !!o.open[w] : w === currentPhase(id);
}
function togglePhase(w) {
  const id = state.role === 'intern' ? state.focus : state.open;
  if (!state.phaseOpen || state.phaseOpen.id !== id)
    state.phaseOpen = { id, open: { [currentPhase(id)]: true } };
  state.phaseOpen.open[w] = !state.phaseOpen.open[w];
  render();
}
const subsHTML = (t) =>
  t.subs.length ? `<ol class="subs">${t.subs.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : '';
const metaHTML = (t) =>
  [CAT[t.category], t.byMentor ? 'от наставника' : '', t.goal ? `цель «${t.goal}»` : '']
    .filter(Boolean)
    .map(esc)
    .join(' · ');
const stepStatus = (t) => (isDebt(t) ? 'Долг' : TS[t.status]);
function taskHTML(t) {
  const locked = t.status === 'confirmed' || t.status === 'done_by_intern';
  return `<div class="taskrow"><input aria-label="Отметить ${esc(t.title)}" type="checkbox" data-task="${t.id}" ${locked ? 'checked disabled' : ''}><div><strong>${esc(t.title)}</strong>${subsHTML(t)}<small>${metaHTML(t)}</small><button type="button" class="askai" data-act="askstep:${t.id}" title="Открыть чат и спросить AI-buddy, что нужно сделать на этом шаге">Спросить AI, что тут сделать ↗</button></div>${status(stepStatus(t))}</div>`;
}
function stepRow(t) {
  const can = state.role === 'mentor' && t.status === 'done_by_intern';
  return `<div class="taskrow"><div class="stepicon">${t.done ? '✓' : t.status === 'done_by_intern' ? '◐' : '○'}</div><div><strong>${esc(t.title)}</strong>${subsHTML(t)}<small>${metaHTML(t)}</small></div><div class="action-row">${status(stepStatus(t))}${can ? `<button class="linkbutton" data-act="taskconfirm:${t.id}">Подтвердить</button><button class="linkbutton" data-act="taskreturn:${t.id}">Вернуть</button>` : ''}</div></div>`;
}
function routeHTML(id) {
  const tt = tasks(id),
    cur = currentPhase(id),
    s = startOf(id),
    list = WHEN_ORDER.filter((w) => tt.some((t) => t.when === w));
  if (!list.length) return '<div class="empty">Маршрут пока пуст.</div>';
  return list
    .map((w) => {
      const items = tt.filter((t) => t.when === w),
        done = items.filter((t) => t.done).length,
        late = items.filter(isDebt).length,
        wait = state.role === 'intern' ? 0 : items.filter((t) => t.status === 'done_by_intern').length,
        open = phaseOpen(w, id),
        due = s && WHEN_DAYS[w] ? 'до ' + dm(dkey(addDays(s, WHEN_DAYS[w] - 1))) + ' · ' : '';
      return `<div class="phase${open ? ' open' : ''}${w === cur ? ' current' : ''}"><button class="phase-head" data-act="phase:${w}" aria-expanded="${open}"><span class="phase-arrow">${open ? '−' : '+'}</span><span class="phase-name">${WHEN[w]}</span>${w === cur ? '<span class="tag blue">сейчас</span>' : ''}${late ? `<span class="tag orange">долгов: ${late}</span>` : ''}${wait ? `<span class="tag blue">ждут подтверждения: ${wait}</span>` : ''}<span class="phase-meta">${due}${done} из ${items.length}</span><span class="phase-bar"><i style="width:${Math.round((done / items.length) * 100)}%"></i></span></button>${open ? `<div class="tasklist">${items.map((t) => (state.role === 'intern' ? taskHTML(t) : stepRow(t))).join('')}</div>` : ''}</div>`;
    })
    .join('');
}
function onboarding() {
  const p = mine(),
    tt = tasks(p.id),
    late = debts(p.id);
  return (
    title('Стажёр', 'Маршрут адаптации') +
    `<section class="panel"><div class="section-head"><h2>${pct(p.id)}% пройдено</h2><span class="overline">${tt.filter((t) => t.done).length} из ${tt.length} шагов</span></div><div class="meter"><i style="width:${pct(p.id)}%"></i></div></section><div class="spacer"></div>` +
    (late.length
      ? `<section class="panel debts"><div class="section-head"><h2>Долги с прошлых этапов · ${late.length}</h2>${btn('Спросить AI, как закрыть', 'askdebts', 'light')}</div><p class="debts-text">Срок этих шагов уже прошёл. Закрой их в первую очередь или обсуди с наставником на 1:1 — AI-buddy напоминает о них в утреннем дайджесте.</p><div class="tasklist">${late.map(taskHTML).join('')}</div></section><div class="spacer"></div>`
      : '') +
    `<section class="panel route">${routeHTML(p.id)}</section>`
  );
}

/* ---------- помощник: чат и четыре сценария ---------- */
const SCENARIOS = [
  [
    'Оформить заявление',
    'Отгул, отпуск или учёба',
    'Помоги оформить заявление на отсутствие: отгул, отпуск или учёбу. Что от меня нужно?',
  ],
  ['Получить доступы', 'Что нужно по направлению', 'Какие доступы мне нужны и как их получить?'],
  ['Что делать дальше', 'Следующий шаг маршрута', 'Что мне делать дальше?'],
  ['Передать вопрос наставнику', 'Если ответа нет в базе', 'Хочу передать вопрос наставнику.'],
];
function chat() {
  if (state.role !== 'intern') return '';
  return (
    title('Стажёр', 'Помощник') +
    `<section class="chat-window"><div class="chat-top"><strong>AI-buddy</strong><span class="tag green" id="aiBadge">отвечает по базе знаний команды</span></div><div class="chat-log" id="chatLog">${state.chat.length ? '' : '<div class="chat-empty"><strong>Привет! Я AI-buddy.</strong><span>Отвечаю по базе знаний команды, оформляю отгулы и доступы и подсказываю следующий шаг адаптации. Напиши вопрос или выбери сценарий ниже.</span></div>'}${state.chat.map((m) => `<div class="bubble ${m.from}"><span class="sender">${m.from === 'user' ? 'Вы' : 'AI-buddy'}</span>${bubbleText(m)}${chatExtras(m)}</div>`).join('')}</div><div class="scenarios">${SCENARIOS.map((s) => `<button data-ask="${esc(s[2])}"><strong>${s[0]}</strong><span>${s[1]}</span></button>`).join('')}</div><form class="chat-compose" id="chatForm"><input id="chatInput" maxlength="600" placeholder="Например: хочу отгул 27 ноября" required autocomplete="off"><button class="btn" type="submit">Отправить ↗</button></form></section>`
  );
}
function respond(q) {
  const a = q.toLowerCase(),
    next = tasks(state.focus).find((t) => !t.done);
  if (/доступ|jira|gitlab|confluence/.test(a))
    return 'Помощник сейчас недоступен. Список доступов по направлению подскажет наставник — или повтори запрос чуть позже.';
  if (/следующ|задач|делать|этап/.test(a))
    return next
      ? `Твой следующий шаг: «${next.title}». Отметить его можно в «Маршруте адаптации».`
      : 'Все шаги выполнены.';
  if (/отгул|отсут|отпуск|заявлен/.test(a))
    return 'Помощник сейчас недоступен, поэтому заявление оформить не получится. Повтори через пару минут или предупреди наставника.';
  return 'Помощник сейчас недоступен. Попробуй ещё раз чуть позже или задай вопрос наставнику на встрече 1:1.';
}

/* ---------- заявки ---------- */
function reqRow(r, intern) {
  return `<tr class="clickrow" data-act="request:${r.id}"><td><strong>${esc(r.id)}</strong></td>${intern ? '' : `<td>${esc(person(r.person).name)}</td>`}<td>${esc(r.kind)}</td><td>${esc(r.created)}</td><td>${status(r.status)}${r.ticket ? `<div class="tiny muted">${esc(r.ticket)}</div>` : ''}</td></tr>`;
}
function requestPage() {
  const lead = state.role === 'lead',
    intern = state.role === 'intern',
    rows = intern ? requests(state.focus) : state.requests,
    wait = pendingMine().length;
  let h =
    title(
      intern ? 'Стажёр' : lead ? 'Руководитель' : 'Наставник',
      intern ? 'Мои заявки' : lead ? 'Согласования' : 'Заявки стажёров',
    ) +
    `<section class="panel"><div class="section-head"><h2>${intern ? 'Заявки' : lead ? 'Ждут решения руководителя' : 'Подтверди и передай руководителю'}</h2>${intern ? '' : `<span class="stat-inline">${wait} ждут ${lead ? 'вашего согласования' : 'вашего решения'}</span>`}</div><div class="tablewrap"><table class="data-table"><thead><tr><th>Номер</th>${intern ? '' : '<th>Стажёр</th>'}<th>Тип запроса</th><th>Создана</th><th>Статус</th></tr></thead><tbody>${rows.map((r) => reqRow(r, intern)).join('') || `<tr><td colspan="5" class="empty">${intern ? 'Заявок ещё нет — их оформляет помощник.' : 'Заявок ещё нет'}</td></tr>`}</tbody></table></div></section>`;
  if (intern)
    h += `<div class="spacer"></div><section class="panel"><div class="section-head"><h2>Вопросы наставнику</h2><span class="overline">${state.questions.length}</span></div>${state.questions.map((q) => `<div class="person-row"><div><strong class="small">${esc(q.text)}</strong><div class="tiny muted">${q.answer ? 'Ответ: ' + esc(q.answer) + (q.add_to_kb ? ' · добавлен в базу знаний команды' : '') : 'Ждёт ответа наставника'}</div></div>${status(q.answer ? 'Выполнено' : 'У наставника')}</div>`).join('') || '<div class="empty">Вопросов пока нет.</div>'}</section>`;
  return h;
}

/* ---------- наставник и руководитель: главная ---------- */
function teamList(withMentor) {
  return (
    state.people
      .map(
        (p) =>
          `<div class="person-row"><div><strong class="small">${esc(p.name)}</strong><div class="tiny muted">${esc(p.track)} · с ${p.start}${withMentor ? ' · наставник ' + esc(p.mentor) : ''}${debts(p.id).length ? ` · <span class="debt-text">долгов: ${debts(p.id).length}</span>` : ''}</div></div><div class="pct"><strong>${pct(p.id)}%</strong><div class="meter thin"><i style="width:${pct(p.id)}%"></i></div></div><button class="linkbutton" data-act="open:${p.id}">Открыть ↗</button></div>`,
      )
      .join('') || '<div class="empty">Стажёров пока нет.</div>'
  );
}
function mentorHome() {
  return (
    title(
      `Наставник · ${esc((state.me || {}).team || '')}`,
      `Здравствуйте, ${firstName((state.me || {}).name)}!`,
    ) +
    `<div class="duo"><section class="panel"><div class="section-head"><h2>Траектории стажёров</h2>${btn('Все стажёры →', 'go:people', 'light')}</div>${teamList(false)}</section>${activity()}</div><div class="spacer"></div>` +
    calendarHTML(staffCal(), 'Календарь встреч') +
    '<div class="spacer"></div>' +
    agendaPanel()
  );
}
function leadHome() {
  return (
    title(
      `Руководитель · ${esc((state.me || {}).team || '')}`,
      `Здравствуйте, ${firstName((state.me || {}).name)}!`,
    ) +
    calendarHTML(staffCal(), 'Календарь: встречи, сроки целей, отсутствия') +
    `<div class="spacer"></div><div class="duo"><section class="panel"><div class="section-head"><h2>Стажёры и наставники</h2>${btn('Вся команда →', 'go:people', 'light')}</div>${teamList(true)}</section>${activity()}</div>`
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

/* ---------- стажёры / команда: карточки, по «Открыть» — шаги и цели здесь же ---------- */
function peopleView() {
  const mentor = state.role === 'mentor',
    open = state.people.find((p) => p.id === state.open);
  return (
    title(mentor ? 'Наставник' : 'Руководитель', mentor ? 'Стажёры' : 'Команда') +
    `<div class="people-overview">${state.people
      .map(
        (p) =>
          `<div class="student-card${open && open.id === p.id ? ' active' : ''}"><div class="overline">${esc(p.track)} / ${esc(p.team)}</div><h2>${esc(p.name)}</h2><p>Старт ${p.start} · Наставник ${esc(p.mentor)}</p><div class="row"><span class="tiny muted">Пройдено</span><strong>${pct(p.id)}%</strong></div><div class="progress"><i style="width:${pct(p.id)}%"></i></div><div class="row"><span class="tiny muted">${left(p.id)} шагов осталось · ${debts(p.id).length} долгов · ${goals(p.id).length} целей</span><button data-act="open:${p.id}">${open && open.id === p.id ? 'Свернуть ↑' : 'Открыть ↓'}</button></div></div>`,
      )
      .join('')}</div>${open ? '<div class="spacer"></div>' + traineeDetail(open) : ''}`
  );
}
function traineeDetail(p) {
  const mentor = state.role === 'mentor',
    gg = goals(p.id),
    linked = (g) => tasks(p.id).filter((t) => t.goal === g.title);
  return `<section class="panel detail" id="detail"><div class="section-head"><h2>${esc(p.name)} · ${pct(p.id)}%</h2><div class="action-row">${mentor ? btn('+ Назначить шаг', 'newtask') : btn('+ Цель', 'newgoal', 'light')}</div></div><div class="overline">Цели от руководителя</div>${
    gg
      .map(
        (g) =>
          `<div class="goalrow"><div><strong>${esc(g.title)}</strong><div class="tiny muted">${g.period ? 'Период ' + esc(g.period) : g.deadline ? 'До ' + esc(g.deadline) : ''}${g.criteria ? ' · ' + esc(g.criteria) : ''}</div>${
            linked(g).length
              ? `<div class="goal-tasks">${linked(g)
                  .map(
                    (t) =>
                      `<span class="${t.done ? 'done' : ''}">${t.done ? '✓' : '○'} ${esc(t.title)}</span>`,
                  )
                  .join('')}</div>`
              : mentor
                ? '<div class="tiny muted">Задач к цели пока нет — разбей её на шаги.</div>'
                : ''
          }</div><div class="action-row">${status(g.status)}${mentor ? `<button class="linkbutton" data-act="goaltask:${g.id}">+ Задача к цели</button>` : ''}</div></div>`,
      )
      .join('') || '<div class="empty">Целей пока нет.</div>'
  }<div class="overline" style="margin-top:24px">Маршрут адаптации</div><div class="route">${routeHTML(p.id)}</div></section>`;
}

/* ---------- профиль: личный кабинет со статистикой ---------- */
function profileView() {
  const me = state.me || {},
    role = state.role;
  const head = `<section class="panel profile-head"><div class="avatar big">${initials(me.name)}</div><div><h2>${esc(me.name || '—')}</h2><div class="muted">${esc($('job').textContent)}</div></div></section><div class="spacer"></div>`;
  if (role === 'intern') {
    const p = mine(),
      tt = tasks(p.id),
      req = requests(p.id),
      gg = goals(p.id),
      s = startOf(p.id),
      day = s ? Math.max(1, daysSince(s) + 1) : 0,
      qa = state.questions.filter((q) => q.answer).length;
    return (
      title('Личный кабинет', 'Профиль') +
      head.replace(
        '</div></section>',
        `<div class="tiny muted">Старт ${p.start}${day ? ' · день ' + day + ' стажировки' : ''} · наставник ${esc(p.mentor)}</div></div></section>`,
      ) +
      `<div class="metrics six">${met('Прогресс', pct(p.id) + '%', 'Подтверждено шагов')}${met('Шаги', tt.filter((t) => t.done).length + '/' + tt.length, 'Выполнено')}${met('Долги', debts(p.id).length, 'Просрочено')}${met('Заявки', req.filter((r) => !['issued', 'rejected'].includes(r.raw)).length + '/' + req.length, 'В работе / всего')}${met('Вопросы', qa + '/' + state.questions.length, 'С ответом / всего')}${met('Цели', gg.filter((x) => x.raw === 'achieved').length + '/' + gg.length, 'Выполнено')}</div>` +
      `<div class="duo"><section class="panel"><div class="section-head"><h2>Прогресс по этапам</h2></div>${WHEN_ORDER.filter(
        (w) => tt.some((t) => t.when === w),
      )
        .map((w) => {
          const it = tt.filter((t) => t.when === w),
            d = it.filter((t) => t.done).length;
          return `<div class="barrow"><span>${WHEN[w]}</span><div class="meter thin"><i style="width:${Math.round((d / it.length) * 100)}%"></i></div><b>${d}/${it.length}</b></div>`;
        })
        .join(
          '',
        )}</section><section class="panel"><div class="section-head"><h2>Цели</h2></div>${gg.map((g) => `<div class="person-row"><div><strong class="small">${esc(g.title)}</strong><div class="tiny muted">${g.period ? esc(g.period) : g.deadline ? 'До ' + esc(g.deadline) : ''}</div></div>${status(g.status)}</div>`).join('') || '<div class="empty">Цели пока не назначены.</div>'}</section></div>`
    );
  }
  const pp = state.people,
    avg = pp.length ? Math.round(pp.reduce((a, p) => a + pct(p.id), 0) / pp.length) : 0,
    late = pp.reduce((a, p) => a + debts(p.id).length, 0),
    toConfirm = state.tasks.filter((t) => t.status === 'done_by_intern').length,
    qn = state.questions.filter((q) => !q.answer).length;
  return (
    title('Личный кабинет', 'Профиль') +
    head +
    `<div class="metrics six">${met('Стажёров', pp.length, role === 'mentor' ? 'Под наставничеством' : 'В команде')}${met('Средний прогресс', avg + '%', 'По чек-листам')}${met('Долги', late, 'Просроченных шагов')}${met(role === 'mentor' ? 'На подтверждение' : 'На согласовании', role === 'mentor' ? toConfirm : pendingMine().length, role === 'mentor' ? 'Шагов стажёров' : 'Заявок')}${met(role === 'mentor' ? 'Вопросы' : 'Цели', role === 'mentor' ? qn : state.goals.filter((g) => g.raw !== 'achieved').length, role === 'mentor' ? 'Без ответа' : 'Активных')}${met('Встречи', state.meetings.length, 'Всего')}</div>` +
    `<section class="panel"><div class="section-head"><h2>Статистика по стажёрам</h2></div><div class="tablewrap"><table class="data-table"><thead><tr><th>Стажёр</th><th>Направление</th>${role === 'lead' ? '<th>Наставник</th>' : ''}<th>Прогресс</th><th>Шаги</th><th>Долги</th><th>Заявки в работе</th><th>Цели</th></tr></thead><tbody>${pp
      .map(
        (p) =>
          `<tr class="clickrow" data-act="open:${p.id}"><td><strong>${esc(p.name)}</strong></td><td>${esc(p.track)}</td>${role === 'lead' ? `<td>${esc(p.mentor)}</td>` : ''}<td>${pct(p.id)}%</td><td>${tasks(p.id).filter((t) => t.done).length}/${tasks(p.id).length || p.total || 0}</td><td>${debts(p.id).length}</td><td>${requests(p.id).filter((r) => !['issued', 'rejected'].includes(r.raw)).length}</td><td>${goals(p.id).filter((g) => g.raw === 'achieved').length}/${goals(p.id).length}</td></tr>`,
      )
      .join('')}</tbody></table></div></section>` +
    (role === 'mentor'
      ? `<div class="spacer"></div><section class="panel"><div class="section-head"><h2>База знаний команды</h2><span class="overline">Ответы наставника</span></div><div class="kbstats"><div><strong>${state.questions.filter((q) => q.add_to_kb).length}</strong><span>ответов добавлено в базу</span></div><div><strong>${state.kbFound}</strong><span>раз AI-buddy нашёл их для стажёров</span></div></div></section>`
      : '')
  );
}

function personSelect(p) {
  return `<select id="personSelect">${state.people.map((x) => `<option value="${x.id}" ${x.id === p.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`;
}
function questionsView() {
  const qs = state.questions.slice().sort((a, b) => !!a.answer - !!b.answer);
  return (
    title('Наставник', 'Вопросы стажёров') +
    `<section class="panel">${qs.map((q) => `<div class="person-row" style="display:block"><div class="overline">${esc(nameOf(q.intern_id))} · ${dm(q.created_at)}</div><p class="small" style="margin:8px 0 4px"><strong>${esc(q.text)}</strong></p>${q.context ? `<p class="tiny muted" style="margin:0 0 8px">Контекст: ${esc(q.context)}</p>` : ''}${q.answer ? `<div class="notice">Ответ: ${esc(q.answer)}</div><div style="margin-top:8px">${q.add_to_kb ? '<span class="tag green">В базе знаний команды</span>' : '<span class="tag">Только стажёру</span>'}</div>` : `<div class="field"><label for="ans-${q.id}">Ответ стажёру</label><textarea id="ans-${q.id}" maxlength="1000" placeholder="Ответ придёт стажёру уведомлением"></textarea></div><label class="kbchk" for="kb-${q.id}"><input type="checkbox" id="kb-${q.id}" checked><span><b>Добавить ответ в базу знаний команды</b><small>Следующий стажёр получит этот ответ сразу от AI-buddy, без повторного вопроса. Сними галочку, если ответ личный.</small></span></label><div style="margin-top:10px">${btn('Ответить', 'answer:' + q.id)}</div>`}</div>`).join('') || '<div class="empty">Вопросов пока нет.</div>'}</section>`
  );
}
const MTYPE = {
  one_on_one: 'Встреча 1:1',
  feedback: 'Обратная связь',
  goals: 'Обсуждение целей',
  equator: 'Экватор',
};
function notes() {
  const mentor = state.role === 'mentor',
    pp = mine(),
    mm = state.meetings
      .filter((m) => m.participant_id === pp.id)
      .sort((a, b) => (a.starts_at < b.starts_at ? 1 : -1));
  return (
    title(mentor ? 'Наставник' : 'Руководитель', 'Встречи') +
    `<div class="filterrow">${personSelect(pp)}${btn('+ Назначить встречу', 'newmeeting', mentor ? 'light' : '')}${mentor ? btn('+ Добавить запись 1:1', 'newnote') : ''}</div><section class="panel"><h2 style="font-size:17px">Встречи с ${esc(pp.name)}</h2>${
      mm
        .map((m) => {
          const d = parseDT(m.starts_at),
            future = d && d > now();
          return `<div class="person-row"><div><span class="overline">${esc(m.title)} / ${d ? dmy(dkey(d)) + ' ' + hm(d) : ''}${future ? ' · запланирована' : ''}</span><p class="small">${esc(state.noteCache[m.id] || (future ? 'Встреча в календаре' : mentor ? 'Заметка сохранена в бэкенде.' : 'Организатор: ' + nameOf(m.organizer_id)))}</p></div></div>`;
        })
        .join('') || '<div class="empty">Встреч ещё нет</div>'
    }</section>`
  );
}
function goalsView() {
  return (
    title('Руководитель', 'Цели') +
    `<div class="section-head"><h2>Цели стажёров на период</h2>${btn('+ Поставить цель', 'newgoal')}</div><p class="small muted" style="margin-top:-6px">Руководитель ставит общую цель на промежуток времени, наставник разбивает её на конкретные шаги в маршруте стажёра.</p><div class="board">${GORDER.map(
      (s, i) =>
        `<div class="board-col"><h3>${GS[s]} · ${state.goals.filter((x) => x.raw === s).length}</h3>${state.goals
          .filter((x) => x.raw === s)
          .map((g) => {
            const n = tasks(g.person).filter((t) => t.goal === g.title);
            return `<div class="ticket"><strong>${esc(g.title)}</strong><p>${esc(person(g.person).name)}${g.period ? ' · ' + esc(g.period) : g.deadline ? ' · до ' + esc(g.deadline) : ''}</p>${n.length ? `<p>Шагов от наставника: ${n.filter((t) => t.done).length}/${n.length}</p>` : ''}<div class="mini">${i > 0 ? `<button data-act="goal:${g.id}:prev">← ${GS[GORDER[i - 1]]}</button>` : ''}${i < 2 ? `<button data-act="goal:${g.id}:next">${GS[GORDER[i + 1]]} →</button>` : ''}</div></div>`;
          })
          .join('')}</div>`,
    ).join('')}</div>`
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
      )}</div>${role === 'lead' && r.raw === 'submitted' ? '<div class="notice" style="margin-top:14px">Заявку сначала подтверждает наставник.</div>' : ''}${canMentor || canLead ? `<div class="field"><label for="reqComment">${canMentor ? 'Комментарий (обязателен, если возвращаешь)' : 'Причина отказа (обязательна при отклонении)'}</label><textarea id="reqComment" maxlength="240"></textarea></div>` : ''}`,
    `${btn('Закрыть', 'close', 'light')}${canMentor ? btn('Вернуть стажёру', 'return:' + r.id, 'light') + btn('Подтвердить и передать руководителю', 'mconfirm:' + r.id) : ''}${canLead ? btn('Отклонить', 'reject:' + r.id, 'danger') + btn('Одобрить', 'approve:' + r.id) : ''}${canResubmit ? btn('Отправить снова', 'resubmit:' + r.id) : ''}`,
  );
}
function newTask(goalId = '') {
  const gg = goals(state.open);
  modal(
    goalId ? 'Задача к цели' : 'Назначить шаг',
    `<p class="tiny muted">Шаг появится в маршруте ${esc(person(state.open).name)}. После отметки стажёром его подтверждаешь ты.</p><div class="form-grid">${field('Название шага', 'tTitle')}<div class="field"><label for="tPhase">Этап</label><select id="tPhase">${WHEN_ORDER.map((w) => `<option value="${w}" ${w === currentPhase(state.open) ? 'selected' : ''}>${WHEN[w]}</option>`).join('')}</select></div><div class="field span2"><label for="tGoal">Цель руководителя</label><select id="tGoal"><option value="">Без цели</option>${gg.map((g) => `<option value="${g.id}" ${g.id === goalId ? 'selected' : ''}>${esc(g.title)}</option>`).join('')}</select></div><div class="field span2"><label for="tDesc">Пояснение (необязательно)</label><textarea id="tDesc" maxlength="200"></textarea></div></div>`,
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
function newMeeting() {
  const d = addDays(now(), 1);
  modal(
    'Назначить встречу',
    `<div class="form-grid"><div class="field span2"><label for="mPerson">Стажёр</label><select id="mPerson">${state.people.map((p) => `<option value="${p.id}" ${p.id === state.focus ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div><div class="field"><label for="mType">Формат</label><select id="mType">${Object.entries(
      MTYPE,
    )
      .map(([k, v]) => `<option value="${k}">${v}</option>`)
      .join(
        '',
      )}</select></div>${field('Тема (необязательно)', 'mTitle')}${field('Дата', 'mDate', dkey(d), 'date')}${field('Время', 'mTime', '11:00', 'time')}</div>`,
    `${btn('Отмена', 'close', 'light')}${btn('Назначить', 'submitmeeting')}`,
  );
}
function newGoal() {
  const s = now();
  modal(
    'Новая цель',
    `<p class="tiny muted">Общая цель на период. Наставник разобьёт её на конкретные шаги в маршруте стажёра.</p><div class="form-grid"><div class="field span2"><label for="gPerson">Стажёр</label><select id="gPerson">${state.people.map((p) => `<option value="${p.id}" ${p.id === state.open ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div><div class="field span2">${field('Ожидаемый результат', 'gTitle')}</div>${field('Начало периода', 'gFrom', dkey(s), 'date')}${field('Конец периода', 'gDate', '', 'date')}<div class="field span2"><label for="gCrit">Критерии (необязательно)</label><textarea id="gCrit" maxlength="300" placeholder="Как поймём, что цель достигнута"></textarea></div></div>`,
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
    setPage(a.split(':')[1]);
    return;
  }
  const [k, id, dir] = a.split(':');
  if (k === 'open') {
    // «Открыть» стажёра: карточка раскрывается на вкладке «Стажёры»/«Команда»
    const same = state.page === 'people' && state.open === id;
    state.open = same ? null : id;
    state.focus = id;
    state.phaseOpen = null;
    setPage('people');
    if (!same) document.getElementById('detail')?.scrollIntoView?.({ block: 'start' });
    return;
  }
  if (k === 'phase') return togglePhase(id);
  if (k === 'day') {
    state.calDay = id && state.calDay !== id ? id : null;
    render();
    return;
  }
  if (k === 'cal') {
    state.calMonth = (state.calMonth || 0) + Number(id);
    state.calDay = null;
    render();
    return;
  }
  if (a === 'askdebts') return askDebts();
  if (a === 'newtask' && state.role === 'mentor') {
    newTask();
    return;
  }
  if (k === 'goaltask' && state.role === 'mentor') {
    newTask(id);
    return;
  }
  if (a === 'newmeeting' && state.role !== 'intern') {
    newMeeting();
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
  if (a === 'submittask' && state.role === 'mentor') {
    const t = val('tTitle'),
      d = val('tDesc'),
      g = state.goals.find((x) => x.id === $('tGoal').value);
    if (!t) {
      toast('Заполни название шага');
      return;
    }
    return run(
      () =>
        api('/mentor/trainees/' + state.open + '/tasks', 'POST', {
          title: (d ? `${t}: ${d}` : t) + (g ? ` (цель: ${g.title})` : ''),
          when: $('tPhase').value,
        }),
      g ? 'Задача к цели добавлена в маршрут' : 'Шаг назначен',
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
  if (a === 'submitmeeting' && state.role !== 'intern') {
    const date = $('mDate').value,
      time = $('mTime').value || '11:00',
      type = $('mType').value,
      at = parseDT(`${date}T${time}:00`);
    if (!at) {
      toast('Укажи дату встречи');
      return;
    }
    return run(
      () =>
        api('/meetings', 'POST', {
          title: val('mTitle') || MTYPE[type],
          type,
          participant_id: $('mPerson').value,
          starts_at: at.toISOString().replace(/\.\d+Z$/, 'Z'),
        }),
      'Встреча назначена — она появится в календаре',
    );
  }
  if (a === 'submitgoal' && state.role === 'lead') {
    const t = val('gTitle'),
      from = $('gFrom').value,
      d = $('gDate').value,
      crit = val('gCrit');
    if (!t || !d) {
      toast('Заполни цель и конец периода');
      return;
    }
    if (from && d < from) {
      toast('Период заканчивается раньше, чем начинается');
      return;
    }
    return run(
      () =>
        api('/goals', 'POST', {
          intern_id: $('gPerson').value,
          title: t,
          deadline: d,
          description: (from ? `Период: ${from} — ${d}. ` : '') + crit,
        }),
      'Цель поставлена',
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
    state.chat = [];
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
  if (b.dataset.page) setPage(b.dataset.page);
  else if (b.dataset.act) act(b.dataset.act);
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
  if (el) el.innerHTML = `<span class="sender">AI-buddy</span>${bubbleText(m)}${chatExtras(m)}`;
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
  parseDT,
  dkey,
  dueOf,
  isDebt,
  debts,
  currentPhase,
  setPage,
};
