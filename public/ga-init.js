// Google Analytics 4 setup. The page passes the measurement ID in data-ga-id.
// This file is same-origin, so the Content-Security-Policy can stay free of
// 'unsafe-inline' for scripts.
;(function () {
  var script = document.currentScript
  var id = script && script.getAttribute('data-ga-id')
  if (!id) return
  window.dataLayer = window.dataLayer || []
  window.gtag =
    window.gtag ||
    function () {
      window.dataLayer.push(arguments)
    }
  window.gtag('js', new Date())
  window.gtag('config', id)
})()
