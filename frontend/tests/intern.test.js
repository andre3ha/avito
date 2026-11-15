// Сценарий стажёра: главная с инструкцией и календарём, маршрут по этапам с долгами, «Спросить AI»,
// четыре сценария помощника, заявки без ручной формы, профиль по клику на имя.
import { beforeAll, describe, expect, it } from 'vitest';
import { $, $$, boot, click, main, page, settle, setValue, sse } from './fake.js';

let app, calls, overrides;
const posts = (path) => calls.filter((c) => c.method !== 'GET' && c.path.includes(path));

beforeAll(async () => {
  overrides = {};
  ({ app, calls } = await boot({
    role: 'intern',
    overrides: new Proxy({}, { get: (_, k) => overrides[k] }),
  }));
});

describe('стажёр', () => {
  it('главная: что такое Пульс и как пользоваться разделами, команда, календарь, дайджест', async () => {
    const text = main();
    expect($('#who').textContent).toBe('Александр Смирнов');
    expect($('#job').textContent).toBe('Backend · Payments');
    expect($('#env').textContent).toBe('Данные из API');
    expect(text).toContain('Привет, Александр!');
    expect(text).toContain('Что такое Пульс');
    // инструкция по каждому разделу, включая профиль
    expect($$('.guide-card strong').map((x) => x.textContent.replace(' ↗', ''))).toEqual([
      'Помощник',
      'Маршрут адаптации',
      'Мои заявки',
      'Профиль',
    ]);
    expect($$('.flow-step').length).toBe(4);
    // наставник, руководитель и HR BP с тем, к кому с чем идти
    expect($$('.contact strong').map((x) => x.textContent)).toEqual([
      'Мария Кузнецова',
      'Елена Волкова',
      'Ольга Миронова',
    ]);
    expect(text).toContain('HR BP');
    // нет мелкой подписи под заголовком и подвала с оговорками
    expect($('.lede')).toBeNull();
    expect($('.footer')).toBeNull();
    // дайджест от ИИ-крона
    expect($('.aicard .md strong').textContent).toBe('Доброе утро!');
    expect(text.match(/Доброе утро!/g)).toHaveLength(1);
    await click('.guide-card[data-act="go:onboard"]');
    expect($('#breadcrumb').textContent).toBe('Маршрут адаптации');
    await page('home');
  });

  it('календарь: долги, сроки шагов, встречи, уведомления и отсутствия; выбор дня и месяца', async () => {
    expect($('.cal-nav span').textContent).toBe('ноябрь 2026 г.');
    expect($('.cal-cell.today .cal-num').textContent).toBe('15');
    // неделя 1 закончилась 10.11 — незакрытый шаг стал долгом
    const d10 = $('[data-act="day:2026-11-10"]');
    expect(d10.querySelector('.k-debt')).not.toBeNull();
    const legend = $('.cal-legend').textContent;
    for (const k of ['Срок шага', 'Долг', 'Встреча', 'Уведомление', 'Отсутствие'])
      expect(legend).toContain(k);
    // справа — ближайшее: встреча 18.11 и срок второй недели 17.11
    const side = $('.cal-side').textContent;
    expect(side).toContain('Ближайшее');
    expect(side).toContain('Обсуждение целей');
    expect(side).toContain('Курс по Go');
    await click('[data-act="day:2026-11-27"]');
    expect($('.cal-side').textContent).toContain('Отгул — у наставника');
    await click('[data-act="day:2026-11-27"]'); // повторный клик снимает выбор
    expect($('.cal-side').textContent).toContain('Ближайшее');
    await click('[data-act="day:2026-11-03"]');
    expect($('.cal-side').textContent).toContain('На этот день ничего нет.');
    await click('[data-act="day:"]');
    await click('[data-act="cal:1"]');
    expect($('.cal-nav span').textContent).toBe('декабрь 2026 г.');
    expect($('[data-act="day:2026-12-03"] .k-task')).not.toBeNull(); // срок первого месяца
    await click('[data-act="cal:-1"]');
    expect($('.cal-nav span').textContent).toBe('ноябрь 2026 г.');
  });

  it('обновить дайджест: запрос в ИИ-крон и перечитывание данных; ошибка — понятный тост', async () => {
    await click('[data-act="digest-refresh"]');
    expect(posts('/ai/proactive/digest')).toHaveLength(1);
    expect(posts('/ai/proactive/digest')[0].user).toBe('intern-1');
    expect($('#toast').textContent).toBe('Дайджест обновлён');
    overrides['POST /ai/proactive/digest'] = () =>
      new Response(JSON.stringify({ detail: 'Недоступно' }), { status: 403 });
    await click('[data-act="digest-refresh"]');
    expect($('#toast').textContent).toBe('AI-buddy не ответил: Недоступно');
    delete overrides['POST /ai/proactive/digest'];
  });

  it('маршрут: открыта текущая неделя, остальные этапы свёрнуты и раскрываются по клику; долги сверху', async () => {
    await page('onboard');
    const text = main();
    expect($('.lede')).toBeNull(); // нет мелкой подписи-описания
    const heads = $$('.phase-head').map((b) => b.querySelector('.phase-name').textContent);
    expect(heads).toEqual([
      'Первая неделя',
      'Вторая неделя',
      'Третья неделя',
      'Первый месяц',
      'После трёх месяцев',
    ]);
    const open = $$('.phase.open .phase-name').map((x) => x.textContent);
    expect(open).toEqual(['Вторая неделя']); // 15.11 — вторая неделя стажировки
    expect($('.phase.current .tag.blue').textContent).toBe('сейчас');
    expect($('.phase-head[data-act="phase:W1"] .tag.orange').textContent).toBe('долгов: 1');
    expect($('.phase-head[data-act="phase:W2"]').textContent).toContain('до 17.11');
    // долги прошлых этапов — отдельным блоком
    expect($('.debts h2').textContent).toBe('Долги с прошлых этапов · 1');
    expect($('.debts').textContent).toContain('Проверить доступы');
    expect($('.debts .tag.orange').textContent).toBe('Долг');
    expect($('.debts .subs').textContent).toBe('JiraGitLab'); // подпункты как в Excel
    // раскрыть первый месяц, свернуть вторую неделю
    await click('[data-act="phase:M1"]');
    await click('[data-act="phase:W2"]');
    expect($$('.phase.open .phase-name').map((x) => x.textContent)).toEqual(['Первый месяц']);
    expect($('.phase.open .subs').textContent).toContain('Scrum на практике');
    // при повторном входе — снова только текущий этап
    await page('home');
    await page('onboard');
    expect($$('.phase.open .phase-name').map((x) => x.textContent)).toEqual(['Вторая неделя']);
    expect($('input[data-task="t4"]').disabled).toBe(true);
    expect(text).toContain('Ждёт подтверждения');
    const box = $('input[data-task="t3"]');
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(calls.find((c) => c.method === 'PUT' && c.path === '/api/v1/tasks/t3').body).toEqual({
      action: 'complete',
    });
    expect($('#toast').textContent).toBe('Шаг выполнен');
    const debt = $('.debts input[data-task="t2"]');
    debt.checked = true;
    debt.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect($('#toast').textContent).toBe('Отмечено. Ждёт подтверждения наставника');
  });

  it('долги: «Спросить AI, как закрыть» отправляет список долгов в чат', async () => {
    overrides['POST /ai/chat'] = sse([
      ['token', { text: 'Начни с доступов' }],
      ['done', {}],
    ]);
    await page('onboard');
    await click('[data-act="askdebts"]');
    await settle();
    const ask = calls.filter((c) => c.path === '/ai/chat').pop();
    expect(ask.body.message).toContain('«Проверить доступы» (Первая неделя)');
    expect($('#breadcrumb').textContent).toBe('Помощник');
  });

  it('«Спросить AI» у шага открывает чат с вопросом по шагу и его подпунктам', async () => {
    overrides['POST /ai/chat'] = sse([
      ['conversation', { conversation_id: 'C-1' }],
      ['status', { text: 'Ищу в инструкциях…' }],
      ['token', { text: '**Шаг 1.** Открой Jira' }],
      [
        'sources',
        [
          { title: 'Доступы', section: 'Jira' },
          { title: 'Доступы', section: 'Jira' },
          { title: 'Чек-лист', section: 'Чек-лист' },
        ],
      ],
      ['done', { answer: '...' }],
    ]);
    await page('onboard');
    await click('[data-act="askstep:t2"]');
    await settle();
    const ask = calls.filter((c) => c.path === '/ai/chat').pop();
    expect(ask.body.message).toContain('«Проверить доступы» (Первая неделя)');
    expect(ask.body.message).toContain('Подпункты: Jira · GitLab');
    expect($('#breadcrumb').textContent).toBe('Помощник');
    const bubble = $$('.bubble.assistant').pop();
    expect(bubble.querySelector('.sender').textContent).toBe('AI-buddy');
    expect(bubble.querySelector('.md strong').textContent).toBe('Шаг 1.');
    // одинаковые источники склеены, раздел без повтора названия
    expect(bubble.querySelector('.ai-sources').textContent).toBe('Источник: Доступы → Jira; Чек-лист');
    expect(app.state.aiConv).toBe('C-1');
  });

  it('помощник: четыре сценария вместо подсказок, без боковой панели контекста', async () => {
    overrides['POST /ai/chat'] = sse([
      ['token', { text: 'ok' }],
      ['done', {}],
    ]);
    expect($$('.scenarios strong').map((x) => x.textContent)).toEqual([
      'Оформить заявление',
      'Получить доступы',
      'Что делать дальше',
      'Передать вопрос наставнику',
    ]);
    expect($('.side-info')).toBeNull();
    for (const [i, expected] of [
      [0, 'оформить заявление'],
      [1, 'доступы'],
      [2, 'делать дальше'],
      [3, 'вопрос наставнику'],
    ]) {
      await click($$('.scenarios button')[i]);
      expect(
        calls
          .filter((c) => c.path === '/ai/chat')
          .pop()
          .body.message.toLowerCase(),
      ).toContain(expected);
    }
  });

  it('чат: черновик заявки, подтверждение и отмена', async () => {
    overrides['POST /ai/chat'] = sse([
      ['token', { text: 'Готовлю заявку' }],
      [
        'action_draft',
        { action_id: 'ABS-7', type: 'absence', summary: 'Отгул: 2026-11-27', fields: { Вид: 'Отгул' } },
      ],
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
    overrides['POST /ai/chat/actions/ABS-7/confirm'] = new Response(
      JSON.stringify({ detail: 'Уже обработано' }),
      { status: 409 },
    );
    app.state.chat.find((m) => (m.actions || []).some((a) => a.action_id === 'ABS-7')).actions[0].state =
      'pending';
    app.render();
    await click('[data-chat-act="confirm:ABS-7"]');
    expect(document.body.textContent).toContain('Уже обработано');
    await app.chatAction('confirm', 'NOPE'); // неизвестный черновик — ничего не делает
  });

  it('чат: ошибка модели с повтором и недоступный сервис с локальным ответом', async () => {
    overrides['POST /ai/chat'] = sse([
      ['error', { message: 'Модель сейчас не отвечает', retry: true }],
      ['done', {}],
    ]);
    await click($$('.scenarios button')[2]);
    expect(document.body.textContent).toContain('Модель сейчас не отвечает');
    overrides['POST /ai/chat'] = () => Promise.reject(new TypeError('Failed to fetch'));
    await click($$('[data-chat-act^="retry:"]').pop());
    expect(document.body.textContent).toContain('AI-сервис недоступен (Failed to fetch)');
    overrides['POST /ai/chat'] = new Response(JSON.stringify({ detail: 'Диалог не найден' }), {
      status: 404,
    });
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
    // ни кнопки «Создать заявку», ни ссылок «Подробнее», ни оговорок про демо
    expect(text).not.toContain('Создать заявку');
    expect(text).not.toContain('Подробнее');
    expect($('.notice')).toBeNull();
    await click('tr[data-act="request:ABS-2"]'); // строка целиком открывает заявку
    expect($('#modalBody').textContent).toContain('Наставник вернул на доработку');
    expect($('#modalBody').textContent).toContain('«Укажи причину»');
    await click('[data-act="resubmit:ABS-2"]');
    expect(posts('/api/v1/absences/ABS-2/submit')).toHaveLength(1);
    expect($('#toast').textContent).toBe('Заявка отправлена снова');
  });

  it('профиль: личный кабинет со статистикой открывается по клику на имя внизу меню', async () => {
    expect($$('#nav button').map((b) => b.textContent)).toEqual([
      'Главная',
      'Помощник',
      'Маршрут адаптации',
      'Мои заявки',
    ]);
    await click('#profileLink');
    expect($('#breadcrumb').textContent).toBe('Профиль');
    expect($('#profileLink').classList.contains('active')).toBe(true);
    const text = main();
    expect(text).toContain('день 12 стажировки');
    expect(text).toContain('наставник Мария Кузнецова');
    const m = Object.fromEntries(
      $$('.metric').map((x) => [x.querySelector('span').textContent, x.querySelector('strong').textContent]),
    );
    expect(m).toMatchObject({
      Прогресс: '29%',
      Шаги: '2/7',
      Долги: '1',
      Заявки: '2/3',
      Вопросы: '1/2',
      Цели: '0/1',
    });
    expect($$('.barrow span').map((x) => x.textContent)).toContain('Первый месяц');
    expect(text).toContain('Первая задача');
  });

  it('навигация, закрытие окна и очистка чата', async () => {
    await page('requests');
    await click('tr[data-act="request:ABS-1"]');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect($('#modal').classList.contains('open')).toBe(false);
    await click('tr[data-act="request:ABS-1"]');
    await click('#modal'); // клик по фону
    expect($('#modal').classList.contains('open')).toBe(false);
    await click('tr[data-act="request:ABS-1"]');
    await click('[data-act="close"]');
    expect($('#modal').classList.contains('open')).toBe(false);
    // длинная история: раньше после обрезки до 24 сообщений «первым» оставалось старое сообщение
    for (let i = 0; i < 30; i++) app.state.chat.push({ from: 'user', text: 'старое ' + i });
    app.state.chat = app.state.chat.slice(-24);
    await click('#reset');
    expect(app.state.chat).toHaveLength(0); // очистка — полностью пустой чат
    expect(app.state.aiConv).toBe(null);
    expect(JSON.parse(localStorage.getItem('pulse_avito_v3')).chat).toHaveLength(0);
    await page('chat');
    expect($$('.bubble')).toHaveLength(0);
    expect($('.chat-empty').textContent).toContain('Привет! Я AI-buddy.');
    app.state.page = 'knowledge'; // старого справочника больше нет — открывается главная
    app.render();
    expect($('#breadcrumb').textContent).toBe('Главная');
  });
});
