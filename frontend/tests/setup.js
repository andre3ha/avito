// Node 26 добавил свой экспериментальный глобальный localStorage (без --localstorage-file он пустой),
// и в окружении vitest он перекрывает хранилище jsdom. Интерфейс в браузере работает с хранилищем
// окна — в тестах подставляем хранилище jsdom.
Object.defineProperty(globalThis, 'localStorage', {
  value: globalThis.jsdom.window.localStorage,
  configurable: true,
  writable: true,
});

// jsdom не умеет прокрутку окна — интерфейс прокручивает страницу наверх при смене раздела.
globalThis.jsdom.window.scrollTo = () => {};
window.scrollTo = () => {};
