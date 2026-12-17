// Machine à sous 3×3 — le tirage vient du serveur, l'animation est purement visuelle
window.DemoGames.slot = function (ctx) {
  const { root, game, config, t, money, toast, el, sleep, chipPicker } = ctx;
  const BASE = ['🍒', '🍋', '🍊', '🍇', '🔔', '⭐', '7️⃣'];
  // Le symbole du jeu devient le symbole le plus rare (s'il n'est pas déjà dans la liste)
  const SYMBOLS = BASE.includes(game.sym) || !game.sym ? BASE : [...BASE.slice(0, 6), game.sym];
  const LINES = [
    [[0, 0], [1, 0], [2, 0]], [[0, 1], [1, 1], [2, 1]], [[0, 2], [1, 2], [2, 2]],
    [[0, 0], [1, 1], [2, 2]], [[0, 2], [1, 1], [2, 0]],
  ];
  const rand = () => Math.floor(Math.random() * SYMBOLS.length);

  const machine = el('div', 'slot-machine');
  const cells = [0, 1, 2].map(() => {
    const reel = el('div', 'reel');
    machine.append(reel);
    return [0, 1, 2].map(() => {
      const c = el('div', 'cell', SYMBOLS[rand()]);
      reel.append(c);
      return c;
    });
  });
  const result = el('div', 'result');
  const controls = el('div', 'controls');
  const picker = chipPicker(controls, config.chips, 1);
  const spinBtn = el('button', 'btn', t('spin'));
  controls.append(spinBtn);
  const pays = el('div', 'paytable');
  config.pays.forEach((p, i) => {
    const s = el('span');
    s.innerHTML = `${SYMBOLS[i]}${SYMBOLS[i]}${SYMBOLS[i]} <b>×${p}</b>`;
    pays.append(s);
  });
  const note = el('div', 'muted', t('lineBet').replaceAll('{n}', config.lines));
  root.append(machine, result, controls, pays, note);

  let busy = false;
  async function spin() {
    if (busy) return;
    busy = true;
    spinBtn.disabled = true;
    result.textContent = '';
    result.className = 'result';
    cells.flat().forEach((c) => c.classList.remove('hit'));
    const timers = cells.map((reel) => setInterval(() => reel.forEach((c) => { c.textContent = SYMBOLS[rand()]; c.classList.add('spinning'); }), 70));
    try {
      const [out] = await Promise.all([ctx.play({ amount: picker.get() }), sleep(700)]);
      for (let r = 0; r < 3; r++) {
        await sleep(r === 0 ? 0 : 280);
        clearInterval(timers[r]);
        cells[r].forEach((c, row) => { c.classList.remove('spinning'); c.textContent = SYMBOLS[out.result.grid[r][row]]; });
      }
      out.result.wins.forEach((w) => LINES[w.line].forEach(([r, row]) => cells[r][row].classList.add('hit')));
      if (out.win > 0) {
        result.textContent = `${t('youWin')} ${money(out.win)}`;
        result.className = 'result win';
      } else {
        result.textContent = t('noWin');
        result.className = 'result lose';
      }
    } catch (err) {
      timers.forEach(clearInterval);
      cells.flat().forEach((c) => c.classList.remove('spinning'));
      toast(err.message, 'error');
    } finally {
      busy = false;
      spinBtn.disabled = false;
    }
  }
  spinBtn.onclick = spin;
  document.addEventListener('keydown', (e) => { if (e.code === 'Space') { e.preventDefault(); spin(); } });
};
