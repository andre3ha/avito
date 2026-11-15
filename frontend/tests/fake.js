// Поддельный бэкенд и сервис ai для тестов интерфейса: отвечает на fetch по пути, методу
// и X-User-ID, запоминает все запросы. Данные — те же тестовые пользователи, что в прототипе.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';

const HTML = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'index.html'), 'utf8');
const BODY = HTML.slice(HTML.indexOf('<body>') + 6, HTML.indexOf('</body>')).replace(
  /<script[^>]*><\/script>/,
  '',
);

const iso = (d) => `2026-11-${String(d).padStart(2, '0')}T09:00:00Z`;
const hist = (...steps) => steps.map(([from, to, by, d, comment]) => ({ at: iso(d), from, to, by, comment }));

export const USERS = {
  'intern-1': {
    id: 'intern-1',
    name: 'Александр Смирнов',
    role: 'intern',
    team: 'Payments',
    track: 'backend-go',
    start_date: '2026-11-04',
    mentor_id: 'mentor-1',
  },
  'intern-2': {
    id: 'intern-2',
    name: 'Дарья Романова',
    role: 'intern',
    team: 'Payments',
    track: 'frontend',
    start_date: '2026-11-06',
    mentor_id: 'mentor-1',
  },
  'mentor-1': { id: 'mentor-1', name: 'Мария Кузнецова', role: 'mentor', team: 'Payments', track: 'all' },
  'lead-1': { id: 'lead-1', name: 'Елена Волкова', role: 'lead', team: 'Payments', track: 'all' },
};

