// Сценарий руководителя, переключение ролей, фоновое обновление и недоступный бэкенд.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { $, boot, click, main, page, settle } from './fake.js';

let app, calls, overrides;
const sent = (method, path) => calls.filter((c) => c.method === method && c.path === path);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['setInterval'] });
  overrides = {};
  ({ app, calls } = await boot({ role: 'lead', overrides: new Proxy({}, { get: (_, k) => overrides[k] }) }));
});
afterAll(() => vi.useRealTimers());

describe('руководитель', () => {
  it('главная: команда, наставник у каждого стажёра, согласования, цели', () => {
    const text = main();
    expect($('#job').textContent).toBe('Руководитель · Payments');
    expect(text).toContain('Адаптация под контролем');
    expect(text).toContain('наставник Мария Кузнецова');
    expect(text).toContain('Открыть согласования (1)');
  });

  it('согласования: подтверждённую наставником — согласовать, отказ только с причиной', async () => {
    await page('requests');
    expect(main()).toContain('1 ждут вашего согласования');
    await click('[data-act="request:ABS-1"]');
    expect($('#modalBody').textContent).toContain('Заявку сначала подтверждает наставник.');
    await click('[data-act="close"]');
    await click('[data-act="request:ACC-2"]');
    await click('[data-act="reject:ACC-2"]');
    expect($('#toast').textContent).toBe('Укажи причину отказа');
    $('#reqComment').value = 'Сначала курс';
    await click('[data-act="reject:ACC-2"]');
    expect(sent('POST', '/api/v1/requests/access-requests/ACC-2/reject')[0].body).toEqual({ comment: 'Сначала курс' });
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
    await click('[data-act="newgoal"]');
    await click('[data-act="submitgoal"]');
    expect($('#toast').textContent).toBe('Заполни цель и срок');
    $('#gPerson').value = 'intern-2';
    $('#gTitle').value = 'Компонент в дизайн-системе';
    $('#gDate').value = '2026-12-20';
    await click('[data-act="submitgoal"]');
    expect(sent('POST', '/api/v1/goals')[0].body).toEqual({ intern_id: 'intern-2', title: 'Компонент в дизайн-системе', deadline: '2026-12-20' });
    await click('[data-act="goal:G-1:next"]');
    expect(sent('PUT', '/api/v1/goals/G-1')[0].body).toEqual({ title: 'Первая задача', description: 'MR', deadline: '2026-12-31', status: 'at_risk' });
    await click('[data-act="goal:G-2:prev"]');
    expect(sent('PUT', '/api/v1/goals/G-2')[0].body.status).toBe('at_risk');
    app.act('goal:G-404:next'); // неизвестная цель — ничего
  });

  it('люди и справочник', async () => {
    await page('people');
    expect(main()).toContain('Контекст каждого');
    expect(main()).toContain('1 целей');
    await page('home');
    await click('[data-act="focus:intern-2"]'); // «Карточка» на главной ведёт в «Команду»
    expect($('#breadcrumb').textContent).toBe('Команда');
    await page('knowledge');
    await click('[data-act="go:home"]');
    expect($('#breadcrumb').textContent).toBe('Главная');
  });

  it('фоновое обновление раз в 15 секунд, но не поверх открытого окна или поля ввода', async () => {
    let before = calls.length;
    await vi.advanceTimersByTimeAsync(15000);
    await settle();
    expect(calls.length).toBeGreaterThan(before);
    await click('[data-act="newgoal"]').catch(() => {});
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
    expect(main()).toContain('API НЕДОСТУПЕН');
    overrides['GET /api/v1/me'] = new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
    await app.sync();
    expect(main()).toContain('Бэкенд недоступен: unauthorized');
    overrides['GET /api/v1/me'] = new Response('не json', { status: 500 });
    await app.sync();
    expect(main()).toContain('Ошибка 500');
  });
});
