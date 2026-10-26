/* RiceMill Pro client behaviour. Progressive enhancement only: every action also works as a plain form/link,
   and the server re-validates and recalculates everything. No inline scripts (CSP). */
(function () {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var csrf = ($('meta[name="csrf-token"]') || {}).content;

  function icons() { if (window.lucide) window.lucide.createIcons({ attrs: { 'aria-hidden': 'true' } }); }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } return null; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  // ---------- Theme ----------
  $$('[data-theme-toggle]').forEach(function (b) {
    b.addEventListener('click', function () {
      var dark = document.documentElement.classList.toggle('dark');
      store('rmp-theme', dark ? 'dark' : 'light');
    });
  });

  // ---------- Sidebar ----------
  var sidebar = $('#sidebar');
  var overlay = $('#sidebar-overlay');
  function openSidebar(open) {
    if (!sidebar) return;
    sidebar.classList.toggle('-translate-x-full', !open);
    if (overlay) overlay.classList.toggle('hidden', !open);
  }
  $$('[data-sidebar-open]').forEach(function (b) { b.addEventListener('click', function () { openSidebar(true); }); });
  $$('[data-sidebar-close]').forEach(function (b) { b.addEventListener('click', function () { openSidebar(false); }); });
  $$('[data-sidebar-collapse]').forEach(function (b) {
    b.addEventListener('click', function () {
      var c = document.documentElement.classList.toggle('sidebar-collapsed');
      store('rmp-sidebar', c ? 'collapsed' : 'expanded');
    });
  });
  $$('[data-nav-toggle]').forEach(function (b) {
    b.addEventListener('click', function () {
      if (document.documentElement.classList.contains('sidebar-collapsed') && window.innerWidth >= 1024) {
        document.documentElement.classList.remove('sidebar-collapsed');
        store('rmp-sidebar', 'expanded');
      }
      var panel = b.nextElementSibling;
      var open = panel.hasAttribute('hidden');
      panel.toggleAttribute('hidden', !open);
      b.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  });

  // ---------- Dropdowns ----------
  function closeDropdowns(except) {
    $$('[data-dropdown]').forEach(function (b) {
      var m = document.getElementById(b.getAttribute('data-dropdown'));
      if (m && m !== except) { m.hidden = true; b.setAttribute('aria-expanded', 'false'); }
    });
  }
  $$('[data-dropdown]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      var m = document.getElementById(b.getAttribute('data-dropdown'));
      closeDropdowns(m);
      m.hidden = !m.hidden;
      b.setAttribute('aria-expanded', m.hidden ? 'false' : 'true');
      if (!m.hidden && b.hasAttribute('data-notifications-url')) loadNotifications(b.getAttribute('data-notifications-url'), m);
    });
  });
  document.addEventListener('click', function (e) { if (!e.target.closest('.dropdown')) closeDropdowns(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closeDropdowns(); openSidebar(false); } });

  // ---------- Notifications ----------
  function loadNotifications(url, menu) {
    var list = $('[data-notifications-list]', menu);
    fetch(url, { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
      .then(function (data) {
        if (!data.items.length) { list.innerHTML = '<div class="px-4 py-8 text-center text-sm text-stone-500">You\'re all caught up.</div>'; return; }
        list.innerHTML = data.items.map(function (n) {
          var tone = n.severity === 'CRITICAL' ? 'text-red-700' : n.severity === 'WARNING' ? 'text-gold-600' : 'text-brand-700';
          return '<a href="/notifications/' + n.id + '/open" class="block border-b border-stone-100 px-4 py-3 hover:bg-stone-50 dark:border-stone-800 dark:hover:bg-stone-800 ' + (n.is_read ? 'opacity-70' : '') + '">' +
            '<div class="flex items-start gap-2"><span class="mt-1.5 h-2 w-2 shrink-0 rounded-full ' + (n.is_read ? 'bg-stone-300' : 'bg-current ' + tone) + '"></span>' +
            '<div class="min-w-0"><div class="text-sm font-medium ' + tone + '">' + esc(n.title) + '</div><div class="mt-0.5 text-xs text-stone-600 dark:text-stone-300">' + esc(n.message) + '</div>' +
            '<div class="mt-1 text-[11px] text-stone-400">' + esc(n.created) + '</div></div></div></a>';
        }).join('');
      })
      .catch(function () { list.innerHTML = '<div class="px-4 py-6 text-center text-sm text-red-700">Could not load notifications. <a class="link" href="/notifications">Open the list</a>.</div>'; });
  }

  // ---------- Toasts ----------
  $$('[data-toast]').forEach(function (t) {
    var close = function () { t.remove(); };
    var btn = $('[data-toast-close]', t);
    if (btn) btn.addEventListener('click', close);
    if (!t.classList.contains('alert-error')) setTimeout(close, 6000);
  });

  // ---------- Confirm dialogs + double-submit protection ----------
  var dialog = $('#confirm-dialog');
  document.addEventListener('submit', function (e) {
    var form = e.target;
    if (form.hasAttribute('data-confirm') && !form.__confirmed && dialog && dialog.showModal) {
      e.preventDefault();
      $('[data-confirm-message]', dialog).textContent = form.getAttribute('data-confirm');
      dialog.returnValue = '';
      dialog.showModal();
      dialog.addEventListener('close', function onClose() {
        dialog.removeEventListener('close', onClose);
        if (dialog.returnValue === 'ok') { form.__confirmed = true; if (form.requestSubmit) form.requestSubmit(); else form.submit(); }
      });
      return;
    }
    if (form.method.toLowerCase() === 'post') {
      if (form.__submitting) { e.preventDefault(); return; }
      form.__submitting = true;
      $$('button[type="submit"], button:not([type])', form).forEach(function (b) {
        b.disabled = true;
        b.setAttribute('aria-busy', 'true');
        b.insertAdjacentHTML('afterbegin', '<span class="spinner"></span>');
      });
    }
  }, true);
  window.addEventListener('pageshow', function (e) {
    if (e.persisted) $$('form').forEach(function (f) { f.__submitting = false; $$('button[aria-busy]', f).forEach(function (b) { b.disabled = false; b.removeAttribute('aria-busy'); var s = $('.spinner', b); if (s) s.remove(); }); });
  });

  // ---------- Misc ----------
  $$('[data-autosubmit]').forEach(function (el) { el.addEventListener('change', function () { el.form.submit(); }); });
  $$('[data-print]').forEach(function (b) { b.addEventListener('click', function () { window.print(); }); });
  $$('[data-range-select]').forEach(function (s) {
    var custom = $('[data-range-custom]', s.form);
    s.addEventListener('change', function () { if (custom) custom.hidden = s.value !== 'custom'; if (s.value !== 'custom') s.form.submit(); });
  });
  var focusEl = $('[data-focus-on-load]');
  if (focusEl) focusEl.focus();

  // ---------- Line-item editors ----------
  // <div data-lines data-next-index="N"> rows: [data-line] ; template: <template data-line-template> using __i__ ; add: [data-add-line]
  function decimal(v) { var n = parseFloat(String(v || '').replace(/,/g, '')); return isFinite(n) ? n : 0; }
  function money(n) { return '₱' + n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function qtyFmt(n) { return n.toLocaleString('en-PH', { maximumFractionDigits: 3 }); }

  function recalc(editor) {
    var mode = editor.getAttribute('data-calc');
    var total = 0;
    $$('[data-line]', editor).forEach(function (row) {
      var get = function (n) { var el = $('[data-f="' + n + '"]', row); return el ? decimal(el.value) : 0; };
      var out = $('[data-line-total]', row);
      var line = 0;
      if (mode === 'sales') {
        var gross = get('quantity') * get('unit_price');
        line = gross - gross * get('discount_pct') / 100;
      } else if (mode === 'po') {
        line = get('quantity_kg') * get('price_per_kg');
      } else if (mode === 'receiving') {
        line = previewReceiving(editor, row);
      }
      total += line;
      if (out) out.textContent = money(line);
    });
    var t = $('[data-lines-total]', editor.closest('form') || document);
    if (t) t.textContent = money(total);
    var dc = $('[data-f-delivery]', editor.closest('form') || document);
    var gt = $('[data-grand-total]', editor.closest('form') || document);
    if (gt) gt.textContent = money(total + (dc ? decimal(dc.value) : 0));
  }

  // Receiving preview mirrors the configured server formula (display only; the server is authoritative).
  function previewReceiving(editor, row) {
    var rules = JSON.parse(editor.getAttribute('data-rules') || '{}');
    var get = function (n) { var el = $('[data-f="' + n + '"]', row); return el ? decimal(el.value) : 0; };
    var net = Math.max(0, get('gross_kg') - get('tare_kg'));
    var m = get('moisture_pct'), imp = get('impurity_pct');
    var std = decimal(rules.moistureStandard), md = 0, id = 0;
    if (m > std) {
      if (rules.moistureMethod === 'EXCESS_PERCENT') md = net * (m - std) / 100;
      else if (rules.moistureMethod === 'SHRINK') md = net * (m - std) / (100 - std);
    }
    md *= decimal(rules.moistureFactor || 1);
    var allow = decimal(rules.impurityAllowance);
    if (rules.impurityMethod === 'EXCESS_PERCENT' && imp > allow) id = net * (imp - allow) / 100;
    else if (rules.impurityMethod === 'FULL_PERCENT') id = net * imp / 100;
    var accepted = Math.max(0, net - md - id - get('rejected_kg'));
    var set = function (sel, v) { var el = $('[' + sel + ']', row); if (el) el.textContent = qtyFmt(v) + ' kg'; };
    set('data-net', net); set('data-deduct', md + id); set('data-accepted', accepted);
    return accepted * get('price_per_kg');
  }

  // Default price = product base-unit price x unit factor (sack weight, 1,000 for MT), unless the user typed a price.
  function applyDefaultPrice(row) {
    var sel = $('[data-f="product_id"]', row);
    var price = $('[data-f="unit_price"], [data-f="price_per_kg"]', row);
    if (!sel || !price || price.dataset.manual === '1') return;
    var opt = sel.options[sel.selectedIndex];
    if (!opt || !opt.getAttribute('data-price')) return;
    var base = decimal(opt.getAttribute('data-price'));
    var uom = $('[data-f="uom_code"]', row);
    var factor = 1;
    if (uom && uom.value === 'SACK') factor = decimal(opt.getAttribute('data-sack')) || 1;
    if (uom && uom.value === 'MT') factor = 1000;
    price.value = (Math.round(base * factor * 100) / 100).toFixed(2);
  }

  function syncProduct(row) {
    var sel = $('[data-f="product_id"]', row);
    if (!sel) return;
    var opt = sel.options[sel.selectedIndex];
    var uom = $('[data-f="uom_code"]', row);
    if (uom && opt) {
      var units = (opt.getAttribute('data-units') || 'KG').split(',');
      var current = uom.value;
      uom.innerHTML = units.map(function (u) { return '<option value="' + esc(u) + '">' + esc(u) + '</option>'; }).join('');
      if (units.indexOf(current) !== -1) uom.value = current;
    }
    applyDefaultPrice(row);
    var hint = $('[data-stock-hint]', row);
    if (hint && opt) hint.textContent = opt.getAttribute('data-stock') ? 'Available: ' + opt.getAttribute('data-stock') : '';
  }

  $$('[data-lines]').forEach(function (editor) {
    var tpl = $('template[data-line-template]', editor.parentNode);
    var next = parseInt(editor.getAttribute('data-next-index') || '0', 10);
    var addBtn = $('[data-add-line]', editor.parentNode);
    if (addBtn && tpl) {
      addBtn.addEventListener('click', function () {
        var html = tpl.innerHTML.replace(/__i__/g, String(next++));
        editor.insertAdjacentHTML('beforeend', html);
        icons();
        var row = editor.lastElementChild;
        var first = $('select, input', row);
        if (first) first.focus();
      });
    }
    editor.addEventListener('click', function (e) {
      var rm = e.target.closest('[data-remove-line]');
      if (!rm) return;
      if ($$('[data-line]', editor).length <= 1) return;
      rm.closest('[data-line]').remove();
      recalc(editor);
    });
    editor.addEventListener('input', function (e) {
      if (e.target.matches('[data-f="unit_price"], [data-f="price_per_kg"]')) e.target.dataset.manual = '1';
      recalc(editor);
    });
    editor.addEventListener('change', function (e) {
      var row = e.target.closest('[data-line]');
      if (row && e.target.matches('[data-f="product_id"]')) syncProduct(row);
      if (row && e.target.matches('[data-f="uom_code"]')) applyDefaultPrice(row);
      recalc(editor);
    });
    $$('[data-line]', editor).forEach(function (row) { if (!$('[data-f="uom_code"]', row) || !$('[data-f="uom_code"]', row).value) syncProduct(row); });
    var dc = $('[data-f-delivery]', editor.closest('form') || document);
    if (dc) dc.addEventListener('input', function () { recalc(editor); });
    recalc(editor);
  });

  // Dependent batch pickers: <select data-batch-picker data-product-source="#id" data-warehouse-source="#id">
  $$('[data-batch-picker]').forEach(function (sel) {
    var p = $(sel.getAttribute('data-product-source'));
    var w = $(sel.getAttribute('data-warehouse-source'));
    function load() {
      if (!p || !w || !p.value || !w.value) { sel.innerHTML = '<option value="">— Select product and warehouse —</option>'; return; }
      sel.innerHTML = '<option value="">Loading…</option>';
      fetch('/api/batches?product_id=' + encodeURIComponent(p.value) + '&warehouse_id=' + encodeURIComponent(w.value), { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          var allowNew = sel.hasAttribute('data-allow-new');
          var opts = (allowNew ? '<option value="">New lot (stock-in only)</option>' : (sel.hasAttribute('data-auto') ? '<option value="">Auto (first-expiry, first-in)</option>' : '<option value="">— Select batch —</option>'));
          opts += d.items.map(function (b) { return '<option value="' + b.batch_id + '">' + esc(b.batch_no) + ' · ' + esc(b.quantity) + ' on hand</option>'; }).join('');
          sel.innerHTML = opts;
          var want = sel.getAttribute('data-selected');
          if (want) sel.value = want;
        })
        .catch(function () { sel.innerHTML = '<option value="">Could not load batches</option>'; });
    }
    if (p) p.addEventListener('change', load);
    if (w) w.addEventListener('change', load);
    load();
  });

  icons();
  window.RMP = { icons: icons, csrf: csrf, esc: esc };
})();
