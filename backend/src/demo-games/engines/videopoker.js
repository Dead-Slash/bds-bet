// Vidéo poker : distribuer (mise débitée) → garder des cartes → tirer (gain)
window.DemoGames.videopoker = function (ctx) {
  const { root, config, openHand, t, money, toast, el, chipPicker } = ctx;
  const SUIT = { s: '♠', h: '♥', d: '♦', c: '♣' };
  const RANK = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
  const ORDER = ['royal', 'straightFlush', 'four', 'fullHouse', 'flush', 'straight', 'three', 'twoPair', 'pair'];

  const table = el('table', 'vp-table');
  const rows = {};
  ORDER.forEach((k) => {
    const tr = el('tr');
    const label = k === 'pair' ? `${t('rank_pair')} (${config.minPair === 11 ? 'J' : '10'}+)` : t(`rank_${k}`);
    tr.append(el('td', null, label), el('td', null, `×${config.pays[k]}`));
    rows[k] = tr;
    table.append(tr);
  });

  const cardsEl = el('div', 'cards');
  const slots = [0, 1, 2, 3, 4].map(() => {
    const wrap = el('button', 'vp-card');
    wrap.type = 'button';
    const label = el('div', 'hold-label', '');
    const c = el('div', 'card back');
    wrap.append(label, c);
    cardsEl.append(wrap);
    return { wrap, label, c };
  });
  const result = el('div', 'result');
  const controls = el('div', 'controls');
  const picker = chipPicker(controls, config.chips, 1);
  const btn = el('button', 'btn', t('deal'));
  controls.append(btn);
  root.append(table, cardsEl, result, controls);

  let phase = 'deal'; // deal | draw
  let holds = [false, false, false, false, false];
  let busy = false;

  function show(i, card) {
    const s = slots[i];
    const c = el('div', `card${card.s === 'h' || card.s === 'd' ? ' red' : ''}${holds[i] && phase === 'draw' ? ' held' : ''}`);
    c.append(el('span', null, RANK[card.r] || String(card.r)), el('span', 'big', SUIT[card.s]), el('span', null, ''));
    s.c.replaceWith(c);
    s.c = c;
  }
  function renderHolds() {
    slots.forEach((s, i) => {
      s.label.textContent = holds[i] ? t('held') : '';
      s.c.classList.toggle('held', holds[i]);
    });
  }
  slots.forEach((s, i) => {
    s.wrap.onclick = () => {
      if (phase !== 'draw' || busy) return;
      holds[i] = !holds[i];
      renderHolds();
    };
  });

  function enterDraw(hand) {
    phase = 'draw';
    holds = [false, false, false, false, false];
    hand.forEach((c, i) => show(i, c));
    renderHolds();
    btn.textContent = t('draw');
    result.textContent = t('hold');
    result.className = 'result lose';
  }

  btn.onclick = async () => {
    if (busy) return;
    busy = true;
    btn.disabled = true;
    Object.values(rows).forEach((r) => r.classList.remove('hit'));
    try {
      if (phase === 'deal') {
        result.textContent = '';
        const out = await ctx.deal({ amount: picker.get() });
        enterDraw(out.result.hand);
      } else {
        const out = await ctx.draw({ holds });
        phase = 'deal';
        out.result.hand.forEach((c, i) => show(i, c));
        holds = [false, false, false, false, false];
        renderHolds();
        btn.textContent = t('deal');
        if (out.result.rank) {
          rows[out.result.rank].classList.add('hit');
          result.textContent = `${t(`rank_${out.result.rank}`)} · ${t('youWin')} ${money(out.win)}`;
          result.className = 'result win';
        } else {
          result.textContent = t('noWin');
          result.className = 'result lose';
        }
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      busy = false;
      btn.disabled = false;
    }
  };

  // Main laissée en cours (rechargement de la page) : on la reprend
  if (openHand) enterDraw(openHand.hand);
};
