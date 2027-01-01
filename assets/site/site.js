// Managed OpenClaw site behaviour: colour mode follows the device, and the small-screen menu.
(function () {
  var root = document.documentElement;
  function applyMode(mode) {
    root.setAttribute('data-theme', mode === 'light' ? 'openknot-light' : 'openknot');
    root.setAttribute('data-theme-mode', mode);
    root.style.colorScheme = mode;
  }

  // Only light up dots under the pointer. Keep the static grid for touch and reduced motion.
  const hero = document.querySelector('.home-intro, .contact-field');
  if (hero) {
    const motion = window.matchMedia('(any-pointer: fine) and (prefers-reduced-motion: no-preference)');
    const clearDots = () => hero.classList.remove('has-pointer');
    hero.addEventListener('pointermove', event => {
      if (!motion.matches || event.pointerType === 'touch') return;
      const bounds = hero.getBoundingClientRect();
      hero.style.setProperty('--dot-x', (event.clientX - bounds.left) + 'px');
      hero.style.setProperty('--dot-y', (event.clientY - bounds.top) + 'px');
      hero.classList.add('has-pointer');
    }, { passive: true });
    hero.addEventListener('pointerleave', clearDots);
    hero.addEventListener('pointercancel', clearDots);
    window.addEventListener('blur', clearDots);
    motion.addEventListener?.('change', clearDots);
  }

  // Colour mode always follows the device setting, also when it changes during a visit.
  try {
    window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', function (event) {
      applyMode(event.matches ? 'light' : 'dark');
    });
  } catch (e) { /* older browsers: the initial mode still follows the system */ }


  // Custom dropdowns (Samuel, 23 Nov 2026): every select.oc-input gets the site's own list, not the browser one.
  // The native select stays in the form, hidden, so the value, the required check and the form scripts still work.
  function enhanceSelect(select, n) {
    var wrap = document.createElement('div');
    wrap.className = 'oc-pick oc-pick--field';
    var listId = (select.id || 'oc-select-' + n) + '-list';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'oc-pick-btn oc-pick-btn--field';
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', listId);
    var label = document.createElement('span');
    label.className = 'oc-pick-label';
    btn.appendChild(label);
    btn.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>');
    var list = document.createElement('ul');
    list.className = 'oc-pick-list';
    list.id = listId;
    list.setAttribute('role', 'listbox');
    list.tabIndex = -1;
    list.hidden = true;
    var fieldLabel = select.id && document.querySelector('label[for="' + select.id + '"]');
    if (fieldLabel) {
      if (!fieldLabel.id) fieldLabel.id = select.id + '-label';
      btn.setAttribute('aria-labelledby', fieldLabel.id + ' ' + listId + '-value');
      list.setAttribute('aria-labelledby', fieldLabel.id);
      fieldLabel.setAttribute('for', '');
      fieldLabel.addEventListener('click', function () { btn.focus(); });
    }
    label.id = listId + '-value';
    var opts = [];
    Array.prototype.forEach.call(select.options, function (o, i) {
      if (o.disabled && o.value === '') return;
      var li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.id = listId + '-' + i;
      li.textContent = o.textContent;
      li.dataset.index = String(i);
      list.appendChild(li);
      opts.push(li);
    });
    var active = 0;
    function sync() {
      var o = select.options[select.selectedIndex];
      var placeholder = !o || (o.disabled && o.value === '');
      label.textContent = o ? o.textContent : '';
      btn.classList.toggle('is-placeholder', placeholder);
      opts.forEach(function (li, j) {
        var on = Number(li.dataset.index) === select.selectedIndex;
        li.setAttribute('aria-selected', String(on));
        if (on) active = j;
      });
    }
    function focusOpt(j) {
      if (!opts.length) return;
      active = (j + opts.length) % opts.length;
      opts.forEach(function (li, k) { li.classList.toggle('is-active', k === active); });
      list.setAttribute('aria-activedescendant', opts[active].id);
      opts[active].scrollIntoView({ block: 'nearest' });
    }
    function open(v) {
      list.hidden = !v;
      btn.setAttribute('aria-expanded', String(v));
      if (v) { focusOpt(active); list.focus(); }
    }
    function choose(j) {
      select.selectedIndex = Number(opts[j].dataset.index);
      select.dispatchEvent(new Event('change', { bubbles: true }));
      btn.classList.remove('is-invalid');
      sync(); open(false); btn.focus();
    }
    btn.addEventListener('click', function () { open(list.hidden); });
    btn.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(true); }
    });
    list.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); focusOpt(active + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); focusOpt(active - 1); }
      else if (e.key === 'Home') { e.preventDefault(); focusOpt(0); }
      else if (e.key === 'End') { e.preventDefault(); focusOpt(opts.length - 1); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(active); }
      else if (e.key === 'Escape') { e.preventDefault(); open(false); btn.focus(); }
      else if (e.key === 'Tab') { open(false); }
    });
    opts.forEach(function (li, j) {
      li.addEventListener('click', function () { choose(j); });
      li.addEventListener('mousemove', function () { if (active !== j) focusOpt(j); });
    });
    document.addEventListener('click', function (e) { if (!wrap.contains(e.target)) open(false); });
    select.addEventListener('change', sync);
    select.addEventListener('invalid', function (e) { e.preventDefault(); btn.classList.add('is-invalid'); btn.focus(); });
    if (select.form) select.form.addEventListener('reset', function () { setTimeout(sync, 0); });
    select.classList.add('oc-native-select');
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');
    select.parentNode.insertBefore(wrap, select);
    wrap.appendChild(btn);
    wrap.appendChild(list);
    wrap.appendChild(select);
    sync();
  }

  document.addEventListener('DOMContentLoaded', function () {
    Array.prototype.forEach.call(document.querySelectorAll('select.oc-input'), enhanceSelect);
    var menuButton = document.querySelector('[data-menu-toggle]');
    var links = document.getElementById('oc-nav-links');
    if (menuButton && links) {
      menuButton.addEventListener('click', function () {
        var open = links.classList.toggle('is-open');
        menuButton.setAttribute('aria-expanded', open ? 'true' : 'false');
        menuButton.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      });
    }
  });
})();
