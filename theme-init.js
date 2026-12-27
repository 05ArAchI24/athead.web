/* Тема применяется до первой отрисовки, чтобы не было вспышки светлого фона. */
(function () {
  var root = document.documentElement;
  root.classList.add('js');
  var theme = 'dark';
  try {
    var saved = localStorage.getItem('athead.site.theme');
    if (saved === 'light' || saved === 'dark') theme = saved;
  } catch (e) {
    /* localStorage может быть недоступен — остаёмся на тёмной теме. */
  }
  root.dataset.theme = theme;
})();
