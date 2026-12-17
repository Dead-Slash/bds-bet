// Roulette européenne (table de mises + roue). Version « live » : bandeau direct et croupière simulée.
window.DemoGames.roulette = function (ctx) {
  const { root, game, config, t, money, toast, el, sleep, chipPicker } = ctx;
  const REDS = new Set(config.reds);
  const colorOf = (n) => (n === 0 ? 'green' : REDS.has(n) ? 'red' : 'black');
  const isLive = game.category === 'live';

  const bets = new Map(); // clé → { t, v, a, cell }
  let lastBets = [];
  const history = [];

  // En-tête (live) + roue + historique
  const top = el('div', 'wheel-wrap');
  if (isLive) {
    const dealer = el('div', 'dealer');
    dealer.append(el('div', 'dealer-face', '👩🏻‍💼'));
    const info = el('div');
    info.append(el('span', 'live-badge', t('live')));
    info.append(el('div', null, `${t('dealer')} · ${game.name}`));
    dealer.append(info);
    top.append(dealer);
  }
  const wheel = el('div', 'wheel');
  const center = el('div', 'wheel-center', '–');
  wheel.append(center);
  const hist = el('div', 'history');
  top.append(wheel, hist);

  // Tapis
  const felt = el('div', 'table-felt');
  const grid = el('div', 'rt-grid');
  felt.append(grid);
  const cellsByNumber = new Map();

  function spot(label, key, bet, style, extraClass) {
    const c = el('button', `rt-cell ${extraClass || ''}`, label);
    c.type = 'button';
    Object.assign(c.style, style);
    c.onclick = () => addBet(key, bet, c);
    c.oncontextmenu = (e) => { e.preventDefault(); removeBet(key); };
    grid.append(c);
    return c;
  }

  spot('0', 'n0', { t: 'n', v: 0 }, { gridColumn: '1', gridRow: '1 / span 3', background: '#0a7a3a' });
  cellsByNumber.set(0, grid.lastChild);
  for (let col = 0; col < 12; col++) {
    for (let row = 0; row < 3; row++) {
      const n = col * 3 + (3 - row);
      const c = spot(String(n), `n${n}`, { t: 'n', v: n }, {
        gridColumn: String(col + 2), gridRow: String(row + 1), background: REDS.has(n) ? '#b3202a' : '#111',
      });
      cellsByNumber.set(n, c);
    }
  }
  [3, 2, 1].forEach((colBet, row) => spot('2:1', `c${colBet}`, { t: 'column', v: colBet }, { gridColumn: '14', gridRow: String(row + 1) }));
  [1, 2, 3].forEach((d) => spot(`${t('dozen')} ${d}`, `d${d}`, { t: 'dozen', v: d }, { gridColumn: `${(d - 1) * 4 + 2} / span 4`, gridRow: '4', fontSize: '11px' }));
  [['low', t('low')], ['even', t('even')], ['red', '◆'], ['black', '◆'], ['odd', t('odd')], ['high', t('high')]].forEach(([k, label], i) => {
    const style = { gridColumn: `${i * 2 + 2} / span 2`, gridRow: '5', fontSize: '11px' };
    if (k === 'red') style.color = '#ff4d58';
    if (k === 'black') style.color = '#000';
    spot(label, k, { t: k }, style);
  });

  const total = el('div', 'muted');
  const result = el('div', 'result');
  const controls = el('div', 'controls');
  const picker = chipPicker(controls, config.chips, 1);
  const clearBtn = el('button', 'btn ghost', t('clear'));
  const rebetBtn = el('button', 'btn ghost', t('rebet'));
  const spinBtn = el('button', 'btn', t('spin'));
  controls.append(clearBtn, rebetBtn, spinBtn);
  root.append(top, result, felt, total, controls);

  function renderStack(key) {
    const b = bets.get(key);
    const cell = b ? b.cell : null;
    if (!cell) return;
    let s = cell.querySelector('.stack');
    if (!s) {
      s = el('span', 'stack');
      cell.append(s);
    }
    s.textContent = String(Math.round(b.a * 100) / 100);
  }
  function refreshTotal() {
    const sum = [...bets.values()].reduce((a, b) => a + b.a, 0);
    total.textContent = `${t('stake')} : ${money(sum)}`;
  }
  function addBet(key, bet, cell) {
    const cur = bets.get(key) || { ...bet, a: 0, cell };
    cur.a = Math.round((cur.a + picker.get()) * 100) / 100;
    bets.set(key, cur);
    renderStack(key);
    refreshTotal();
  }
  function removeBet(key) {
    const b = bets.get(key);
    if (!b) return;
    const s = b.cell.querySelector('.stack');
    if (s) s.remove();
    bets.delete(key);
    refreshTotal();
  }
  function clearAll() { [...bets.keys()].forEach(removeBet); }
  clearBtn.onclick = clearAll;
  rebetBtn.onclick = () => {
    clearAll();
    lastBets.forEach(({ key, t: type, v, a, cell }) => {
      bets.set(key, { t: type, v, a, cell });
      renderStack(key);
    });
    refreshTotal();
  };

  function addHistory(n) {
    history.unshift(n);
    hist.textContent = '';
    history.slice(0, 14).forEach((x) => hist.append(el('span', `${colorOf(x)}-bg`, String(x))));
  }

  let busy = false;
  spinBtn.onclick = async () => {
    if (busy) return;
    if (!bets.size) return toast(t('placeBet'));
    busy = true;
    spinBtn.disabled = true;
    grid.querySelectorAll('.win').forEach((c) => c.classList.remove('win'));
    result.textContent = '';
    result.className = 'result';
    const list = [...bets.entries()].map(([key, b]) => ({ key, ...b }));
    try {
      center.className = 'wheel-center';
      center.textContent = '…';
      wheel.classList.remove('spin');
      void wheel.offsetWidth;
      wheel.classList.add('spin');
      const [out] = await Promise.all([
        ctx.play({ bets: list.map(({ t: type, v, a }) => ({ t: type, v, a })) }),
        sleep(isLive ? 2400 : 1800),
      ]);
      const n = out.result.number;
      center.textContent = String(n);
      center.className = `wheel-center ${colorOf(n)}`;
      cellsByNumber.get(n).classList.add('win');
      addHistory(n);
      out.result.winning.forEach((i) => list[i].cell.classList.add('win'));
      if (out.win > 0) {
        result.textContent = `${n} · ${t('youWin')} ${money(out.win)}`;
        result.className = 'result win';
      } else {
        result.textContent = `${n} · ${t('noWin')}`;
        result.className = 'result lose';
      }
      lastBets = list;
      clearAll();
    } catch (err) {
      wheel.classList.remove('spin');
      center.textContent = '–';
      toast(err.message, 'error');
    } finally {
      busy = false;
      spinBtn.disabled = false;
    }
  };
  refreshTotal();
};
