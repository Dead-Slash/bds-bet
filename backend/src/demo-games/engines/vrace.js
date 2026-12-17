// Courses virtuelles (chevaux / lévriers) : 6 partants, pari gagnant, course animée selon l'ordre d'arrivée tiré par le serveur
window.DemoGames.vrace = function (ctx) {
  const { root, config, t, money, toast, el, sleep, chipPicker } = ctx;
  const COLORS = ['#e5484d', '#3b82f6', '#f5f5f5', '#111', '#f59e0b', '#16a34a'];
  const ICON = config.kind === 'greyhounds' ? '🐕' : '🏇';
  let program = config.program;
  let pick = null;

  const wrap = el('div', 'virtual');
  const head = el('div', 'v-head');
  head.append(el('span', 'live-badge', 'VIRTUAL'));
  const count = el('div', 'v-count');
  head.append(count);
  const track = el('div', 'track');
  const list = el('div', 'r-list');
  const result = el('div', 'result');
  const controls = el('div', 'controls');
  const picker = chipPicker(controls, config.chips, 1);
  const btn = el('button', 'btn', t('play'));
  controls.append(btn);
  wrap.append(head, track, list, result, controls);
  root.append(wrap);

  let runnersEl = {};
  function renderTrack() {
    track.textContent = '';
    runnersEl = {};
    program.runners.forEach((r) => {
      const lane = el('div', 'lane');
      const runner = el('div', 'runner');
      runner.style.transform = 'scaleX(-1)'; // l'emoji regarde vers la gauche : on le retourne vers l'arrivée
      const tag = el('small', null, String(r.id));
      tag.style.transform = 'scaleX(-1)';
      runner.append(el('span', null, ICON), tag);
      lane.append(runner);
      track.append(lane);
      runnersEl[r.id] = runner;
    });
  }
  function renderList() {
    list.textContent = '';
    program.runners.forEach((r) => {
      const row = el('div', 'r-row panel');
      const num = el('div', 'r-num', String(r.id));
      num.style.background = COLORS[r.id - 1];
      if (r.id === 3) num.style.color = '#111';
      const odd = el('button', `odd${pick === r.id ? ' active' : ''}`, r.odds.toFixed(2));
      odd.type = 'button';
      odd.onclick = () => {
        if (busy) return;
        pick = r.id;
        renderList();
      };
      row.append(num, el('div', 'v-teams', r.name), odd);
      list.append(row);
    });
  }
  async function reloadProgram() {
    try {
      program = await ctx.program();
      pick = null;
      renderTrack();
      renderList();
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
    if (!pick) return toast(t('placeBet'));
    busy = true;
    btn.disabled = true;
    result.textContent = '';
    result.className = 'result';
    try {
      const out = await ctx.play({ key: program.key, runner: pick, amount: picker.get() });
      renderTrack();
      await sleep(50);
      // Le k-ième arrivé met 5 s + k × 0,35 s
      out.result.order.forEach((id, place) => {
        const r = runnersEl[id];
        r.style.transition = `left ${5 + place * 0.35}s cubic-bezier(.3,.1,.4,1)`;
        r.style.left = 'calc(100% - 50px)';
      });
      await sleep(5000 + 6 * 350);
      const winner = program.runners.find((r) => r.id === out.result.order[0]);
      if (out.win > 0) {
        result.textContent = `${t('winner')} : ${winner.id}. ${winner.name} · ${t('youWin')} ${money(out.win)}`;
        result.className = 'result win';
      } else {
        result.textContent = `${t('winner')} : ${winner.id}. ${winner.name} · ${t('noWin')}`;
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

  renderTrack();
  renderList();
};
