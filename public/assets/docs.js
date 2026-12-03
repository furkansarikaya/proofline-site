/* docs.js: the script of the docs pages (docs/design/DESIGN-docs.md "Scripts"). Same origin, synchronous, no cookie, no request: theme, copy buttons, menu panels, outline,
   the search keys, the no-result text and the #search address. The page reads without it. At most 4096 bytes. */
(function () {
  var d = document.documentElement, m = matchMedia('(prefers-color-scheme: dark)'), s, t, o;
  try { s = localStorage.getItem('theme'); } catch (e) {}
  d.classList.add('js');
  if (s === 'dark' || s === 'light') d.dataset.theme = s;
  function cur() { return d.dataset.theme || (m.matches ? 'dark' : 'light'); }
  function $(i) { return document.getElementById(i); }
  function name() { var b = $('b-theme'); if (b) b.setAttribute('aria-label', b.getAttribute('data-name-' + cur())); }

  function copy(c) {
    var p = c.parentNode.querySelector('code'), l = $('live');
    function end() {
      clearTimeout(t);
      t = setTimeout(function () { c.classList.remove('done'); l.textContent = ''; }, 1800);
    }
    function ok() {
      if (o && o !== c) o.classList.remove('done');
      o = c;
      c.classList.add('done');
      l.textContent = c.getAttribute('data-done');
      end();
    }
    function no() {
      var r = document.createRange(), g = getSelection();
      r.selectNodeContents(p);
      g.removeAllRanges();
      g.addRange(r);
      c.classList.remove('done');
      l.textContent = c.getAttribute('data-fail');
      end();
    }
    new Promise(function (y) { y(navigator.clipboard.writeText(p.textContent)); }).then(ok, no);
  }

  function find(s) { if (!s.offsetWidth) s = document.querySelector('.search-btn-m') || s; s.focus(); s.click(); }

  function menu(b) {
    var p = $(b.getAttribute('data-menu')), open = !p.classList.contains('open');
    p.classList.toggle('open', open);
    b.setAttribute('aria-expanded', open);
  }

  function outline() {
    var a = document.querySelectorAll('#toc a'), hs = [], seen = {}, io, i, h;
    if (!a.length || !('IntersectionObserver' in window)) return;
    io = new IntersectionObserver(function (es) {
      var on;
      es.forEach(function (x) { seen[x.target.id] = x.isIntersecting; });
      hs.forEach(function (x) { if (seen[x.id]) on = x; });
      if (!on) return;
      hs.forEach(function (x) { x.link.removeAttribute('aria-current'); });
      on.link.setAttribute('aria-current', 'true');
    }, { rootMargin: '0px 0px -75% 0px' });
    for (i = 0; i < a.length; i++) {
      h = $(decodeURIComponent(a[i].getAttribute('href').slice(1)));
      if (h) { hs.push({ id: h.id, link: a[i] }); io.observe(h); }
    }
  }

  addEventListener('DOMContentLoaded', function () {
    var b = $('b-theme'), y = document.querySelector('pagefind-summary'), P = window.PagefindComponents, i, a;
    name();
    if (b) b.addEventListener('click', function () {
      var n = cur() === 'dark' ? 'light' : 'dark';
      d.dataset.theme = n;
      try { localStorage.setItem('theme', n); } catch (e) {}
      name();
    });
    document.addEventListener('click', function (e) {
      var c = e.target.closest && e.target.closest('.copy, [data-menu]');
      if (!c) return;
      if (c.classList.contains('copy')) copy(c); else menu(c);
    });
    addEventListener('keydown', function (e) {
      var g = e.target.tagName, k = (e.key || '').toLowerCase(), s = $('b-search'), f = g === 'INPUT' || g === 'TEXTAREA' || g === 'SELECT' || e.target.isContentEditable;
      if (!s) return;
      if ((k === '/' && !f && !e.ctrlKey && !e.metaKey && !e.altKey) || ((e.ctrlKey || e.metaKey) && k === 'k')) {
        e.preventDefault();
        find(s);
      }
    });
    if (P && y) {
      i = P.getInstanceManager().getInstance(); a = i.announce; i.setTranslations({ zero_results: y.dataset.none });
      i.announce = function (k, v, p) { a.call(i, k, v, k === 'zero_results' ? 'polite' : p); };
    }
    outline();
  });
  addEventListener('load', function () { if (location.hash === '#search' && $('b-search')) find($('b-search')); });
  if (m.addEventListener) m.addEventListener('change', name);
})();
