/* Dashboard charts (Chart.js). Data comes from /api/dashboard/charts; no inline scripts (CSP). */
(function () {
  'use strict';

  var root = document.querySelector('[data-dashboard-charts]');
  if (!root || !window.Chart) return;

  var dark = document.documentElement.classList.contains('dark');
  var grid = dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)';
  var text = dark ? '#d6d3d1' : '#57534e';
  var GREEN = '#1f5e3b';
  var GOLD = '#c99a2e';
  var SKY = '#3b82a0';
  var CLASS_LABELS = { RAW_MATERIAL: 'Palay / raw', FINISHED_GOOD: 'Milled rice', BY_PRODUCT: 'By-products', SUPPLY: 'Supplies' };
  var CLASS_COLORS = { RAW_MATERIAL: GOLD, FINISHED_GOOD: GREEN, BY_PRODUCT: SKY, SUPPLY: '#a8a29e' };

  Chart.defaults.color = text;
  Chart.defaults.font.family = 'Inter, ui-sans-serif, system-ui, sans-serif';

  var peso = function (v) { return '₱' + Number(v).toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 0 }); };
  var kg = function (v) { return Number(v).toLocaleString('en-PH', { maximumFractionDigits: 0 }) + ' kg'; };
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function label(l, monthly) {
    var p = l.split('-');
    return monthly ? MONTHS[Number(p[1]) - 1] + ' ' + p[0] : Number(p[2]) + ' ' + MONTHS[Number(p[1]) - 1];
  }
  function done(canvas, message) {
    var box = canvas.parentNode.querySelector('.chart-loading');
    if (!box) return;
    if (message) box.textContent = message; else box.remove();
  }
  function axes(fmt) {
    return { x: { grid: { display: false } }, y: { beginAtZero: true, grid: { color: grid }, ticks: { callback: fmt } } };
  }

  fetch(root.getAttribute('data-url'), { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
    .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
    .then(function (d) {
      var labels = d.labels.map(function (l) { return label(l, d.monthly); });
      var c1 = document.getElementById('chart-sales');
      if (c1) {
        var sets = [];
        if (d.datasets.sales) sets.push({ label: 'Sales (invoiced)', data: d.datasets.sales, backgroundColor: GREEN, borderRadius: 3 });
        if (d.datasets.purchases) sets.push({ label: 'Purchases', data: d.datasets.purchases, backgroundColor: GOLD, borderRadius: 3 });
        new Chart(c1, { type: 'bar', data: { labels: labels, datasets: sets }, options: { maintainAspectRatio: false, scales: axes(peso),
          plugins: { tooltip: { callbacks: { label: function (c) { return c.dataset.label + ': ' + peso(c.parsed.y); } } } } } });
        done(c1);
      }
      var c2 = document.getElementById('chart-inventory');
      if (c2) {
        var mix = d.inventoryMix || [];
        if (!mix.length) done(c2, 'No stock on hand yet.');
        else {
          new Chart(c2, { type: 'doughnut', data: { labels: mix.map(function (m) { return CLASS_LABELS[m.label] || m.label; }),
            datasets: [{ data: mix.map(function (m) { return m.value; }), backgroundColor: mix.map(function (m) { return CLASS_COLORS[m.label] || '#78716c'; }), borderWidth: 0 }] },
          options: { maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { label: function (c) { return c.label + ': ' + peso(c.parsed); } } } } } });
          done(c2);
        }
      }
      var c3 = document.getElementById('chart-production');
      if (c3 && d.datasets.palayMilled) {
        new Chart(c3, { type: 'line', data: { labels: labels, datasets: [
          { label: 'Palay milled', data: d.datasets.palayMilled, borderColor: GOLD, backgroundColor: GOLD, tension: 0.25 },
          { label: 'Head rice output', data: d.datasets.riceOutput, borderColor: GREEN, backgroundColor: GREEN, tension: 0.25 },
          { label: 'By-products', data: d.datasets.byproducts, borderColor: SKY, backgroundColor: SKY, tension: 0.25 },
        ] }, options: { maintainAspectRatio: false, scales: axes(kg), plugins: { tooltip: { callbacks: { label: function (c) { return c.dataset.label + ': ' + kg(c.parsed.y); } } } } } });
        done(c3);
      }
    })
    .catch(function () {
      Array.prototype.forEach.call(root.querySelectorAll('canvas'), function (c) { done(c, 'Could not load chart data. Refresh the page to try again.'); });
    });
})();
