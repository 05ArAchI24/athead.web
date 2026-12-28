/**
 * Настройки веб-версии athead.
 *
 * proxyUrl:
 *   Адрес прокси, который пересылает запросы к API Яндекс Музыки, аудио и обложкам.
 *   • Пустая строка '' — прокси на том же адресе (локальный `npm start` в web/athead).
 *   • Для GitHub Pages укажите URL вашего Cloudflare Worker, например:
 *       proxyUrl: 'https://athead-proxy.vash-subdomen.workers.dev'
 *
 * rpcUrl (необязательно):
 *   Отдельный адрес для RPC-запросов к API Яндекса (POST {channel, args}).
 *   Нужен, если основной прокси не может ходить в API (например, Яндекс отвечает
 *   451 с зарубежных хостингов), а аудио/обложки продолжают идти через proxyUrl.
 *   Пример: функция Yandex Cloud Functions — 'https://functions.yandexcloud.net/<id>'.
 *   Если пусто — RPC идёт на <proxyUrl>/rpc, как раньше.
 *
 * yandexClientId:
 *   Client ID OAuth-приложения с https://oauth.yandex.ru/ — включает кнопку
 *   «Войти с Яндексом». Redirect URI приложения должен совпадать с адресом сайта
 *   (см. oauthRedirectUri). Если оставить пустым, останется только ручной ввод токена.
 *
 * oauthRedirectUri:
 *   Redirect URI, указанный в OAuth-приложении. Пустая строка — текущая страница
 *   сайта (location.origin + location.pathname), например https://USERNAME.github.io/athead/.
 */
window.ATHEAD_CONFIG = {
  proxyUrl: 'https://athead-proxy.arachinki.workers.dev',
  rpcUrl: 'https://functions.yandexcloud.net/d4em5jp68lueqam5nfja',
  yandexClientId: '2fdb129ee64b462c8497a0a7b72ce507',
  oauthRedirectUri: 'https://oauth.yandex.ru/verification_code',
  siteVersion: '0.4.0',
};
