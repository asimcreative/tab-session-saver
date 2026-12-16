// Applies the saved theme ('system', 'light' or 'dark') before first paint
// and keeps following the operating system while 'system' is selected.
(function () {
  var KEY = 'tab-session-saver-theme';
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function saved() {
    try {
      var value = localStorage.getItem(KEY);
      return value === 'light' || value === 'dark' ? value : 'system';
    } catch (e) {
      return 'system';
    }
  }

  function apply(choice) {
    var resolved = choice === 'system' ? (media && media.matches ? 'dark' : 'light') : choice;
    document.documentElement.setAttribute('data-theme', resolved);
    document.documentElement.setAttribute('data-theme-choice', choice);
  }

  apply(saved());
  if (media && media.addEventListener) {
    media.addEventListener('change', function () {
      if (saved() === 'system') apply('system');
    });
  }

  window.TabTheme = {
    get: saved,
    set: function (choice) {
      try {
        if (choice === 'system') localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, choice);
      } catch (e) {
        /* storage unavailable: still apply for this page */
      }
      apply(choice);
    },
    next: function () {
      var order = ['system', 'light', 'dark'];
      var choice = order[(order.indexOf(saved()) + 1) % order.length];
      this.set(choice);
      return choice;
    }
  };
})();
