// Applies the saved theme before first paint (external file: the CSP forbids inline scripts).
(function () {
  try {
    var t = localStorage.getItem('rmp-theme');
    if (t === 'dark' || (!t && window.matchMedia('(prefers-color-scheme: dark)').matches)) document.documentElement.classList.add('dark');
    if (localStorage.getItem('rmp-sidebar') === 'collapsed') document.documentElement.classList.add('sidebar-collapsed');
  } catch (e) { /* storage unavailable */ }
})();
