/* Shared inspector swatches. Only committed colours enter the map and its undo history. */
(function (MM) {
  const remembered = new Map();
  const valid = /^#[0-9a-f]{6}$/i;
  const paper = ['#ffffff', '#f7f3e8', '#efe4cc', '#dccfb7', '#dededb'];
  const inks = ['#1b1915', '#513728', '#13324a', '#394737', '#8f2f27'];
  const operational = Object.keys(MM.operationalPresets).map(name => MM.applyOperationalPalette({}, name));
  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const hexOf = channels => '#' + channels.map(n => Math.round(n).toString(16).padStart(2, '0')).join('');

  function suggestions(key, style, base) {
    if (key === 'paper') return paper;
    if (key === 'ink') return inks;
    const seasons = key.startsWith('op') ? operational : Object.values(MM.PALETTES);
    const preset = key.startsWith('op') ? operational.find(p => p.opPreset === style.opPreset) : MM.PALETTES[style.palette];
    const seed = MM.getPath(preset, key) || base || MM.getPath(MM.DEFAULT_STYLE, key) || inks[0];
    const choices = new Set([seed.toLowerCase()]);
    for (const p of seasons) {
      const colour = MM.getPath(p, key);
      if (valid.test(colour)) choices.add(colour.toLowerCase());
    }
    if (key === 'labelColor' || key === 'markerText') inks.forEach(c => choices.add(c));
    // Keep shades stable as the user edits, even for near-white paper or black ink.
    const channels = rgb(seed);
    for (const amount of [.18, -.18, .35, -.35, .5, -.5, .65, -.65]) {
      choices.add(hexOf(channels.map(n => n + ((amount > 0 ? 255 : 0) - n) * Math.abs(amount))));
    }
    return [...choices].slice(0, 5);
  }

  MM.colourStrip = function (key, value, commit, { style = {}, base, disabled = false, choices, index, memory = key } = {}) {
    const colours = choices || suggestions(key, style, base);
    const id = (style.look || '') + '/' + memory;
    let selected = index ?? colours.indexOf(value.toLowerCase());
    const strip = document.createElement('div');
    strip.className = 'colourStrip';
    function button(title, click) {
      const b = document.createElement('button');
      b.type = 'button';
      b.disabled = disabled;
      b.title = b.ariaLabel = title;
      b.onclick = click;
      strip.append(b);
      return b;
    }
    function select(next, i) {
      if (next === value && i === selected) return;
      value = next;
      selected = i;
      paint();
      commit(next, i);
    }
    const buttons = colours.map((c, i) => {
      const b = button(c.toUpperCase(), () => select(c, i));
      b.style.backgroundColor = c;
      return b;
    });
    const custom = button('Custom colour', null);
    custom.className = 'customColour';
    custom.innerHTML = '<svg aria-hidden="true" viewBox="0 0 16 16"><path d="M8 3.5v9M3.5 8h9"/></svg>';
    const pop = document.createElement('div');
    pop.popover = 'auto';
    pop.className = 'colourPop';
    pop.role = 'dialog';
    pop.ariaLabel = 'Custom colour';
    strip.append(pop);
    custom.popoverTargetElement = pop;
    pop.onbeforetoggle = e => {
      if (e.newState === 'open') editor(pop, custom, remembered.get(id) || value,
        next => select(next, choices ? -1 : colours.indexOf(next)));
    };
    function paint() {
      if (selected < 0) remembered.set(id, value);
      buttons.forEach((b, i) => b.setAttribute('aria-pressed', i === selected));
      custom.setAttribute('aria-pressed', selected < 0);
      custom.style.backgroundColor = selected < 0 ? value : '';
      custom.classList.toggle('hasColour', selected < 0);
      // the plus stays readable on the chosen colour: dark on light colours, light on dark ones
      custom.classList.toggle('onLight', selected < 0 && rgb(value).reduce((t, n, i) => t + n * [.299, .587, .114][i], 0) > 150);
      custom.title = custom.ariaLabel = 'Custom colour' + (remembered.has(id) ? ' ' + remembered.get(id).toUpperCase() : '');
    }
    paint();
    return strip;
  };

  // Dismiss when the trigger moves out from under its floating panel.
  function dismissMixer(e) {
    const pop = document.querySelector('.colourPop:popover-open');
    if (pop && (e.type === 'resize' || e.target.contains(pop))) pop.hidePopover();
  }
  window.addEventListener('resize', dismissMixer);
  document.addEventListener('scroll', dismissMixer, true);

  function editor(pop, anchor, initial, commit) {
    pop.innerHTML = `
      <div class="colourPlane" tabindex="0" role="group" aria-label="Saturation and brightness. Use arrow keys"><i></i></div>
      <input type="range" min="0" max="359" step="1" aria-label="Hue">
      <div class="colourActions"><span></span><input type="text" aria-label="Hex colour" spellcheck="false">
      <button type="button" class="primary">Apply</button></div>`;
    const plane = pop.firstElementChild, hue = pop.querySelector('input'), field = pop.querySelector('[type=text]');
    const sample = pop.querySelector('span'), apply = pop.querySelector('button');
    let h = 0, s, v;
    function read(hex) {
      const [r, g, b] = rgb(hex);
      const max = Math.max(r, g, b), delta = max - Math.min(r, g, b);
      if (delta) h = (360 + 60 * (max === r ? (g-b)/delta : max === g ? 2+(b-r)/delta : 4+(r-g)/delta)) % 360;
      s = max ? delta / max : 0;
      v = max / 255;
      hue.value = h;
    }
    function draw(typing = false) {
      const hex = hexOf([5, 3, 1].map(n => {
        const k = (n + h / 60) % 6;
        return 255 * v * (1 - s * Math.max(0, Math.min(k, 4-k, 1)));
      }));
      plane.style.backgroundColor = 'hsl(' + h + ' 100% 50%)';
      plane.firstChild.style.left = s * 100 + '%';
      plane.firstChild.style.top = (1-v) * 100 + '%';
      sample.style.background = hex;
      if (!typing) field.value = hex.toUpperCase();
      field.setAttribute('aria-invalid', 'false');
      apply.disabled = false;
    }
    read(initial);
    draw();
    hue.oninput = () => { h = +hue.value; draw(); };
    field.oninput = () => {
      const hex = '#' + field.value.trim().replace(/^#/, '');
      if (valid.test(hex)) { read(hex); draw(true); }
      else { field.setAttribute('aria-invalid', 'true'); apply.disabled = true; }
    };
    const clamp = x => Math.max(0, Math.min(1, x));
    plane.onpointerdown = e => { plane.setPointerCapture(e.pointerId); move(e); };
    plane.onpointermove = e => { if (plane.hasPointerCapture(e.pointerId)) move(e); };
    function move(e) {
      const rect = plane.getBoundingClientRect();
      s = clamp((e.clientX - rect.left) / rect.width);
      v = clamp(1 - (e.clientY - rect.top) / rect.height);
      draw();
    }
    plane.onkeydown = e => {
      const step = e.shiftKey ? .1 : .01;
      if (e.key === 'ArrowLeft') s = clamp(s-step);
      else if (e.key === 'ArrowRight') s = clamp(s+step);
      else if (e.key === 'ArrowUp') v = clamp(v+step);
      else if (e.key === 'ArrowDown') v = clamp(v-step);
      else return;
      e.preventDefault();
      draw();
    };
    apply.onclick = () => {
      const next = '#' + field.value.trim().replace(/^#/, '').toLowerCase();
      pop.hidePopover();
      anchor.focus({ preventScroll: true });
      commit(next);
    };
    pop.onchange = e => e.stopPropagation();
    pop.onkeydown = e => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); apply.click(); }
    };
    pop.ontoggle = e => {
      if (e.newState !== 'open' || !pop.matches(':popover-open')) return;
      const rect = anchor.getBoundingClientRect();
      pop.style.left = Math.max(4, Math.min(rect.right - pop.offsetWidth, innerWidth - pop.offsetWidth - 4)) + 'px';
      pop.style.top = Math.max(4, rect.bottom + pop.offsetHeight + 10 <= innerHeight ?
        rect.bottom + 6 : rect.top - pop.offsetHeight - 6) + 'px';
      field.focus({ preventScroll: true });
      field.select();
    };
  }
})(window.MM);
