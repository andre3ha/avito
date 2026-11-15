// Сценарий наставника: главная (траектории, лента, календарь встреч, повестка 1:1), стажёры с шагами
// и целями руководителя на той же вкладке, заявки, вопросы с базой знаний, встречи, профиль.
import { beforeAll, describe, expect, it } from 'vitest';
import { $, $$, boot, click, main, page, settle } from './fake.js';

let app, calls, overrides;
const sent = (method, path) => calls.filter((c) => c.method === method && c.path === path);

beforeAll(async () => {
  overrides = {};
  ({ app, calls } = await boot({
    role: 'mentor',
    overrides: new Proxy({}, { get: (_, k) => overrides[k] }),
  }));
});

describe('наставник', () => {
  it('главная: траектории стажёров, лента событий, календарь встреч и повестка 1:1', () => {
    const text = main();
    expect($('#job').textContent).toBe('Наставник · Payments');
    expect(text).toContain('Здравствуйте, Мария!');
    expect(text).toContain('Траектории стажёров');
    expect(text).toContain('Александр Смирнов');
    expect(text).toContain('Дарья Романова');
    expect(text).toContain('долгов: 1');
    expect(text).toContain('AI-buddy ответил ответом наставника из базы');
    expect(text).toContain('custom.thing'); // незнакомое событие показывается как есть
    expect($('.cal h2').textContent).toBe('Календарь встреч');
    expect($('[data-act="day:2026-11-13"] .k-meeting')).not.toBeNull();
    expect($('.cal-side').textContent).toContain('Обсуждение целей · ');
    expect($('.cal-side').textContent).toContain('Александр Смирнов');
    expect($('.aicard .md .md-h3').textContent).toBe('Александр');
    // меню: без «Контроля этапов» и «Справочника»; счётчики заявок и вопросов
    expect($$('#nav button').map((b) => b.firstChild.textContent.trim())).toEqual([
      'Главная',
      'Стажёры',
      'Заявки',
      'Вопросы',
      'Встречи',
    ]);
    expect($('[data-page="requests"] .count').textContent).toBe('1');
    expect($('[data-page="questions"] .count').textContent).toBe('1');
  });

  it('повестка по кнопке', async () => {
    await click('[data-act="agenda-refresh"]');
    expect(sent('POST', '/ai/proactive/agenda')[0].user).toBe('mentor-1');
    expect($('#toast').textContent).toBe('Повестка собрана');
  });

  it('стажёры: «Открыть» раскрывает шаги на этой же вкладке — подтвердить, вернуть, назначить новый', async () => {
    await click('[data-act="open:intern-1"]'); // с главной — сразу в «Стажёры» с открытой карточкой
    expect($('#breadcrumb').textContent).toBe('Стажёры');
    expect($('.student-card.active h2').textContent).toBe('Александр Смирнов');
    expect($('#detail h2').textContent).toBe('Александр Смирнов · 29%');
    expect($$('#detail .phase.open .phase-name').map((x) => x.textContent)).toEqual(['Вторая неделя']);
    expect(main()).toContain('от наставника');
    await click('[data-act="taskconfirm:t4"]');
    expect(sent('PUT', '/api/v1/tasks/t4')[0].body).toEqual({ action: 'confirm' });
    await click('[data-act="taskreturn:t4"]');
    expect(sent('PUT', '/api/v1/tasks/t4')[1].body).toEqual({ action: 'return' });
    await click('[data-act="newtask"]');
    await click('[data-act="submittask"]');
    expect($('#toast').textContent).toBe('Заполни название шага');
    $('#tTitle').value = 'Поднять сервис';
    $('#tDesc').value = 'по README';
    $('#tPhase').value = 'W2';
    await click('[data-act="submittask"]');
    expect(sent('POST', '/api/v1/mentor/trainees/intern-1/tasks')[0].body).toEqual({
      title: 'Поднять сервис: по README',
      when: 'W2',
    });
    // этап, где стажёр ждёт подтверждения, виден даже свёрнутым
    await click('[data-act="open:intern-2"]');
    expect($('#detail .phase-head[data-act="phase:W1"]').textContent).toContain('ждут подтверждения: 1');
    await click('[data-act="open:intern-2"]'); // повторно — свернуть
    expect($('#detail')).toBeNull();
  });

  it('цели руководителя: наставник разбивает цель на задачи в маршруте стажёра', async () => {
    await click('[data-act="open:intern-1"]');
    const goal = $('#detail .goalrow');
    expect(goal.textContent).toContain('Первая задача');
    expect(goal.querySelector('.goal-tasks').textContent).toContain('✓ Разобрать ревью первого MR');
    await click('[data-act="goaltask:G-1"]');
    expect($('#modalTitle').textContent).toBe('Задача к цели');
    expect($('#tGoal').value).toBe('G-1');
    expect($('#tPhase').value).toBe('W2'); // по умолчанию — текущий этап
    $('#tTitle').value = 'Сделать первый MR';
    await click('[data-act="submittask"]');
    expect(sent('POST', '/api/v1/mentor/trainees/intern-1/tasks')[1].body).toEqual({
      title: 'Сделать первый MR (цель: Первая задача)',
      when: 'W2',
    });
    expect($('#toast').textContent).toBe('Задача к цели добавлена в маршрут');
    await click('[data-act="open:intern-2"]');
    expect($('#detail').textContent).toContain('Период 16.11.2026 — 15.12.2026 · Компонент принят');
    expect($('#detail').textContent).toContain('Задач к цели пока нет — разбей её на шаги.');
  });

  it('заявки: возврат требует комментарий, подтверждение уходит руководителю', async () => {
    await page('requests');
    expect(main()).toContain('1 ждут вашего решения');
    await click('[data-act="request:ABS-1"]');
    expect($('#modalBody').textContent).toContain('Отправлена наставнику');
    await click('[data-act="return:ABS-1"]');
    expect($('#toast').textContent).toBe('Напиши, что исправить');
    $('#reqComment').value = 'Приложи справку';
    await click('[data-act="return:ABS-1"]');
    expect(sent('POST', '/api/v1/requests/absences/ABS-1/return')[0].body).toEqual({
      comment: 'Приложи справку',
    });
    await click('[data-act="request:ABS-1"]');
    await click('[data-act="mconfirm:ABS-1"]');
    expect(sent('POST', '/api/v1/requests/absences/ABS-1/confirm')).toHaveLength(1);
    expect($('#toast').textContent).toBe('Заявка передана руководителю');
  });

  it('вопросы: ответ в базу знаний по умолчанию, без галочки — только стажёру', async () => {
    await page('questions');
    const text = main();
    expect(text).toContain('В базе знаний команды');
    expect(text).toContain('Контекст: нет в базе');
    expect($('#kb-Q-2').checked).toBe(true);
    await click('[data-act="answer:Q-2"]');
    expect($('#toast').textContent).toBe('Напиши ответ');
    $('#ans-Q-2').value = 'Смотрим на цели из плана';
    await click('[data-act="answer:Q-2"]');
    expect(sent('POST', '/api/v1/mentor/questions/Q-2/answer')[0].body).toEqual({
      answer: 'Смотрим на цели из плана',
      add_to_kb: true,
    });
    expect($('#toast').textContent).toBe('Ответ отправлен и добавлен в базу знаний');
    $('#ans-Q-2').value = 'Обсудим на 1:1';
    $('#kb-Q-2').checked = false;
    await click('[data-act="answer:Q-2"]');
    expect(sent('POST', '/api/v1/mentor/questions/Q-2/answer')[1].body.add_to_kb).toBe(false);
    expect($('#toast').textContent).toBe('Ответ отправлен стажёру');
  });

  it('встречи: заметка 1:1 создаёт встречу и прикрепляет текст; встречу можно назначить на дату', async () => {
    await page('notes');
    const sel = $('#personSelect');
    sel.value = 'intern-1';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(main()).toContain('Заметка сохранена в бэкенде.');
    expect(main()).toContain('запланирована');
    await click('[data-act="newnote"]');
    await click('[data-act="submitnote"]');
    expect($('#toast').textContent).toBe('Добавь текст записи');
    $('#nText').value = 'Обсудили доступы';
    await click('[data-act="submitnote"]');
    const meeting = sent('POST', '/api/v1/meetings')[0].body;
    expect(meeting).toMatchObject({ title: 'Встреча 1:1', type: 'one_on_one', participant_id: 'intern-1' });
    expect(meeting.starts_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    expect(sent('POST', '/api/v1/meetings/MEET-NEW/notes')[0].body).toEqual({ content: 'Обсудили доступы' });
    expect(app.state.noteCache['MEET-NEW']).toBe('Обсудили доступы');
    await click('[data-act="newmeeting"]');
    expect($('#mDate').value).toBe('2026-11-16');
    $('#mType').value = 'feedback';
    await click('[data-act="submitmeeting"]');
    expect(sent('POST', '/api/v1/meetings')[1].body).toMatchObject({
      title: 'Обратная связь',
      type: 'feedback',
      participant_id: 'intern-1',
    });
  });

  it('профиль: статистика по стажёрам и база знаний команды', async () => {
    await click('#profileLink');
    expect($('#breadcrumb').textContent).toBe('Профиль');
    const m = Object.fromEntries(
      $$('.metric').map((x) => [x.querySelector('span').textContent, x.querySelector('strong').textContent]),
    );
    expect(m).toMatchObject({
      Стажёров: '2',
      Долги: '1',
      'На подтверждение': '2',
      Вопросы: '1',
      Встречи: '2',
    });
    const rows = $$('.data-table tbody tr').map((r) => r.textContent);
    expect(rows[0]).toContain('Александр Смирнов');
    expect(rows[0]).toContain('2/7');
    const kb = $$('.kbstats strong').map((x) => x.textContent);
    expect(kb).toEqual(['1', '1']); // один ответ в базе, один раз найден
    await click('tr[data-act="open:intern-2"]');
    expect($('#detail h2').textContent).toContain('Дарья Романова');
  });

  it('ошибка бэкенда — тост с его сообщением', async () => {
    overrides['POST /api/v1/requests/absences/ABS-1/confirm'] = new Response(
      JSON.stringify({ message: 'недоступно в текущем статусе' }),
      { status: 409 },
    );
    await page('requests');
    await click('[data-act="request:ABS-1"]');
    await click('[data-act="mconfirm:ABS-1"]');
    expect($('#toast').textContent).toBe('недоступно в текущем статусе');
  });
});