export function data() {
  return {
    tasks: [
      {
        id: 't1',
        intern_id: 'intern-1',
        title: 'Чаты и каналы',
        subtasks: [],
        when: 'W1',
        order: 1,
        status: 'confirmed',
        category: 'organization',
      },
      {
        id: 't2',
        intern_id: 'intern-1',
        title: 'Проверить доступы',
        subtasks: ['Jira', 'GitLab'],
        when: 'W1',
        order: 2,
        status: 'pending',
        category: 'access',
      },
      {
        id: 't3',
        intern_id: 'intern-1',
        title: 'Курс по Go',
        subtasks: [],
        when: 'W2',
        order: 1,
        status: 'pending',
        category: 'learning',
      },
      {
        id: 't4',
        intern_id: 'intern-1',
        title: 'Разобрать ревью',
        subtasks: [],
        when: 'W2',
        order: 2,
        status: 'done_by_intern',
        category: 'learning',
        assigned_by: 'mentor-1',
      },
      {
        id: 't5',
        intern_id: 'intern-1',
        title: 'Экватор',
        subtasks: [],
        when: 'AFTER_M3',
        order: 1,
        status: 'returned',
        category: 'equator',
      },
      {
        id: 't6',
        intern_id: 'intern-1',
        title: 'Курс Agile',
        subtasks: ['Курс Agile в Авито', 'Scrum на практике'],
        when: 'M1',
        order: 1,
        status: 'pending',
        category: 'learning',
      },
      {
        id: 't7',
        intern_id: 'intern-1',
        title: 'Разобрать ревью первого MR (цель: Первая задача)',
        subtasks: [],
        when: 'W3',
        order: 1,
        status: 'confirmed',
        category: 'learning',
        assigned_by: 'mentor-1',
      },
      {
        id: 't8',
        intern_id: 'intern-2',
        title: 'Компоненты',
        subtasks: [],
        when: 'W1',
        order: 1,
        status: 'done_by_intern',
        category: 'learning',
      },
    ],
    requests: [
      {
        id: 'ABS-1',
        type: 'absences',
        user_id: 'intern-1',
        status: 'submitted',
        approver_role: 'lead',
        fields: { kind: 'day_off', date_from: '2026-11-27', date_to: '2026-11-27', comment: 'Экзамен' },
        history: hist(['', 'draft', 'intern-1', 13], ['draft', 'submitted', 'intern-1', 13]),
      },
      {
        id: 'ABS-2',
        type: 'absences',
        user_id: 'intern-1',
        status: 'returned',
        approver_role: 'lead',
        fields: { kind: 'vacation', date_from: '2026-12-01', date_to: '2026-12-05' },
        history: hist(
          ['', 'draft', 'intern-1', 12],
          ['submitted', 'returned', 'mentor-1', 12, 'Укажи причину'],
        ),
      },
      {
        id: 'ACC-1',
        type: 'access-requests',
        user_id: 'intern-1',
        status: 'issued',
        ticket: 'ACC-001',
        approver_role: 'devops',
        fields: { system: 'grafana', level: 'read', reason: 'Дашборды' },
        history: hist(['mentor_confirmed', 'approved', 'lead-1', 11], ['approved', 'issued', 'system', 11]),
      },
      {
        id: 'ACC-2',
        type: 'access-requests',
        user_id: 'intern-2',
        status: 'mentor_confirmed',
        approver_role: 'lead',
        fields: { system: 'jira', level: 'edit' },
        history: hist(['submitted', 'mentor_confirmed', 'mentor-1', 13]),
      },
      {
        id: 'ABS-9',
        type: 'absences',
        user_id: 'intern-1',
        status: 'draft',
        fields: { kind: 'day_off', date_from: '2026-11-30' },
        history: [],
      },
    ],
    goals: [
      {
        id: 'G-1',
        intern_id: 'intern-1',
        lead_id: 'lead-1',
        title: 'Первая задача',
        description: 'MR',
        deadline: '2026-12-31T00:00:00Z',
        status: 'on_track',
      },
      { id: 'G-2', intern_id: 'intern-2', lead_id: 'lead-1', title: 'Компонент', status: 'achieved' },
      {
        id: 'G-3',
        intern_id: 'intern-2',
        lead_id: 'lead-1',
        title: 'Дизайн-система',
        description: 'Период: 2026-11-16 — 2026-12-15. Компонент принят',
        deadline: '2026-12-15',
        status: 'on_track',
      },
    ],
    questions: [
      {
        id: 'Q-1',
        intern_id: 'intern-1',
        mentor_id: 'mentor-1',
        text: 'Как поднять catalog-api?',
        context: 'нет в базе',
        answer: 'make up',
        add_to_kb: true,
        created_at: iso(13),
      },
      {
        id: 'Q-2',
        intern_id: 'intern-1',
        mentor_id: 'mentor-1',
        text: 'Как оценят на экваторе?',
        created_at: iso(14),
        add_to_kb: false,
      },
    ],
    meetings: [
      {
        id: 'MEET-1',
        title: 'Встреча 1:1',
        type: 'one_on_one',
        organizer_id: 'mentor-1',
        participant_id: 'intern-1',
        starts_at: '2026-11-13 11:58:09+00',
      },
      {
        id: 'MEET-2',
        title: 'Обсуждение целей',
        type: 'goals',
        organizer_id: 'lead-1',
        participant_id: 'intern-1',
        starts_at: '2026-11-18T12:30:00Z',
      },
    ],
    notifications: {
      'intern-1': [
        {
          id: 'N1',
          type: 'ai.digest',
          text: '**Доброе утро!**\n- В фокусе: «Курс по Go»',
          created_at: iso(14),
        },
        { id: 'N2', type: 'request.approved', text: 'Заявка ACC-1 согласована', created_at: iso(12) },
      ],
      'mentor-1': [{ id: 'N3', type: 'ai.agenda', text: '### Александр\n- Вопросы: 1', created_at: iso(14) }],
      'lead-1': [],
    },
    events: [
      { at: iso(14), type: 'kb.mentor_answer_found', user_id: 'intern-2', text: 'Мария, 14.11: catalog-api' },
      { at: iso(13), type: 'request.created', user_id: 'intern-1', text: 'ABS-1' },
      { at: iso(13), type: 'custom.thing', user_id: '', text: '' },
    ],
  };
}

