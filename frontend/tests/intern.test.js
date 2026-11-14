// Сценарий стажёра: главная с дайджестом, маршрут и «Спросить AI», заявки, чат с агентом.
import { beforeAll, describe, expect, it } from 'vitest';
import { $, $$, boot, click, main, page, settle, setValue, sse } from './fake.js';

let app, calls, overrides;
const posts = (path) => calls.filter((c) => c.method !== 'GET' && c.path.includes(path));

beforeAll(async () => {
  overrides = {};
  ({ app, calls } = await boot({ role: 'intern', overrides: new Proxy({}, { get: (_, k) => overrides[k] }) }));
});

describe('стажёр', () => {
  it('главная: прогресс, дайджест от ИИ-крона, уведомления без дублей, наставник и цели', () => {
    const text = main();
    expect($('#who').textContent).toBe('Александр Смирнов');
    expect($('#job').textContent).toBe('Backend · Payments');
    expect(text).toContain('Привет, Александр');
    expect(text).toContain('ДАННЫЕ ИЗ API');
    const digest = $('.aicard');
    expect(digest.querySelector('.md strong').textContent).toBe('Доброе утро!');
    expect(digest.textContent).toContain('Обновить дайджест');
    // AI-уведомление показано в карточке и не дублируется в общем списке
    expect(text).toContain('Заявка ACC-1 согласована');
    expect(text.match(/Доброе утро!/g)).toHaveLength(1);
    expect(text).toContain('Мария Кузнецова');
    expect(text).toContain('Первая задача');
    expect($$('[data-act^="askstep:"]').length).toBeGreaterThan(0);
  });

  it('обновить дайджест: запрос в ИИ-крон и перечитывание данных; ошибка — понятный тост', async () => {
    await click('[data-act="digest-refresh"]');
    expect(posts('/ai/proactive/digest')).toHaveLength(1);
    expect(posts('/ai/proactive/digest')[0].user).toBe('intern-1');
    expect($('#toast').textContent).toBe('Дайджест обновлён');
    overrides['POST /ai/proactive/digest'] = () => new Response(JSON.stringify({ detail: 'Недоступно' }), { status: 403 });
    await click('[data-act="digest-refresh"]');
    expect($('#toast').textContent).toBe('AI-buddy не ответил: Недоступно');
    delete overrides['POST /ai/proactive/digest'];
  });

  it('маршрут: этапы по порядку, отметка шага уходит в бэкенд', async () => {
    await page('onboard');
    const text = main();
    expect(text.indexOf('Первая неделя')).toBeLessThan(text.indexOf('Вторая неделя'));
    expect(text).toContain('После трёх месяцев');
    expect(text).toContain('Ждёт подтверждения');
    expect($('input[data-task="t1"]').disabled).toBe(true);
    const box = $('input[data-task="t3"]');
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(calls.find((c) => c.method === 'PUT' && c.path === '/api/v1/tasks/t3').body).toEqual({ action: 'complete' });
    expect($('#toast').textContent).toBe('Шаг выполнен');
    const work = $('input[data-task="t2"]');
    work.checked = true;
    work.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect($('#toast').textContent).toBe('Отмечено. Ждёт подтверждения наставника');
  });

  it('«Спросить AI» у шага открывает чат с вопросом по шагу и его подпунктам', async () => {
    overrides['POST /ai/chat'] = sse([
      ['conversation', { conversation_id: 'C-1' }],
      ['status', { text: 'Ищу в инструкциях…' }],
      ['token', { text: '**Шаг 1.** Открой Jira' }],
      ['sources', [{ title: 'Доступы', section: 'Jira' }, { title: 'Доступы', section: 'Jira' }, { title: 'Чек-лист', section: 'Чек-лист' }]],
      ['done', { answer: '...' }],
    ]);
    await click('[data-act="askstep:t2"]');
    await settle();
    const ask = calls.filter((c) => c.path === '/ai/chat').pop();
    expect(ask.body.message).toContain('«Проверить доступы» (Первая неделя)');
    expect(ask.body.message).toContain('Подпункты: Jira · GitLab');
    expect($('#breadcrumb').textContent).toBe('Помощник');
    const bubble = $$('.bubble.assistant').pop();
    expect(bubble.querySelector('.md strong').textContent).toBe('Шаг 1.');
    // одинаковые источники склеены, раздел без повтора названия
    expect(bubble.querySelector('.ai-sources').textContent).toBe('Источник: Доступы → Jira; Чек-лист');
    expect(app.state.aiConv).toBe('C-1');
  });

  it('чат: черновик заявки, подтверждение и отмена', async () => {
    overrides['POST /ai/chat'] = sse([
      ['token', { text: 'Готовлю заявку' }],
      ['action_draft', { action_id: 'ABS-7', type: 'absence', summary: 'Отгул: 2026-11-27', fields: { Вид: 'Отгул' } }],
      ['action_draft', { action_id: 'ABS-8', type: 'absence', summary: 'Отгул: 2026-11-28', fields: {} }],
      ['done', {}],
    ]);
    setValue('chatInput', 'Хочу отгул 27 ноября');
    $('#chatForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    expect(calls.filter((c) => c.path === '/ai/chat').pop().body.conversation_id).toBe('C-1');
    expect($$('.ai-card').length).toBe(2);
    await click('[data-chat-act="confirm:ABS-7"]');
    expect(posts('/ai/chat/actions/ABS-7/confirm')).toHaveLength(1);
    expect($('#toast').textContent).toBe('Заявка отправлена наставнику');
    expect(document.body.textContent).toContain('✓ Заявка отправлена наставнику');
    await click('[data-chat-act="cancel:ABS-8"]');
    expect(document.body.textContent).toContain('Отменено');
    overrides['POST /ai/chat/actions/ABS-7/confirm'] = new Response(JSON.stringify({ detail: 'Уже обработано' }), { status: 409 });
    app.state.chat.find((m) => (m.actions || []).some((a) => a.action_id === 'ABS-7')).actions[0].state = 'pending';
    app.render();
    await click('[data-chat-act="confirm:ABS-7"]');
    expect(document.body.textContent).toContain('Уже обработано');
    await app.chatAction('confirm', 'NOPE'); // неизвестный черновик — ничего не делает
  });

  it('чат: ошибка модели с повтором и недоступный сервис с локальным ответом', async () => {
    overrides['POST /ai/chat'] = sse([['error', { message: 'Модель сейчас не отвечает', retry: true }], ['done', {}]]);
    await click('[data-ask="Как оформить отгул?"]');
    expect(document.body.textContent).toContain('Модель сейчас не отвечает');
    overrides['POST /ai/chat'] = () => Promise.reject(new TypeError('Failed to fetch'));
    await click($$('[data-chat-act^="retry:"]').pop());
    expect(document.body.textContent).toContain('AI-сервис недоступен (Failed to fetch)');
    overrides['POST /ai/chat'] = new Response(JSON.stringify({ detail: 'Диалог не найден' }), { status: 404 });
    await app.sendChat('ещё вопрос');
    expect(app.state.aiConv).toBe(null); // устаревший диалог сброшен
    await app.sendChat('   '); // пустое — не отправляется
  });

  it('мои заявки: список, вопросы наставнику, история и повторная отправка', async () => {
    await page('requests');
    const text = main();
    expect(text).toContain('ABS-1');
    expect(text).not.toContain('ABS-9'); // черновики не показываются
    expect(text).toContain('ACC-001');
    expect(text).toContain('Ответ: make up · добавлен в базу знаний команды');
    expect(text).toContain('Ждёт ответа наставника');
    await click('[data-act="request:ABS-2"]');
    expect($('#modalBody').textContent).toContain('Наставник вернул на доработку');
    expect($('#modalBody').textContent).toContain('«Укажи причину»');
    await click('[data-act="resubmit:ABS-2"]');
    expect(posts('/api/v1/absences/ABS-2/submit')).toHaveLength(1);
    expect($('#toast').textContent).toBe('Заявка отправлена снова');
  });

  it('новая заявка: проверки формы, отгул и доступ из списка направления', async () => {
    await click('[data-act="newrequest"]');
    const kinds = [...$('#rKind').options].map((o) => o.value);
    expect(kinds).toContain('acc:jira:read');
    expect(kinds).not.toContain('acc:gitlab:edit'); // уже запрошен
    await click('[data-act="submitrequest"]');
    expect($('#toast').textContent).toBe('Укажи дату');
    $('#rDate').value = '2026-11-28';
    $('#rDateTo').value = '2026-11-27';
    await click('[data-act="submitrequest"]');
    expect($('#toast').textContent).toBe('Дата окончания раньше начала');
    $('#rDateTo').value = '';
    $('#rDetail').value = 'Экзамен';
    await click('[data-act="submitrequest"]');
    expect(posts('/api/v1/absences/draft')[0].body).toEqual({ kind: 'day_off', date_from: '2026-11-28', date_to: '2026-11-28', comment: 'Экзамен' });
    expect(posts('/api/v1/absences/ABS-NEW/submit')).toHaveLength(1);
    await click('[data-act="newrequest"]');
    $('#rKind').value = 'acc:jira:read';
    await click('[data-act="submitrequest"]');
    expect(posts('/api/v1/access-requests/draft')[0].body).toEqual({ system: 'jira', level: 'read', reason: 'Нужно для задач стажировки' });
    overrides['POST /api/v1/access-requests/draft'] = new Response(JSON.stringify({ message: 'Нет такого доступа' }), { status: 400 });
    await click('[data-act="newrequest"]');
    $('#rKind').value = 'acc:jira:read';
    await click('[data-act="submitrequest"]');
    expect($('#toast').textContent).toBe('Нет такого доступа');
    await click('[data-act="close"]');
  });

  it('справочник, навигация, закрытие окна и очистка чата', async () => {
    await page('knowledge');
    expect(main()).toContain('ПАМЯТКА / 01');
    await click('[data-act="go:chat"]');
    expect($('#breadcrumb').textContent).toBe('Помощник');
    await page('home');
    await click('[data-act="newrequest"]');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect($('#modal').classList.contains('open')).toBe(false);
    await click('[data-act="newrequest"]');
    await click('#modal'); // клик по фону
    expect($('#modal').classList.contains('open')).toBe(false);
    await click('#reset');
    expect(app.state.chat).toHaveLength(1);
    expect(app.state.aiConv).toBe(null);
    expect(JSON.parse(localStorage.getItem('pulse_avito_v3')).chat).toHaveLength(1);
  });
});
