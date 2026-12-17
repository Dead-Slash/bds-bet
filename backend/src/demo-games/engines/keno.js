// Keno : choisir 1 à 8 numéros sur 40, 10 numéros tirés
window.DemoGames.keno = function (ctx) {
  const { root, config, t, money, toast, el, sleep, chipPicker } = ctx;
  const picked = new Set();

  const info = el('div', 'muted');
  const grid = el('div', 'keno-grid');
  const cells = [];
  for (let n = 1; n <= config.pool; n++) {
    const b = el('button', 'keno-n', String(n));
    b.type = 'button';
    b.onclick = () => {
      if (busy) return;
      if (picked.has(n)) picked.delete(n);
      else if (picked.size < config.maxPicks) picked.add(n);
      reset();
      render();
    };
    cells[n] = b;
    grid.append(b);
  }
  const pays = el('div', 'paytable');
  const result = el('div', 'result');
  const controls = el('div', 'controls');
  const picker = chipPicker(controls, config.chips, 1);
  const randomBtn = el('button', 'btn ghost', t('random'));
  const clearBtn = el('button', 'btn ghost', t('clear'));
  const btn = el('button', 'btn', t('play'));
  controls.append(randomBtn, clearBtn, btn);
  root.append(info, grid, pays, result, controls);

  function reset() {
    cells.forEach((c) => c && c.classList.remove('drawn', 'hit'));
  }
  function render() {
    cells.forEach((c, n) => c && c.classList.toggle('picked', picked.has(n)));
    info.textContent = `${t('pick')} (${picked.size}/${config.maxPicks})`;
    pays.textContent = '';
    const table = config.paytable[picked.size] || {};
    Object.entries(table).forEach(([hits, mult]) => {
      const s = el('span');
      s.innerHTML = `${hits} ${t('hits')} <b>×${mult}</b>`;
      pays.append(s);
    });
  }
  randomBtn.onclick = () => {
    if (busy) return;
    picked.clear();
    const all = Array.from({ length: config.pool }, (_, i) => i + 1).sort(() => Math.random() - 0.5);
    all.slice(0, Math.min(5, config.maxPicks)).forEach((n) => picked.add(n));
    reset();
    render();
  };
  clearBtn.onclick = () => { if (!busy) { picked.clear(); reset(); render(); } };

  let busy = false;
  btn.onclick = async () => {
    if (busy) return;
    if (!picked.size) return toast(t('pick'));
    busy = true;
    btn.disabled = true;
    reset();
    result.textContent = '';
    result.className = 'result';
    try {
      const out = await ctx.play({ amount: picker.get(), picks: [...picked] });
      for (const n of out.result.drawn) {
        await sleep(160);
        cells[n].classList.add(picked.has(n) ? 'hit' : 'drawn');
      }
      if (out.win > 0) {
        result.textContent = `${out.result.hits.length} ${t('hits')} · ${t('youWin')} ${money(out.win)}`;
        result.className = 'result win';
      } else {
        result.textContent = `${out.result.hits.length} ${t('hits')} · ${t('noWin')}`;
        result.className = 'result lose';
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      busy = false;
      btn.disabled = false;
    }
  };
  render();
};
