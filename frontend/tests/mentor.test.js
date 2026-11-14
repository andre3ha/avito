// Сценарий наставника: сводка, заявки, вопросы с базой знаний, шаги, встречи, повестка 1:1.
import { beforeAll, describe, expect, it } from 'vitest';
import { $, $$, boot, click, main, page, settle } from './fake.js';

let app, calls, overrides;
const sent = (method, path) => calls.filter((c) => c.method === method && c.path === path);

beforeAll(async () => {
  overrides = {};
  ({ app, calls } = await boot({ role: 'mentor', overrides: new Proxy({}, { get: (_, k) => overrides[k] }) }));
});

describe('наставник', () => {
  it('главная: стажёры, счётчики, повестка 1:1, база знаний команды, лента событий', () => {
    const text = main();
    expect($('#job').textContent).toBe('Наставник · Payments');
    expect(text).toContain('Видеть, где нужна помощь');
    expect(text).toContain('Александр Смирнов');
    expect(text).toContain('Дарья Романова');
    expect($('.aicard .md .md-h3').textContent).toBe('Александр');
    const kb = $$('.kbstats strong').map((x) => x.textContent);
    expect(kb).toEqual(['1', '1']); // один ответ в базе, один раз найден
    expect(text).toContain('AI-buddy ответил ответом наставника из базы');
    expect(text).toContain('custom.thing'); // незнакомое событие показывается как есть
    // счётчики в меню: заявки на подтверждение и вопросы без ответа
    expect($('[data-page="requests"] .count').textContent).toBe('1');
    expect($('[data-page="questions"] .count').textContent).toBe('1');
  });

  it('повестка по кнопке', async () => {
    await click('[data-act="agenda-refresh"]');
    expect(sent('POST', '/ai/proactive/agenda')[0].user).toBe('mentor-1');
    expect($('#toast').textContent).toBe('Повестка собрана');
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
    expect(sent('POST', '/api/v1/requests/absences/ABS-1/return')[0].body).toEqual({ comment: 'Приложи справку' });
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
    expect(sent('POST', '/api/v1/mentor/questions/Q-2/answer')[0].body).toEqual({ answer: 'Смотрим на цели из плана', add_to_kb: true });
    expect($('#toast').textContent).toBe('Ответ отправлен и добавлен в базу знаний');
    $('#ans-Q-2').value = 'Обсудим на 1:1';
    $('#kb-Q-2').checked = false;
    await click('[data-act="answer:Q-2"]');
    expect(sent('POST', '/api/v1/mentor/questions/Q-2/answer')[1].body.add_to_kb).toBe(false);
    expect($('#toast').textContent).toBe('Ответ отправлен стажёру');
  });

  it('контроль этапов: подтвердить и вернуть шаг, назначить новый', async () => {
    await page('people');
    await click('[data-act="focus:intern-1"]');
    expect($('#breadcrumb').textContent).toBe('Контроль этапов');
    expect(main()).toContain('назначен наставником');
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
    expect(sent('POST', '/api/v1/mentor/trainees/intern-1/tasks')[0].body).toEqual({ title: 'Поднять сервис: по README', when: 'W2' });
    const sel = $('#personSelect');
    sel.value = 'intern-2';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(app.state.focus).toBe('intern-2');
  });

  it('встречи: заметка 1:1 создаёт встречу и прикрепляет текст', async () => {
    await page('notes');
    const sel = $('#personSelect');
    sel.value = 'intern-1';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(main()).toContain('Заметка сохранена в бэкенде.');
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
  });

  it('стажёр не может создать заявку из-под наставника; ошибка бэкенда — тост', async () => {
    app.act('newrequest');
    expect($('#toast').textContent).toBe('Создавать заявки может стажёр');
    overrides['POST /api/v1/requests/absences/ABS-1/confirm'] = new Response(JSON.stringify({ message: 'недоступно в текущем статусе' }), { status: 409 });
    await page('requests');
    await click('[data-act="request:ABS-1"]');
    await click('[data-act="mconfirm:ABS-1"]');
    expect($('#toast').textContent).toBe('недоступно в текущем статусе');
  });
});