const json = (body, status = 200) =>
  new Response(body === undefined ? '' : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

export function sse(events) {
  const enc = new TextEncoder();
  const text = events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');
  return new Response(
    new ReadableStream({
      start(c) {
        // два куска, чтобы проверить склейку событий через границу чтения
        const cut = Math.floor(text.length / 2);
        c.enqueue(enc.encode(text.slice(0, cut)));
        c.enqueue(enc.encode(text.slice(cut)));
        c.close();
      },
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
  );
}

// Поддельный fetch: calls — все запросы, overrides — точечные ответы { 'POST /ai/chat': fn | Response }.
export function makeFetch(db = data(), overrides = {}) {
  const calls = [];
  const fetch = vi.fn(async (url, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase();
    const user = opts.headers?.['X-User-ID'];
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    const path = String(url);
    calls.push({ method, path, user, body });
    const key = `${method} ${path.replace(/\?.*/, '')}`;
    if (overrides[key]) {
      const o = overrides[key];
      return typeof o === 'function' ? o({ method, path, user, body }) : o;
    }
    const p = path.replace(/^\/api\/v1/, '');
    const own = (list) => list.filter((x) => (x.user_id || x.intern_id) === user);
    if (method === 'GET') {
      if (p === '/me')
        return USERS[user]
          ? json(USERS[user])
          : json({ error: 'unauthorized', message: 'нет пользователя' }, 401);
      if (p === '/events') return json(db.events);
      if (p === '/notifications') return json(db.notifications[user] || null);
      if (p.startsWith('/users/') && p.endsWith('/context')) {
        const id = p.split('/')[2];
        const done = db.tasks.filter((t) => t.intern_id === id && t.status === 'confirmed').length;
        const tasks = db.tasks.filter((t) => t.intern_id === id);
        return json({
          user: USERS[id],
          mentor: { id: 'mentor-1', name: 'Мария Кузнецова' },
          lead: { id: 'lead-1', name: 'Елена Волкова' },
          hr_bp: { id: 'hr-1', name: 'Ольга Миронова' },
          tasks_done: done,
          tasks_total: tasks.length,
          tasks,
        });
      }
      if (p === '/tasks') return json(own(db.tasks));
      if (p === '/absences') return json(own(db.requests).filter((r) => r.type === 'absences'));
      if (p === '/access-requests') return json(own(db.requests).filter((r) => r.type === 'access-requests'));
      if (p === '/goals')
        return json(user === 'intern-1' ? db.goals.filter((g) => g.intern_id === user) : db.goals);
      if (p === '/questions') return json(own(db.questions));
      if (p === '/tracks/me/access')
        return json({
          accesses: [
            { system: 'jira', level: 'read', approver: 'lead', requested: false },
            { system: 'gitlab', level: 'edit', approver: 'devops', requested: true },
          ],
        });
      if (p === '/mentor/trainees' || p === '/lead/team')
        return json([
          { ...USERS['intern-1'], Done: 1, Total: 5 },
          { ...USERS['intern-2'], Done: 0, Total: 4 },
        ]);
      if (p.startsWith('/mentor/trainees/')) {
        const id = p.split('/')[3];
        return json({
          tasks: db.tasks.filter((t) => t.intern_id === id),
          requests: db.requests.filter((r) => r.user_id === id),
        });
      }
      if (p === '/mentor/requests' || p === '/lead/requests') return json(db.requests);
      if (p === '/mentor/questions') return json(db.questions);
      if (p === '/meetings')
        return json(user === 'intern-1' ? db.meetings.filter((m) => m.participant_id === user) : db.meetings);
    }
    if (method === 'POST' || method === 'PUT') {
      if (p === '/absences/draft') return json({ id: 'ABS-NEW', status: 'draft' });
      if (p === '/access-requests/draft') return json({ id: 'ACC-NEW', status: 'draft' });
      if (p === '/meetings') return json({ id: 'MEET-NEW', ...body });
      if (p === '/goals') return json({ id: 'G-NEW', status: 'on_track', ...body });
      if (/^\/requests\/.+\/approve$/.test(p)) return json({ status: 'approved' });
      if (/^\/ai\/chat\/actions\/.+\/confirm$/.test(path))
        return json({ type: 'absence', status: 'submitted' });
      if (/^\/ai\/chat\/actions\/.+\/cancel$/.test(path)) return json({ status: 'cancelled' });
      if (path.startsWith('/ai/proactive/')) return json({ kind: 'digest', text: 'ok', sent: true });
      return json({ status: 'ok' });
    }
    return json({ error: 'not_found', message: 'нет такого пути' }, 404);
  });
  return { fetch, calls };
}

// Запуск интерфейса в jsdom под нужной ролью.
export async function boot({ role = 'intern', db = data(), overrides = {}, storage } = {}) {
  document.body.innerHTML = BODY;
  localStorage.clear();
  localStorage.setItem('pulse_avito_v3', JSON.stringify({ role, page: 'home', ...storage }));
  window.PULSE_TODAY = '2026-11-15T09:00:00'; // «сегодня» для календаря, текущего этапа и долгов
  const { fetch, calls } = makeFetch(db, overrides);
  globalThis.fetch = fetch;
  window.confirm = vi.fn(() => true);
  const app = await import('../app.js');
  await settle();
  return { app, fetch, calls, db };
}

export async function settle(n = 12) {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
}

export const $ = (sel) => document.querySelector(sel);
export const $$ = (sel) => [...document.querySelectorAll(sel)];
export const main = () => document.getElementById('content').textContent;

export async function click(target) {
  const el = typeof target === 'string' ? $(target) : target;
  if (!el) throw new Error('нет элемента ' + target);
  el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await settle();
}

export async function page(name) {
  await click(`[data-page="${name}"]`);
}

export function setValue(id, value) {
  const el = document.getElementById(id);
  if (!el) throw new Error('нет поля ' + id);
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
