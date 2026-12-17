// Baccarat punto banco (table ou live)
window.DemoGames.baccarat = function (ctx) {
  const { root, game, config, t, money, toast, el, sleep, chipPicker } = ctx;
  const SUIT = { s: '♠', h: '♥', d: '♦', c: '♣' };
  const RANK = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };
  const card = (c) => {
    const d = el('div', `card${c.s === 'h' || c.s === 'd' ? ' red' : ''}`);
    d.append(el('span', null, RANK[c.r] || String(c.r)), el('span', 'big', SUIT[c.s]), el('span', null, ''));
    return d;
  };

  if (game.category === 'live') {
    const dealer = el('div', 'dealer');
    dealer.append(el('div', 'dealer-face', '👩🏻‍💼'));
    const info = el('div');
    info.append(el('span', 'live-badge', t('live')), el('div', null, `${t('dealer')} · ${game.name}`));
    dealer.append(info);
    root.append(dealer);
  }

  const hands = el('div', 'bac-hands');
  const side = (key) => {
    const box = el('div', 'bac-hand panel');
    const title = el('h3', null, t(key));
    const score = el('div', 'score', '–');
    const cards = el('div', 'cards');
    box.append(title, score, cards);
    hands.append(box);
    return { score, cards };
  };
  const P = side('player');
  const B = side('banker');

  const betsEl = el('div', 'bac-bets');
  const amounts = { player: 0, banker: 0, tie: 0 };
  const spots = {};
  [['player', '1:1'], ['tie', '8:1'], ['banker', '0.95:1']].forEach(([k, pay]) => {
    const s = el('button', `bac-spot ${k}`);
    s.type = 'button';
    s.append(el('span', null, t(k)), el('small', null, pay));
    const a = el('span', 'amount', '');
    s.append(a);
    s.onclick = () => {
      amounts[k] = Math.round((amounts[k] + picker.get()) * 100) / 100;
      a.textContent = money(amounts[k]);
    };
    spots[k] = { s, a };
    betsEl.append(s);
  });

  const result = el('div', 'result');
  const controls = el('div', 'controls');
  const picker = chipPicker(controls, config.chips, 1);
  const clearBtn = el('button', 'btn ghost', t('clear'));
  const dealBtn = el('button', 'btn', t('deal'));
  controls.append(clearBtn, dealBtn);
  root.append(hands, result, betsEl, controls);

  const clear = () => {
    Object.keys(amounts).forEach((k) => { amounts[k] = 0; spots[k].a.textContent = ''; });
  };
  clearBtn.onclick = clear;

  let busy = false;
  dealBtn.onclick = async () => {
    if (busy) return;
    if (!amounts.player && !amounts.banker && !amounts.tie) return toast(t('placeBet'));
    busy = true;
    dealBtn.disabled = true;
    result.textContent = '';
    result.className = 'result';
    Object.values(spots).forEach((x) => x.s.classList.remove('win'));
    [P, B].forEach((h) => { h.cards.textContent = ''; h.score.textContent = '–'; });
    try {
      const out = await ctx.play({ ...amounts });
      const r = out.result;
      // Distribution : J1, B1, J2, B2, puis 3es cartes éventuelles
      const order = [[P, r.player[0]], [B, r.banker[0]], [P, r.player[1]], [B, r.banker[1]]];
      if (r.player[2]) order.push([P, r.player[2]]);
      if (r.banker[2]) order.push([B, r.banker[2]]);
      for (const [h, c] of order) {
        await sleep(450);
        h.cards.append(card(c));
      }
      P.score.textContent = String(r.playerTotal);
      B.score.textContent = String(r.bankerTotal);
      spots[r.outcome].s.classList.add('win');
      await sleep(200);
      if (out.win > 0) {
        result.textContent = `${t(r.outcome)} · ${t('youWin')} ${money(out.win)}`;
        result.className = 'result win';
      } else {
        result.textContent = `${t(r.outcome)} · ${t('noWin')}`;
        result.className = 'result lose';
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      busy = false;
      dealBtn.disabled = false;
    }
  };
};
