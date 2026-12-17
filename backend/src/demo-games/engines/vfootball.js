// Football virtuel : programme de 4 matchs renouvelé chaque minute, mise 1X2 puis match simulé (≈ 9 s)
window.DemoGames.vfootball = function (ctx) {
  const { root, config, t, money, toast, el, sleep, chipPicker } = ctx;
  let program = config.program;
  let selection = null; // { match, pick }

  const wrap = el('div', 'virtual');
  const head = el('div', 'v-head');
  head.append(el('span', 'live-badge', 'VIRTUAL'));
  const count = el('div', 'v-count');
  head.append(count);
  const pitch = el('div', 'pitch');
  const board = el('div', 'scoreboard');
  const teamsEl = el('div', null, t('placeBet'));
  const scoreEl = el('div', 'sc', '– : –');
  const minEl = el('div', 'min', '');
  board.append(teamsEl, scoreEl, minEl);
  pitch.append(board);
  const list = el('div', 'r-list');
  const result = el('div', 'result');
  const controls = el('div', 'controls');
  const picker = chipPicker(controls, config.chips, 1);
  const btn = el('button', 'btn', t('play'));
  controls.append(btn);
  wrap.append(head, pitch, list, result, controls);
  root.append(wrap);

  function renderProgram() {
    list.textContent = '';
    program.matches.forEach((m) => {
      const row = el('div', 'v-match panel');
      row.append(el('div', 'v-teams', `${m.home} – ${m.away}`));
      [['1', '1'], ['X', 'X'], ['2', '2']].forEach(([pick, label]) => {
        const b = el('button', 'odd');
        b.type = 'button';
        b.append(el('small', null, label), document.createTextNode(m.odds[pick].toFixed(2)));
        if (selection && selection.match === m.id && selection.pick === pick) b.classList.add('active');
        b.onclick = () => {
          if (busy) return;
          selection = { match: m.id, pick };
          renderProgram();
        };
        row.append(b);
      });
      list.append(row);
    });
  }

  async function reloadProgram() {
    try {
      program = await ctx.program();
      selection = null;
      renderProgram();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  setInterval(() => {
    const left = Math.max(0, Math.ceil((program.endsAt - Date.now()) / 1000));
    count.innerHTML = `${t('nextRound')} <b>${left}s</b>`;
    if (left === 0 && !busy) reloadProgram();
  }, 500);

  let busy = false;
  btn.onclick = async () => {
    if (busy) return;
    if (!selection) return toast(t('placeBet'));
    busy = true;
    btn.disabled = true;
    result.textContent = '';
    result.className = 'result';
    try {
      const out = await ctx.play({ key: program.key, match: selection.match, pick: selection.pick, amount: picker.get() });
      const r = out.result;
      teamsEl.textContent = `${r.home} – ${r.away}`;
      let h = 0;
      let a = 0;
      scoreEl.textContent = '0 : 0';
      const events = [...r.events];
      for (let minute = 0; minute <= 90; minute += 2) {
        while (events.length && events[0].minute <= minute) {
          const e = events.shift();
          if (e.team === 'home') h++;
          else a++;
          scoreEl.textContent = `${h} : ${a}`;
          minEl.textContent = `⚽ ${e.minute}'`;
          await sleep(500);
        }
        if (!minEl.textContent.startsWith('⚽') || minute % 10 === 0) minEl.textContent = `${minute}'`;
        await sleep(90);
      }
      minEl.textContent = 'FT';
      const pickLabel = r.pick === 'X' ? t('draw1x2') : r.pick === '1' ? r.home : r.away;
      if (out.win > 0) {
        result.textContent = `${pickLabel} @ ${r.odds.toFixed(2)} · ${t('youWin')} ${money(out.win)}`;
        result.className = 'result win';
      } else {
        result.textContent = `${pickLabel} @ ${r.odds.toFixed(2)} · ${t('noWin')}`;
        result.className = 'result lose';
      }
    } catch (err) {
      toast(err.message, 'error');
      if (err.code === 'ROUND_EXPIRED') reloadProgram();
    } finally {
      busy = false;
      btn.disabled = false;
    }
  };

  renderProgram();
};
