/**
 * Настройки веб-версии athead.
 *
 * proxyUrl:
 *   Адрес прокси, который пересылает запросы к API Яндекс Музыки, аудио и обложкам.
 *   • Пустая строка '' — прокси на том же адресе (локальный `npm start` в web/athead).
 *   • Для GitHub Pages укажите URL вашего Cloudflare Worker, проксирующего API
 *     Яндекс Музыки (пример: 'https://athead-proxy.vash-subdomen.workers.dev').
 *     Если поле пустое, веб-версия на Pages покажет предупреждение и предложит
 *     ввести токен вручную — плеер не сможет загрузить данные без прокси.
 *
 * yandexClientId:
 *   Client ID OAuth-приложения с https://oauth.yandex.ru/ — включает кнопку
 *   «Войти с Яндексом». Redirect URI приложения должен совпадать с адресом сайта
 *   (см. oauthRedirectUri). Если оставить пустым, останется только ручной ввод токена.
 *
 * oauthRedirectUri:
 *   Redirect URI, указанный в OAuth-приложении. Пустая строка — текущая страница
 *   сайта (location.origin + location.pathname), для этого репозитория это
 *   https://USERNAME.github.io/athead.web/app/. Тот же адрес нужно добавить
 *   в настройках приложения на https://oauth.yandex.ru/.
 */
window.ATHEAD_CONFIG = {
  proxyUrl: 'https://athead-proxy.arachinki.workers.dev',
  rpcUrl: 'https://functions.yandexcloud.net/d4em5jp68lueqam5nfja',
  yandexClientId: '',
  oauthRedirectUri: '',
  siteVersion: '0.4.0',
};
