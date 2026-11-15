// Сценарий руководителя: календарь на главной, команда как у наставника, цели на период, согласования,
// встречи, профиль; переключение ролей, фоновое обновление и недоступный бэкенд.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { $, $$, boot, click, main, page, settle } from './fake.js';

let app, calls, overrides;
const sent = (method, path) => calls.filter((c) => c.method === method && c.path === path);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['setInterval'] });
  overrides = {};
  ({ app, calls } = await boot({ role: 'lead', overrides: new Proxy({}, { get: (_, k) => overrides[k] }) }));
});
afterAll(() => vi.useRealTimers());

describe('руководитель', () => {
  it('главная: календарь встреч и сроков целей, стажёры с наставником, лента событий', () => {
    const text = main();
    expect($('#job').textContent).toBe('Руководитель · Payments');
    expect(text).toContain('Здравствуйте, Елена!');
    expect($('.cal h2').textContent).toBe('Календарь: встречи, сроки целей, отсутствия');
    expect($('[data-act="day:2026-11-13"] .k-meeting')).not.toBeNull();
    expect($('.cal-legend').textContent).toContain('Срок цели');
    expect(text).toContain('Стажёры и наставники');
    expect(text).toContain('наставник Мария Кузнецова');
    expect(text).toContain('Лента событий');
    expect($$('#nav button').map((b) => b.firstChild.textContent.trim())).toEqual([
      'Главная',
      'Команда',
      'Цели',
      'Согласования',
      'Встречи',
    ]);
  });

  it('согласования: подтверждённую наставником — согласовать, отказ только с причиной', async () => {
    await page('requests');
    expect(main()).toContain('1 ждут вашего согласования');
    await click('[data-act="request:ABS-1"]');
    expect($('#modalBody').textContent).toContain('Заявку сначала подтверждает наставник.');
    await click('[data-act="close"]');
    await click('[data-act="request:ACC-2"]');
    expect($('#modalFoot').textContent).toContain('Одобрить');
    expect($('label[for="reqComment"]').textContent).toBe('Причина отказа (обязательна при отклонении)');
    await click('[data-act="reject:ACC-2"]');
    expect($('#toast').textContent).toBe('Укажи причину отказа');
    $('#reqComment').value = 'Сначала курс';
    await click('[data-act="reject:ACC-2"]');
    expect(sent('POST', '/api/v1/requests/access-requests/ACC-2/reject')[0].body).toEqual({
      comment: 'Сначала курс',
    });
    const timers = vi.spyOn(window, 'setTimeout');
    await click('[data-act="request:ACC-2"]');
    await click('[data-act="approve:ACC-2"]');
    expect(sent('POST', '/api/v1/requests/access-requests/ACC-2/approve')).toHaveLength(1);
    // через 6 с система оформляет заявку — интерфейс перечитывает данные сам
    const later = timers.mock.calls.find(([, ms]) => ms === 6000);
    expect(later).toBeTruthy();
    const before = calls.length;
    later[0]();
    await settle();
    expect(calls.length).toBeGreaterThan(before);
  });

  it('цели: проверка формы, создание, перемещение по доске с сохранением срока', async () => {
    await page('goals');
    expect(main()).toContain('16.11.2026 — 15.12.2026'); // период цели
    expect(main()).toContain('Шагов от наставника: 1/1');
    await click('[data-act="newgoal"]');
    expect($('#gFrom').value).toBe('2026-11-15');
    await click('[data-act="submitgoal"]');
    expect($('#toast').textContent).toBe('Заполни цель и конец периода');
    $('#gPerson').value = 'intern-2';
    $('#gTitle').value = 'Компонент в дизайн-системе';
    $('#gFrom').value = '2026-12-20';
    $('#gDate').value = '2026-12-01';
    await click('[data-act="submitgoal"]');
    expect($('#toast').textContent).toBe('Период заканчивается раньше, чем начинается');
    $('#gFrom').value = '2026-11-16';
    $('#gDate').value = '2026-12-20';
    $('#gCrit').value = 'Принят на ревью';
    await click('[data-act="submitgoal"]');
    expect(sent('POST', '/api/v1/goals')[0].body).toEqual({
      intern_id: 'intern-2',
      title: 'Компонент в дизайн-системе',
      deadline: '2026-12-20',
      description: 'Период: 2026-11-16 — 2026-12-20. Принят на ревью',
    });
    await click('[data-act="goal:G-1:next"]');
    expect(sent('PUT', '/api/v1/goals/G-1')[0].body).toEqual({
      title: 'Первая задача',
      description: 'MR',
      deadline: '2026-12-31',
      status: 'at_risk',
    });
    await click('[data-act="goal:G-2:prev"]');
    expect(sent('PUT', '/api/v1/goals/G-2')[0].body.status).toBe('at_risk');
    app.act('goal:G-404:next'); // неизвестная цель — ничего
  });

  it('команда как у наставника: шаги и цели стажёра на этой же вкладке, только просмотр', async () => {
    await page('people');
    expect($('#breadcrumb').textContent).toBe('Команда');
    await click('[data-act="open:intern-1"]');
    expect($('#detail h2').textContent).toBe('Александр Смирнов · 29%');
    expect($('#detail').textContent).toContain('Вторая неделя');
    expect($('[data-act^="taskconfirm"]')).toBeNull(); // подтверждает шаги наставник
    await click('#detail [data-act="newgoal"]');
    expect($('#gPerson').value).toBe('intern-1'); // цель — открытому стажёру
    await click('[data-act="close"]');
    await page('home');
    await click('[data-act="open:intern-2"]'); // «Открыть» на главной ведёт в «Команду»
    expect($('#breadcrumb').textContent).toBe('Команда');
    expect($('.student-card.active h2').textContent).toBe('Дарья Романова');
  });

  it('встречи: руководитель назначает встречу стажёру', async () => {
    await page('notes');
    expect($('[data-act="newnote"]')).toBeNull(); // заметки 1:1 ведёт наставник
    await click('[data-act="newmeeting"]');
    $('#mPerson').value = 'intern-2';
    $('#mType').value = 'goals';
    $('#mDate').value = '';
    await click('[data-act="submitmeeting"]');
    expect($('#toast').textContent).toBe('Укажи дату встречи');
    $('#mDate').value = '2026-11-18';
    $('#mTime').value = '15:30';
    $('#mTitle').value = 'Цели на декабрь';
    await click('[data-act="submitmeeting"]');
    const m = sent('POST', '/api/v1/meetings')[0].body;
    expect(m).toMatchObject({ title: 'Цели на декабрь', type: 'goals', participant_id: 'intern-2' });
    expect(new Date(m.starts_at).getHours()).toBe(15);
    expect($('#toast').textContent).toBe('Встреча назначена — она появится в календаре');
    const sel = $('#personSelect');
    sel.value = 'intern-1';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(main()).toContain('Организатор: Мария Кузнецова');
  });

  it('профиль: статистика по стажёрам с наставником', async () => {
    await click('#profileLink');
    const m = Object.fromEntries(
      $$('.metric').map((x) => [x.querySelector('span').textContent, x.querySelector('strong').textContent]),
    );
    expect(m).toMatchObject({ Стажёров: '2', 'На согласовании': '1', Цели: '2' });
    expect($('.data-table thead').textContent).toContain('Наставник');
    expect($('.data-table tbody').textContent).toContain('Мария Кузнецова');
  });

  it('фоновое обновление раз в 15 секунд, но не поверх открытого окна или поля ввода', async () => {
    await page('home');
    let before = calls.length;
    await vi.advanceTimersByTimeAsync(15000);
    await settle();
    expect(calls.length).toBeGreaterThan(before);
    await page('goals');
    await click('[data-act="newgoal"]');
    before = calls.length;
    await vi.advanceTimersByTimeAsync(15000);
    expect(calls.length).toBe(before); // окно открыто — не перерисовываем
    $('#gTitle').focus();
    await click('[data-act="close"]');
    $('#role').focus();
    before = calls.length;
    await vi.advanceTimersByTimeAsync(15000);
    expect(calls.length).toBe(before); // фокус в поле — тоже не трогаем
    $('#role').blur();
  });

  it('переключение роли перечитывает данные под другим пользователем', async () => {
    const sel = $('#role');
    sel.value = 'intern';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect($('#who').textContent).toBe('Александр Смирнов');
    expect(calls.filter((c) => c.path === '/api/v1/me').pop().user).toBe('intern-1');
  });

  it('бэкенд недоступен — предупреждение вместо экранов', async () => {
    overrides['GET /api/v1/me'] = () => Promise.reject(new TypeError('Failed to fetch'));
    await app.sync();
    expect(main()).toContain('Бэкенд недоступен: Failed to fetch');
    expect($('#env').textContent).toBe('API недоступен');
    overrides['GET /api/v1/me'] = new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
    await app.sync();
    expect(main()).toContain('Бэкенд недоступен: unauthorized');
    overrides['GET /api/v1/me'] = new Response('не json', { status: 500 });
    await app.sync();
    expect(main()).toContain('Ошибка 500');
  });
});
