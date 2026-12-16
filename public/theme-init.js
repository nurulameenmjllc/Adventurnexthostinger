// Runs before the app paints, so a dark-mode visitor never sees a white flash.
// This is a blocking script in index.html, kept out of the HTML so the
// Content-Security-Policy needs no 'unsafe-inline' for scripts.
;(function () {
  try {
    var stored = localStorage.getItem('adventur-next:theme')
    var theme =
      stored === 'dark' || stored === 'light'
        ? stored
        : window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
    if (theme === 'dark') document.documentElement.classList.add('dark')
    document.documentElement.style.colorScheme = theme
    var meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#071f2b' : '#eef2f2')
  } catch (e) {}
})()
