/* Inspector settings components (MM.ui). Every setting in the side panel is built from these, so all panels look and
   behave alike: one control height, one label column, the same keyboard and commit rules. See
   docs/settings-components.md for which control a setting gets; experiments/settings-components.html shows them all.

   The components know nothing about the map, undo or redraws. Each takes the current value and callbacks:
   onCommit(value) when the user settles on a value (the panel snapshots for undo and saves there), and optionally
   onPreview(value) / onCancel() for a temporary look that leaves the saved map untouched. A component never commits
   a value equal to the one it was built with. Styles: css/ui.css. */
(function (MM) {
  let uid = 0;
  const nextId = (p) => `${p}-${++uid}`;
  const svg = (d, vb = '0 0 16 16', cls = '') => `<svg aria-hidden="true" viewBox="${vb}"${cls ? ` class="${cls}"` : ''}><path d="${d}"/></svg>`;
  const ICONS = {
    minus: MM.Icons ? MM.Icons.svg('minus') : svg('M5 12h14', '0 0 24 24'),
    plus: MM.Icons ? MM.Icons.svg('plus') : svg('M12 5v14m-7-7h14', '0 0 24 24'),
  };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const decimalsOf = (step) => Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  const fmtNum = (v, step) => String(+(+v).toFixed(decimalsOf(step)));

  /* Element helper: props are assigned (ariaLabel and friends included); data sets dataset; on adds listeners. */
  function el(tag, { pressed, data, html, ...props } = {}, on = {}) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) if (v !== undefined && v !== null) e[k] = v;
    if (html != null) e.innerHTML = html;
    if (data) Object.assign(e.dataset, data);
    if (pressed !== undefined) setPressed(e, pressed);
    for (const k in on) e.addEventListener(k, on[k]);
    return e;
  }
  function setPressed(button, pressed) {
    button.classList.toggle('active', !!pressed);
    button.setAttribute('aria-pressed', String(!!pressed));
  }
  /* Arrow keys move focus between a group's buttons, like a toolbar. */
  function arrowNav(group) {
    group.addEventListener('keydown', (e) => {
      const list = [...group.querySelectorAll(':scope > button:enabled, :scope > .ui-lookCard > button:enabled')], i = list.indexOf(document.activeElement);
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (i < 0 || !d) return;
      e.preventDefault();
      list[(i + d + list.length) % list.length].focus();
    });
  }

  /* Section: sentence-case heading over a group of related rows. */
  function section(title, { aside, id } = {}) {
    const s = el('section', { className: 'ui-section' });
    const h = el('h3', { id: id || nextId('sec'), textContent: title });
    s.setAttribute('aria-labelledby', h.id);
    if (aside) {
      const head = el('div', { className: 'ui-sectionHead' });
      head.append(h, ...[].concat(aside));
      s.append(head);
    } else s.append(h);
    return s;
  }

  /* Labelled row: the label on the left, the control in the fixed right-hand column. A single field gets a
     <label for>; several become a named group. A row whose only field is a toggle is one big <label>, so clicking
     anywhere on it flips the switch. opts: hint (text or element, shown under the row), stack (control full width
     under the label: long segment lists, text areas), aside (element at the right of a stacked row's label),
     title (tooltip on the label). For older callers a third argument that is an element is appended to the control. */
  function row(label, ctl, opts = {}) {
    if (opts instanceof Node) opts = { extra: opts };
    const parts = [].concat(ctl).filter(Boolean);
    const c = el('div', { className: 'ctl' });
    c.append(...parts);
    if (opts.extra) c.append(opts.extra);
    for (const p of parts) if (p._autoLabel && p._setLabel) p._setLabel(label);
    const fields = c.querySelectorAll('input:not([type=hidden]), select, textarea');
    const only = fields.length === 1 ? fields[0] : null;
    if (only && only.classList.contains('ui-switch') && parts.length === 1) {
      const d = el('label', { className: 'row check', title: opts.title || only.title || '' });
      d.append(el('span', { className: 'lbl', textContent: label }), only);
      return withHint(d, opts.hint, only);
    }
    const d = el('div', { className: 'row' + (opts.stack ? ' stack' : '') + (opts.className ? ' ' + opts.className : '') });
    const s = el(only ? 'label' : 'span', { className: 'lbl', textContent: label, id: nextId('lbl') });
    if (opts.title) s.title = opts.title;
    if (only) {
      only.id ||= nextId('field');
      s.htmlFor = only.id;
    } else {
      c.setAttribute('role', 'group');
      c.setAttribute('aria-labelledby', s.id);
      for (const g of c.querySelectorAll('[role=group]')) if (!g.hasAttribute('aria-label')) g.setAttribute('aria-labelledby', s.id);
    }
    if (opts.stack) {
      const head = el('div', { className: 'rowHead' });
      head.append(s);
      if (opts.aside) head.append(...[].concat(opts.aside));
      d.append(head, c);
    } else d.append(s, c);
    return withHint(d, opts.hint, only);
  }
  function withHint(d, text, field) {
    if (!text) return d;
    const h = text instanceof Node ? text : hint(text);
    h.id ||= nextId('hint');
    if (field) field.setAttribute('aria-describedby', h.id);
    const wrap = el('div', { className: 'rowWithHint' });
    wrap.append(d, h);
    return wrap;
  }

  /* Hint, warning or validation message. tone: 'warn' or 'error'. Text may hold <b>/<kbd> markup (trusted). */
  function hint(html, { tone } = {}) {
    return el('p', { className: 'help' + (tone ? ' ' + tone : ''), html });
  }

  /* Toggle: a native checkbox drawn as a switch. Use for one option that is on or off. Put it in row() and the
     whole row becomes its label. */
  function toggle(checked, onChange, { disabled = false, title, ariaLabel } = {}) {
    const box = el('input', { type: 'checkbox', className: 'ui-switch', checked: !!checked, disabled, title, ariaLabel }, {
      change: (e) => onChange(e.target.checked),
    });
    box.setAttribute('role', 'switch');
    return box;
  }

  /* Segmented buttons: a few mutually exclusive choices, each always visible. choices are
     { value, label, icon (SVG path, 0 0 18 16 box unless iconBox), title, action } or [value, label, icon, title].
     label is the visible text; with iconOnly the label becomes the accessible name. An action makes the button a
     command instead of a value (it runs, nothing is selected). onPreview(value, button) / onCancel(button) on hover. */
  function segments(selected, choices, { onPick, onPreview, onCancel, iconOnly = false, iconBox = '0 0 18 16', ariaLabel, disabled = false, className = '' } = {}) {
    const group = el('div', { className: 'ui-seg' + (iconOnly ? ' iconOnly' : '') + (className ? ' ' + className : ''), role: 'group' });
    if (ariaLabel) group.setAttribute('aria-label', ariaLabel);
    for (const c of choices) {
      const { value, label, icon, title, action, disabled: off } = Array.isArray(c) ? { value: c[0], label: c[1], icon: c[2], title: c[3] } : c;
      const b = el('button', { type: 'button', title: title || (iconOnly ? label : ''), disabled: disabled || !!off });
      if (!action) setPressed(b, value === selected);
      if (iconOnly) b.setAttribute('aria-label', label);
      b.innerHTML = (icon ? (icon.startsWith('<') ? icon : svg(icon, iconBox)) : '') + (iconOnly ? '' : `<span>${label}</span>`);
      if (onPreview && !action) {
        b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && value !== selected) onPreview(value, b); });
        b.addEventListener('pointerleave', () => onCancel && onCancel(b));
        b.addEventListener('pointercancel', () => onCancel && onCancel(b));
      }
      b.addEventListener('click', () => {
        onCancel && onCancel(b);
        if (action) return action();
        if (value === selected) return;
        selected = value;
        for (const o of group.children) if (o.hasAttribute('aria-pressed')) setPressed(o, o === b);
        onPick && onPick(value);
      });
      group.append(b);
    }
    arrowNav(group);
    return group;
  }


  const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const DISCLOSURE_ANIM = { duration: 180, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };
  const disclosureAnims = new WeakMap();

  function animateDisclosure(group, body, open) {
    const prev = disclosureAnims.get(group);
    const fromH = prev ? body.getBoundingClientRect().height : (open ? 0 : body.getBoundingClientRect().height);
    const fromO = prev ? (parseFloat(getComputedStyle(body).opacity) || 0) : (open ? 0 : 1);
    if (prev) { prev.cancel(); disclosureAnims.delete(group); }

    if (reducedMotion() || typeof body.animate !== 'function') {
      delete group.dataset.closing;
      body.style.overflow = '';
      group.open = open;
      return;
    }

    const cs = getComputedStyle(body);
    const padT = cs.paddingTop, padB = cs.paddingBottom;
    if (open) {
      delete group.dataset.closing;
      group.open = true;
      const toH = body.scrollHeight;
      body.style.overflow = 'hidden';
      const anim = body.animate(
        [
          { height: `${fromH}px`, paddingTop: fromH > 0 ? padT : '0px', paddingBottom: fromH > 0 ? padB : '0px', opacity: fromO },
          { height: `${toH}px`, paddingTop: padT, paddingBottom: padB, opacity: 1 },
        ],
        DISCLOSURE_ANIM
      );
      disclosureAnims.set(group, anim);
      anim.onfinish = anim.oncancel = () => {
        if (disclosureAnims.get(group) !== anim) return;
        disclosureAnims.delete(group);
        body.style.overflow = '';
      };
    } else {
      group.dataset.closing = '1';
      body.style.overflow = 'hidden';
      const anim = body.animate(
        [
          { height: `${fromH}px`, paddingTop: padT, paddingBottom: padB, opacity: fromO },
          { height: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 },
        ],
        DISCLOSURE_ANIM
      );
      disclosureAnims.set(group, anim);
      anim.onfinish = () => {
        if (disclosureAnims.get(group) !== anim) return;
        disclosureAnims.delete(group);
        group.open = false;
        delete group.dataset.closing;
        body.style.overflow = '';
      };
      anim.oncancel = () => {
        if (disclosureAnims.get(group) !== anim) return;
        disclosureAnims.delete(group);
      };
    }
  }

  function closeSiblings(group, name, animate) {
    if (!name) return;
    const scope = group.closest('#styleForm, #tab-map, #tab-world, #mapForm, #panel, section, form') || document;
    for (const other of scope.querySelectorAll(`.ui-group[data-accordion="${name}"]`)) {
      if (other !== group && other.open && !other.dataset.closing) {
        const otherBody = other.querySelector('.ui-groupBody');
        if (animate && otherBody) animateDisclosure(other, otherBody, false);
        else { delete other.dataset.closing; other.open = false; }
      }
    }
  }

  // Native disclosures keep keyboard behaviour; passing `name` makes sibling groups mutually exclusive.
  function disclosure(title, { summary = '', sample, open = false, key = title, name, trailing, onBeforeToggle } = {}) {
    const group = el('details', { className: 'ui-group', open, data: { group: key, ...(name ? { accordion: name } : {}) } });
    const head = el('summary');
    const text = el('span', { className: 'ui-groupTitle', textContent: title });
    const note = el('span', { className: 'ui-groupNote', textContent: summary });
    if (sample) {
      group.classList.add('illustrated');
      sample.setAttribute('aria-hidden', 'true');
      sample.classList.add('ui-sample');
      const labels = el('span', { className: 'ui-groupLabels' });
      labels.append(text, note);
      head.append(sample, labels);
    } else head.append(text, note);
    if (trailing) {
      trailing.classList.add('ui-groupTrailing');
      head.append(trailing);
    }
    head.insertAdjacentHTML('beforeend', MM.Icons.svg('chevron-down'));
    const body = el('div', { className: 'ui-groupBody' });
    group.append(head, body);
    head.addEventListener('click', (e) => {
      if (trailing && trailing.contains(e.target)) return;
      e.preventDefault();
      const opening = !group.open || !!group.dataset.closing;
      if (onBeforeToggle) onBeforeToggle(opening, body);
      if (opening) closeSiblings(group, name, true);
      animateDisclosure(group, body, opening);
    });
    if (name) {
      group.addEventListener('toggle', () => {
        if (group.open && !group.dataset.closing) closeSiblings(group, name, false);
      });
    }
    return { group, body, note };
  }

  /* Chips: one preset from a list too long for segments (river sizes, palettes, looks); they wrap onto more lines.
     choices are { value, label, swatch (CSS colour), swatches (colour bar), dots (dot trio), title, disabled, image,
     caption, drawer (Node for an expanding card body) } or [value, label]. multi: several may be on; selected is
     then an array and onPick gets the value clicked. layout: 'tiles' draws equal-width swatch tiles. */
  function chips(selected, choices, { onPick, multi = false, disabled = false, layout = '', className = '', ariaLabel } = {}) {
    const cls = ['chips', 'ui-chips', layout === 'tiles' ? 'ui-tiles' : '', className].filter(Boolean).join(' ');
    const box = el('div', { className: cls, role: 'group' });
    if (ariaLabel) box.setAttribute('aria-label', ariaLabel);
    if (layout === 'tiles' && choices.length) box.style.setProperty('--cols', String(choices.length));
    const on = (v) => (multi ? [].concat(selected || []).includes(v) : v === selected);
    const hasDrawers = choices.some((c) => c && !Array.isArray(c) && c.image && c.drawer);
    const buttons = [];
    for (const c of choices) {
      const { value, label, swatch, swatches, dots, title, disabled: off, html, drawer } = Array.isArray(c) ? { value: c[0], label: c[1] } : c;
      const b = el('button', { type: 'button', title: title || '', disabled: disabled || !!off, data: { value: String(value) } });
      const active = on(value);
      setPressed(b, active);
      if (c.image) {
        box.classList.add('ui-illustrated');
        b.classList.add('ui-lookBtn');
        const art = el('img', { className: 'ui-lookArt', src: c.image, alt: '', ariaHidden: 'true' });
        const blur = el('img', { className: 'ui-lookArt ui-lookBlur', src: c.image, alt: '', ariaHidden: 'true' });
        const scrim = el('span', { className: 'ui-lookScrim', ariaHidden: 'true' });
        b.append(art, blur, scrim);
        b.insertAdjacentHTML('beforeend', MM.Icons ? MM.Icons.svg('circle-check') : '');
        const text = el('span', { className: 'ui-lookText' });
        text.append(el('span', { className: 'ui-lookTitle', textContent: label }));
        if (c.caption) {
          text.append(el('span', { className: 'ui-lookCaption', textContent: c.caption }));
          b.setAttribute('aria-description', c.caption);
        }
        b.append(text);
        if (drawer) b.setAttribute('aria-expanded', String(active));
      } else if (layout === 'tiles') {
        if (swatches && swatches.length) {
          const bar = el('span', { className: 'ui-tileBar', ariaHidden: 'true' });
          for (const col of swatches) bar.append(el('span', { style: `background:${col}` }));
          b.append(bar);
        } else if (dots && dots.length) {
          const group = el('span', { className: 'ui-tileDots', ariaHidden: 'true' });
          for (const col of dots) group.append(el('span', { style: `background:${col}` }));
          b.append(group);
        }
        b.append(el('span', { className: 'ui-tileLabel', textContent: label }));
      } else {
        if (swatch) b.append(el('span', { className: 'sw', style: `background:${swatch}` }));
        if (html) b.insertAdjacentHTML('beforeend', html); else b.append(label);
      }
      b.addEventListener('click', () => {
        if (!multi && value === selected) return;
        if (!multi) {
          selected = value;
          for (const o of buttons) {
            const hit = o === b;
            setPressed(o, hit);
            if (o.hasAttribute('aria-expanded')) o.setAttribute('aria-expanded', String(hit));
            const card = o.closest('.ui-lookCard');
            if (card) card.dataset.active = String(hit);
          }
        }
        onPick && onPick(value);
      });
      buttons.push(b);
      if (hasDrawers && c.image) {
        const card = el('div', { className: 'ui-lookCard', data: { value: String(value), active: String(active) } });
        card.append(b);
        if (drawer) {
          const wrap = el('div', { className: 'ui-lookDrawer' });
          const inner = el('div', { className: 'ui-lookDrawerInner' });
          inner.append(drawer);
          wrap.append(inner);
          card.append(wrap);
        }
        box.append(card);
      } else box.append(b);
    }
    const sync = (next) => {
      selected = next;
      for (const o of buttons) {
        const hit = on(o.dataset.value) || (typeof next === 'number' && o.dataset.value === String(next));
        setPressed(o, hit);
        if (o.hasAttribute('aria-expanded')) o.setAttribute('aria-expanded', String(hit));
        const card = o.closest('.ui-lookCard');
        if (card) card.dataset.active = String(hit);
      }
    };
    box.setSelected = sync;
    arrowNav(box);
    return box;
  }

  /* Select: a choice from a longer list. options are values or [value, text] pairs, or { group, options } for an
     <optgroup>. numeric gives numbers back. */
  function select(value, options, onChange, { numeric = false, disabled = false, title, ariaLabel } = {}) {
    const s = el('select', { disabled, title, ariaLabel, className: 'ui-select' }, {
      change: (e) => onChange(numeric ? +e.target.value : e.target.value),
    });
    const add = (parent, o) => {
      const [v, text, extra] = Array.isArray(o) ? o : [o, o];
      parent.append(el('option', { value: v, textContent: text, selected: String(v) === String(value), disabled: !!(extra && extra.disabled), title: extra && extra.title }));
    };
    for (const o of options) {
      if (o && o.group) {
        const g = el('optgroup', { label: o.group });
        o.options.forEach((x) => add(g, x));
        s.append(g);
      } else add(s, o);
    }
    return s;
  }

  /* Stepper [ −  12 mm  + ]: an exact number. Use when people care about the number itself (sizes in mm, counts,
     angles). Type a value (Enter or leaving commits, Escape restores), click − / + (hold to repeat, Shift for ten
     steps) or use the arrow keys in the field (Shift or Page keys for ten steps). Steps settle for a moment before
     they commit, so a run of clicks is one change. Out-of-range typing is flagged and never committed. */
  function stepper(value, { min = -Infinity, max = Infinity, step = 1, unit = '', unitName, label, decimals, disabled = false,
    onCommit, onInput, title, settle = 350 } = {}) {
    const dec = decimals ?? decimalsOf(step);
    const fmt = (v) => String(+(+v).toFixed(dec));
    const wrap = el('span', { className: 'ui-stepper' + (disabled ? ' disabled' : ''), title });
    const input = el('input', { type: 'text', inputMode: 'decimal', autocomplete: 'off', spellcheck: false, value: fmt(value), disabled });
    let cur = value, timer = 0, repeat = 0;
    const parse = () => {
      const raw = input.value.trim().replace(',', '.'), v = raw === '' ? NaN : +raw;
      return Number.isFinite(v) && v >= min - 1e-9 && v <= max + 1e-9 ? +v.toFixed(dec) : null;
    };
    const snap = (v) => clamp(+(Math.round(v / step) * step).toFixed(Math.max(dec, 6)), min, max);
    const bounds = (v) => { dec_.disabled = disabled || v <= min + 1e-9; inc.disabled = disabled || v >= max - 1e-9; };
    const flag = (bad) => { input.setAttribute('aria-invalid', String(bad)); wrap.classList.toggle('invalid', bad); };
    const show = (v) => { cur = v; input.value = fmt(v); flag(false); bounds(v); onInput && onInput(v); };
    const commitNow = () => {
      clearTimeout(timer); timer = 0;
      if (+fmt(cur) !== +fmt(value)) { value = +fmt(cur); onCommit && onCommit(value); }
    };
    const later = () => { clearTimeout(timer); timer = setTimeout(commitNow, settle); };
    const nudge = (dir, big) => show(snap((parse() ?? cur) + dir * step * (big ? 10 : 1)));
    const btn = (dir, html) => {
      const b = el('button', { type: 'button', className: 'ui-stepBtn', tabIndex: -1, html, disabled,
        title: (dir < 0 ? '−' : '+') + fmt(step) + (unit ? ' ' + unit : '') + ' · Shift: ×10' });
      b.dataset.dir = dir;
      b.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || b.disabled) return;
        e.preventDefault(); // keep focus where it is
        nudge(dir, e.shiftKey);
        clearTimeout(timer);
        let wait = 420;
        const go = () => { nudge(dir, e.shiftKey); wait = Math.max(60, wait * 0.7); repeat = setTimeout(go, wait); };
        repeat = setTimeout(go, wait);
      });
      const stop = () => { if (repeat) { clearTimeout(repeat); repeat = 0; later(); } };
      b.addEventListener('pointerup', stop);
      b.addEventListener('pointerleave', stop);
      b.addEventListener('pointercancel', stop);
      // keyboard users reach the field, not the buttons; a synthetic click (e.g. assistive tech) still steps
      b.addEventListener('click', (e) => { if (e.detail === 0) { nudge(dir, e.shiftKey); later(); } });
      return b;
    };
    const dec_ = btn(-1, ICONS.minus), inc = btn(1, ICONS.plus);
    const field = el('span', { className: 'ui-stepField' }, { mousedown: (e) => { if (e.target !== input) { e.preventDefault(); input.focus(); } } });
    field.append(input);
    if (unit) field.append(el('abbr', { title: unitName || unit, textContent: unit }));
    wrap.append(dec_, field, inc);
    input.addEventListener('input', () => {
      const v = parse();
      flag(v == null);
      if (v != null) { cur = v; bounds(v); onInput && onInput(v); }
    });
    input.addEventListener('keydown', (e) => {
      const d = { ArrowUp: 1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key];
      if (d) { e.preventDefault(); nudge(Math.sign(d), e.shiftKey || Math.abs(d) > 1); later(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (parse() != null) commitNow(); }
      else if (e.key === 'Escape') { e.preventDefault(); clearTimeout(timer); show(value); }
    });
    input.addEventListener('blur', () => { if (parse() == null) show(value); commitNow(); });
    input.addEventListener('focus', () => input.select());
    bounds(value);
    // named by row() from its label, or by the label option when used on its own
    wrap._setLabel = (name) => {
      input.setAttribute('aria-label', name + (unitName || unit ? ' in ' + (unitName || unit) : ''));
      dec_.setAttribute('aria-label', 'Decrease ' + name.toLowerCase());
      inc.setAttribute('aria-label', 'Increase ' + name.toLowerCase());
    };
    wrap._setLabel(label || 'Value');
    wrap._autoLabel = !label;
    wrap.input = input;
    wrap.set = (v) => { value = v; show(v); };
    return wrap;
  }

  /* Slider: a value judged by eye (opacity, strength, spread). A read-only readout follows the thumb; the value
     commits when the thumb is let go, or after a pause with the keyboard. With def, double-click (or Delete) resets
     to it; with def strictly inside the range the default sits in the middle of the track, marked (each half
     logarithmic with log, so ½× and 2× are equally far out), and the thumb snaps to it when dragged close.
     There is no reset button.
     format(v) gives the readout text (default: the number, or a multiple of def such as 1.20×). */
  const SLIDER_N = 1000;
  function sliderMap({ min, max, def, step, log }) {
    const centred = def != null && def > min && def < max, lg = log && min > 0;
    const half = (a, b) => (lg ? [(v) => Math.log(v / a) / Math.log(b / a), (t) => a * Math.pow(b / a, t)] : [(v) => (v - a) / (b - a), (t) => a + (b - a) * t]);
    const [lo, loInv] = centred ? half(min, def) : [], [hi, hiInv] = centred ? half(def, max) : [], [all, allInv] = half(min, max);
    const dec = decimalsOf(step);
    const snap = (v) => +clamp(min + Math.round((v - min) / step) * step, min, max).toFixed(dec);
    const toPos = (v) => { v = clamp(v, min, max); return centred ? (v <= def ? lo(v) * 0.5 : 0.5 + hi(v) * 0.5) : all(v); };
    const fromPos = (p) => {
      if (!centred) return snap(allInv(p));
      if (Math.abs(p - 0.5) < 0.025) return def; // detent: the thumb snaps to the default
      return snap(p < 0.5 ? loInv(p * 2) : hiInv((p - 0.5) * 2));
    };
    return { toPos, fromPos, centred, snap };
  }
  function slider(value, { min = 0, max = 1, step = 0.01, def, log = false, format, label, disabled = false, title,
    onCommit, onInput, settle = 400 } = {}) {
    const m = sliderMap({ min, max, def, step, log });
    const fmt = format || ((v) => (def ? `${(v / def).toFixed(2)}×` : fmtNum(v, step)));
    const wrap = el('span', { className: 'ui-slider' + (m.centred ? ' centred' : '') });
    const tip = def != null ? [title, `Double-click to reset to ${fmt(def)}`].filter(Boolean).join('\n') : title;
    const inp = el('input', { type: 'range', className: 'ui-range', min: 0, max: SLIDER_N, step: 1, disabled, title: tip, ariaLabel: label });
    const out = el('output', { className: 'ui-readout' });
    out.setAttribute('aria-hidden', 'true'); // the slider's aria-valuetext says the same
    let cur = value, timer = 0;
    const isDef = (v) => def != null && Math.abs(v - def) < step / 2;
    const show = (v, quiet) => {
      cur = v;
      out.textContent = fmt(v);
      inp.setAttribute('aria-valuetext', out.textContent + (isDef(v) ? ', default' : ''));
      out.classList.toggle('changed', def != null && !isDef(v));
      const p = m.toPos(v), c = m.centred ? 0.5 : 0;
      inp.style.setProperty('--a', Math.min(p, c));
      inp.style.setProperty('--b', Math.max(p, c));
      if (!quiet && onInput) onInput(v);
    };
    const set = (v, quiet) => { inp.value = Math.round(m.toPos(v) * SLIDER_N); show(v, quiet); };
    const commitNow = () => { clearTimeout(timer); timer = 0; if (cur !== value) { value = cur; onCommit && onCommit(cur); } };
    inp.addEventListener('input', () => show(m.fromPos(inp.value / SLIDER_N)));
    // A mouse release commits a moment later, so a double-click is one change (to the default), not three; the
    // panel may rebuild on commit, which would also swallow the second click.
    let lastDown = 0;
    inp.addEventListener('mousedown', (e) => {
      if (def == null || e.button !== 0) return;
      const now = e.timeStamp;
      if (now - lastDown < 400) { e.preventDefault(); lastDown = 0; set(def); commitNow(); return; }
      lastDown = now;
    });
    inp.addEventListener('change', () => { clearTimeout(timer); if (def == null) commitNow(); else timer = setTimeout(commitNow, 400); });
    // keys step by value: the track is in positions, so native steps would stick at a centred default
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { clearTimeout(timer); set(value); return; }
      if (def != null && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); set(def); commitNow(); return; }
      const big = step * 10;
      const next = { ArrowRight: cur + step, ArrowUp: cur + step, ArrowLeft: cur - step, ArrowDown: cur - step,
        PageUp: cur + big, PageDown: cur - big, Home: min, End: max }[e.key];
      if (next == null) return;
      e.preventDefault();
      set(m.snap(next));
      clearTimeout(timer);
      timer = setTimeout(commitNow, settle);
    });
    inp.addEventListener('blur', () => { if (timer) commitNow(); });
    wrap.append(inp, out);
    set(value, true); // building it is not a change: no onInput
    wrap.input = inp;
    return wrap;
  }

  /* Text: a name or a note. Commits on Enter (Ctrl/Cmd+Enter in a multiline box) or on leaving; Escape restores.
     onInput(value) runs while typing, for a live look that is not yet saved. */
  function text(value, { multiline = false, placeholder, ariaLabel, maxLength, disabled = false, rows = 3, onCommit, onInput, onCancel, title } = {}) {
    const f = multiline
      ? el('textarea', { className: 'ui-text', value: value ?? '', rows, placeholder, ariaLabel, maxLength, disabled, title })
      : el('input', { type: 'text', className: 'ui-text', value: value ?? '', placeholder, ariaLabel, maxLength, disabled, title, autocomplete: 'off' });
    let saved = value ?? '';
    f.addEventListener('input', () => onInput && onInput(f.value));
    f.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); f.value = saved; onCancel && onCancel(); f.blur(); }
      else if (e.key === 'Enter' && (!multiline || e.metaKey || e.ctrlKey)) { e.preventDefault(); f.blur(); }
    });
    f.addEventListener('blur', () => { if (f.value !== saved) { saved = f.value; onCommit && onCommit(f.value); } });
    return f;
  }

  /* Button: a command (Generate, Delete) or, with pressed, a tool that stays on. tone: 'primary' or 'danger'.
     icon is an SVG path in a 16 box, or markup. */
  function button(label, onClick, { tone, pressed, icon, title, disabled = false, small = false, ariaLabel, className = '' } = {}) {
    const b = el('button', { type: 'button', className: ['ui-btn', tone, small ? 'small' : '', className].filter(Boolean).join(' '), title, disabled, ariaLabel }, { click: onClick });
    if (pressed !== undefined) setPressed(b, pressed);
    b.innerHTML = (icon ? (icon.startsWith('<') ? icon : svg(icon)) : '') + (label ? `<span>${label}</span>` : '');
    return b;
  }
  /* A row of buttons that share the width. */
  function buttons(...list) {
    const d = el('div', { className: 'ui-buttons' });
    d.append(...list.flat().filter(Boolean));
    return d;
  }

  /* Colour: swatches plus a custom mixer, from js/colours.js. Re-exported so panels find every control here. */
  const colour = (...args) => MM.colourStrip(...args);

  MM.ui = { el, setPressed, section, disclosure, row, hint, toggle, segments, chips, select, stepper, slider, sliderMap, text, button, buttons, colour, icons: ICONS };
})(window.MM);
