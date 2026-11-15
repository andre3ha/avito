import { beforeAll, describe, expect, it } from 'vitest';
import { boot } from './fake.js';

let app;
beforeAll(async () => {
  // история из старой версии: приветствие хранилось первым сообщением
  const chat = [
    { from: 'assistant', text: 'Привет! Я AI-buddy. Отвечаю по базе знаний команды.' },
    { from: 'user', text: 'вопрос' },
  ];
  ({ app } = await boot({ storage: { chat } }));
});

describe('история чата', () => {
  it('приветствие из старой версии не попадает в историю', () => {
    expect(app.state.chat).toEqual([{ from: 'user', text: 'вопрос' }]);
  });
});

describe('Markdown в ответах помощника', () => {
  it('размечает заголовки, списки, таблицы, код, цитаты и разделители', () => {
    const html = app.md(
      [
        '## План',
        'Текст с **жирным**, *курсивом*, ~~зачёркнутым~~ и `кодом`.',
        '1. Первый',
        '2. Второй',
        '   продолжение',
        '- пункт',
        '  - вложенный',
        '| Система | Права |',
        '|---|:---:|',
        '| Jira | **чтение** |',
        '> Источник: Отгулы',
        '---',
        '```bash',
        'make up && echo "<b>"',
        '```',
      ].join('\n'),
    );
    expect(html).toContain('<div class="md-h md-h2">План</div>');
    expect(html).toContain('<strong>жирным</strong>');
    expect(html).toContain('<em>курсивом</em>');
    expect(html).toContain('<del>зачёркнутым</del>');
    expect(html).toContain('<code>кодом</code>');
    expect(html).toContain('<ol><li>Первый</li><li>Второй продолжение</li></ol>');
    expect(html).toContain('<li class="md-sub">вложенный</li>');
    expect(html).toContain('<th>Система</th>');
    expect(html).toContain('<td><strong>чтение</strong></td>');
    expect(html).toContain('<blockquote><p>Источник: Отгулы</p></blockquote>');
    expect(html).toContain('<hr>');
    expect(html).toContain('<pre><code>make up &amp;&amp; echo &quot;&lt;b&gt;&quot;</code></pre>');
  });

  it('нумерованный список с другого номера и незакрытый код при потоковом ответе', () => {
    expect(app.md('3. третий\n4. четвёртый')).toContain('<ol start="3">');
    expect(app.md('Начало **жирного\n```\nнедописанный код')).toBe(
      '<p>Начало **жирного</p><pre><code>недописанный код</code></pre>',
    );
    expect(app.md('')).toBe('');
    expect(app.md('#### Глубокий')).toContain('md-h3');
  });

  it('не пропускает HTML и javascript-ссылки, пропускает http(s)', () => {
    const html = app.md(
      '<img src=x onerror=alert(1)> <script>alert(2)</script> [x](javascript:alert(3)) [ok](https://avito.ru/a?b=1&c="q")',
    );
    expect(html).not.toMatch(/<(script|img)\b|href="javascript/i);
    expect(html).toContain(
      '<a href="https://avito.ru/a?b=1&amp;c=&quot;q&quot;" target="_blank" rel="noopener noreferrer">ok</a>',
    );
  });

  it('сообщения стажёра остаются текстом, ответы помощника — Markdown', () => {
    expect(app.bubbleText({ from: 'user', text: '**не жирный**' })).toBe('**не жирный**');
    expect(app.bubbleText({ from: 'assistant', text: '**жирный**' })).toContain('<strong>жирный</strong>');
  });
});

describe('разбор данных бэкенда', () => {
  it('заявка: подпись, статус, история человеческим языком', () => {
    app.state.names = { 'intern-1': 'Александр Смирнов', 'mentor-1': 'Мария Кузнецова' };
    const r = app.mapReq({
      id: 'ABS-1',
      type: 'absences',
      user_id: 'intern-1',
      status: 'returned',
      approver_role: 'lead',
      fields: { kind: 'day_off', date_from: '2026-11-27', date_to: '2026-11-28', comment: 'Экзамен' },
      history: [
        { at: '2026-11-13T09:00:00Z', from: '', to: 'draft', by: 'intern-1' },
        {
          at: '2026-11-13T10:00:00Z',
          from: 'submitted',
          to: 'returned',
          by: 'mentor-1',
          comment: 'Укажи вуз',
        },
        { at: '2026-11-13T11:00:00Z', from: 'approved', to: 'issued', by: 'system' },
      ],
    });
    expect(r.kind).toBe('Отгул · 27.11.2026 — 28.11.2026');
    expect(r.status).toBe('Возвращена');
    expect(r.approver).toBe('руководитель');
    expect(r.history[0]).toMatchObject({ title: 'Создан черновик', who: 'Александр Смирнов, стажёр' });
    expect(r.history[1]).toMatchObject({
      title: 'Наставник вернул на доработку',
      who: 'Мария Кузнецова, наставник',
      comment: 'Укажи вуз',
    });
    expect(r.history[2].who).toBe('Система');
    const acc = app.mapReq({
      id: 'ACC-1',
      type: 'access-requests',
      status: 'weird',
      fields: { system: 'vpn', level: 'admin' },
    });
    expect(acc.kind).toBe('Доступ: VPN (admin)');
    expect(acc.status).toBe('weird');
    expect(
      app.mapReq({
        id: 'X',
        type: 'absences',
        status: 'draft',
        fields: { kind: 'study', date_from: '2026-12-01' },
      }).kind,
    ).toBe('Учёба · 01.12.2026');
  });

  it('задачи, цели, имена и роли', () => {
    const t = app.mapTask({
      id: 't',
      user_id: 'intern-1',
      title: 'X',
      subtasks: [],
      when: 'M1',
      order: 1,
      status: 'confirmed',
      category: 'goals',
    });
    expect(t).toMatchObject({
      person: 'intern-1',
      phase: 'Первый месяц',
      done: true,
      desc: 'Цели',
      byMentor: false,
    });
    expect(
      app.mapTask({ id: 't', title: 'Y', subtasks: ['a', 'b'], when: 'X9', status: 'pending' }),
    ).toMatchObject({ desc: 'a · b', phase: 'X9', subs: ['a', 'b'], goal: '' });
    // шаг наставника к цели руководителя: цель — в хвосте названия
    expect(app.mapTask({ id: 't', title: 'Сделать MR (цель: Первая задача)', when: 'W2' })).toMatchObject({
      title: 'Сделать MR',
      goal: 'Первая задача',
    });
    expect(
      app.mapGoal({
        id: 'G',
        intern_id: 'i',
        title: 'T',
        deadline: '2026-12-31T00:00:00Z',
        status: 'at_risk',
      }),
    ).toMatchObject({
      deadline: '31.12.2026',
      deadlineRaw: '2026-12-31',
      status: 'Под риском',
      period: '',
    });
    // период цели хранится в начале описания
    expect(
      app.mapGoal({
        id: 'G',
        title: 'T',
        description: 'Период: 2026-11-16 — 2026-12-15. Компонент принят',
        status: 'on_track',
      }),
    ).toMatchObject({
      period: '16.11.2026 — 15.12.2026',
      criteria: 'Компонент принят',
    });
    expect(app.roleOf('lead-1')).toBe('руководитель');
    expect(app.roleOf('hr-1')).toBe('HR BP');
    expect(app.roleOf('system')).toBe('');
    expect(app.who('hr-1')).toBe('HR BP');
    expect(app.who('ghost')).toBe('ghost');
    expect(app.nameOf('')).toBe('Система');
    expect(app.nameOf('lead-9')).toBe('Руководитель');
    expect(app.nameOf('hr-9')).toBe('HR BP');
    expect(app.nameOf('mentor-9')).toBe('Наставник');
    expect(app.nameOf('system')).toBe('Система');
    expect(app.nameOf('zzz')).toBe('zzz');
  });

  it('даты: разбор времени из бэкенда, сроки этапов от даты старта, долги', () => {
    expect(app.dkey(app.parseDT('2026-11-13 11:58:09+00'))).toBe(app.dkey(new Date('2026-11-13T11:58:09Z')));
    expect(app.dkey(app.parseDT('2026-11-04'))).toBe('2026-11-04');
    expect(app.parseDT('')).toBe(null);
    expect(app.parseDT('не дата')).toBe(null);
    app.state.people = [{ id: 'i', startRaw: '2026-11-04' }];
    app.state.tasks = [
      { id: 'a', person: 'i', when: 'W1', status: 'pending', done: false },
      { id: 'b', person: 'i', when: 'W1', status: 'done_by_intern', done: false },
      { id: 'c', person: 'i', when: 'AFTER_M3', status: 'pending', done: false },
    ];
    expect(app.dkey(app.dueOf(app.state.tasks[0]))).toBe('2026-11-10'); // последний день первой недели
    expect(app.dueOf(app.state.tasks[2])).toBe(null);
    expect(app.isDebt(app.state.tasks[0])).toBe(true); // «сегодня» в тестах — 15.11
    expect(app.isDebt(app.state.tasks[1])).toBe(false); // ждёт наставника — не долг
    expect(app.debts('i').map((t) => t.id)).toEqual(['a']);
    expect(app.currentPhase('i')).toBe('AFTER_M3'); // есть только W1 и «после 3 месяцев»
    expect(app.currentPhase('nobody')).toBe('');
    app.state.people = [{ id: 'i' }];
    expect(app.currentPhase('i')).toBe('W1'); // без даты старта — первый этап
  });

  it('мелкие помощники', () => {
    expect(app.esc('<a href="x">\'&')).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
    expect(app.arr(null)).toEqual([]);
    expect(app.dmy('')).toBe('');
    expect(app.dmy('не дата')).toBe('не дата');
    expect(app.dm('не дата')).toBe('не дата');
    expect(app.dmt('')).toBe('');
    expect(app.dmt('не дата')).toBe('не дата');
    expect(app.initials('Мария Кузнецова')).toBe('МК');
    expect(app.sysName('gitlab')).toBe('GitLab');
    expect(app.sysName('newtool')).toBe('Newtool');
    expect(app.sysName('')).toBe('');
    expect(app.statusClass('Оформлена')).toBe('green');
    expect(app.statusClass('Отклонена')).toBe('orange');
    expect(app.statusClass('У наставника')).toBe('blue');
    expect(app.statusClass('Черновик')).toBe('');
  });

  it('запасные ответы чата, когда AI-сервис недоступен', () => {
    expect(app.respond('нужен доступ в jira')).toMatch(/доступ/);
    expect(app.respond('хочу отгул')).toMatch(/заявление/i);
    expect(app.respond('что делать дальше?')).toMatch(/следующий шаг|Все шаги/);
    expect(app.respond('расскажи анекдот')).toMatch(/наставнику/);
  });
});
