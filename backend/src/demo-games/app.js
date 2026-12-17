// Socle commun des jeux démo : session, solde, appels au fournisseur démo, sélecteur de mise, messages.
// Chaque moteur (engines/<nom>.js) s'enregistre dans window.DemoGames[nom] = (ctx) => { ... }.
(function () {
  const qs = new URLSearchParams(location.search);
  const token = qs.get('token') || '';
  const gameId = qs.get('game') || '';
  const lang = ['fr', 'en', 'ar'].includes(qs.get('lang')) ? qs.get('lang') : 'fr';

  const DICT = {
    fr: {
      lineBet: '{n} lignes · gains × mise par ligne (mise / {n})',
      balance: 'Solde', stake: 'Mise', spin: 'Lancer', play: 'Jouer', deal: 'Distribuer', draw: 'Tirer', win: 'Gain',
      youWin: 'Vous gagnez', noWin: 'Pas de gain', clear: 'Effacer', rebet: 'Rejouer', hold: 'Garder', held: 'Gardée',
      player: 'Joueur', banker: 'Banque', tie: 'Égalité', under: 'Moins de', over: 'Plus de', target: 'Cible',
      chance: 'Chance', multiplier: 'Multiplicateur', roll: 'Tirage', pick: 'Choisissez vos numéros', picks: 'choix',
      hits: 'trouvés', paytable: 'Table des gains', random: 'Au hasard', nextRound: 'Prochain programme dans',
      placeBet: 'Placez votre mise', odds: 'Cote', home: 'Domicile', away: 'Extérieur', draw1x2: 'Nul',
      runner: 'Partant', winner: 'Gagnant', finish: 'Arrivée', live: 'EN DIRECT', dealer: 'Croupière',
      err_INSUFFICIENT_BALANCE: 'Solde insuffisant', err_STAKE_TOO_HIGH: 'Mise trop élevée',
      err_SESSION_EXPIRED: 'Session expirée : relancez le jeu', err_INVALID_SESSION: 'Session invalide : relancez le jeu',
      err_ACCOUNT_BLOCKED: 'Compte bloqué', err_ROUND_EXPIRED: 'Programme terminé, choisissez dans le nouveau',
      err_INVALID_BET: 'Mise invalide', err_default: 'Erreur, réessayez',
      rank_royal: 'Quinte flush royale', rank_straightFlush: 'Quinte flush', rank_four: 'Carré', rank_fullHouse: 'Full',
      rank_flush: 'Couleur', rank_straight: 'Quinte', rank_three: 'Brelan', rank_twoPair: 'Deux paires', rank_pair: 'Paire',
      red: 'Rouge', black: 'Noir', even: 'Pair', odd: 'Impair', low: '1-18', high: '19-36', dozen: 'Douzaine', column: 'Colonne',
    },
    en: {
      lineBet: '{n} lines · wins × line bet (stake / {n})',
      balance: 'Balance', stake: 'Stake', spin: 'Spin', play: 'Play', deal: 'Deal', draw: 'Draw', win: 'Win',
      youWin: 'You win', noWin: 'No win', clear: 'Clear', rebet: 'Rebet', hold: 'Hold', held: 'Held',
      player: 'Player', banker: 'Banker', tie: 'Tie', under: 'Under', over: 'Over', target: 'Target',
      chance: 'Chance', multiplier: 'Multiplier', roll: 'Roll', pick: 'Pick your numbers', picks: 'picks',
      hits: 'hits', paytable: 'Paytable', random: 'Random', nextRound: 'Next programme in',
      placeBet: 'Place your bet', odds: 'Odds', home: 'Home', away: 'Away', draw1x2: 'Draw',
      runner: 'Runner', winner: 'Winner', finish: 'Finish', live: 'LIVE', dealer: 'Dealer',
      err_INSUFFICIENT_BALANCE: 'Insufficient balance', err_STAKE_TOO_HIGH: 'Stake too high',
      err_SESSION_EXPIRED: 'Session expired: relaunch the game', err_INVALID_SESSION: 'Invalid session: relaunch the game',
      err_ACCOUNT_BLOCKED: 'Account blocked', err_ROUND_EXPIRED: 'Programme ended, pick from the new one',
      err_INVALID_BET: 'Invalid bet', err_default: 'Error, try again',
      rank_royal: 'Royal flush', rank_straightFlush: 'Straight flush', rank_four: 'Four of a kind', rank_fullHouse: 'Full house',
      rank_flush: 'Flush', rank_straight: 'Straight', rank_three: 'Three of a kind', rank_twoPair: 'Two pair', rank_pair: 'Pair',
      red: 'Red', black: 'Black', even: 'Even', odd: 'Odd', low: '1-18', high: '19-36', dozen: 'Dozen', column: 'Column',
    },
    ar: {
      lineBet: '{n} خطوط · الأرباح × رهان الخط (الرهان / {n})',
      balance: 'الرصيد', stake: 'الرهان', spin: 'تدوير', play: 'العب', deal: 'توزيع', draw: 'سحب', win: 'ربح',
      youWin: 'ربحت', noWin: 'لا ربح', clear: 'مسح', rebet: 'إعادة', hold: 'احتفظ', held: 'محتفظ',
      player: 'اللاعب', banker: 'البنك', tie: 'تعادل', under: 'أقل من', over: 'أكثر من', target: 'الهدف',
      chance: 'الفرصة', multiplier: 'المضاعف', roll: 'الرمية', pick: 'اختر أرقامك', picks: 'اختيارات',
      hits: 'إصابات', paytable: 'جدول الأرباح', random: 'عشوائي', nextRound: 'البرنامج التالي خلال',
      placeBet: 'ضع رهانك', odds: 'الاحتمال', home: 'المضيف', away: 'الضيف', draw1x2: 'تعادل',
      runner: 'المتسابق', winner: 'الفائز', finish: 'الوصول', live: 'مباشر', dealer: 'الموزعة',
      err_INSUFFICIENT_BALANCE: 'رصيد غير كاف', err_STAKE_TOO_HIGH: 'الرهان مرتفع جدا',
      err_SESSION_EXPIRED: 'انتهت الجلسة: أعد تشغيل اللعبة', err_INVALID_SESSION: 'جلسة غير صالحة: أعد تشغيل اللعبة',
      err_ACCOUNT_BLOCKED: 'الحساب محظور', err_ROUND_EXPIRED: 'انتهى البرنامج، اختر من الجديد',
      err_INVALID_BET: 'رهان غير صالح', err_default: 'خطأ، حاول مرة أخرى',
      rank_royal: 'رويال فلاش', rank_straightFlush: 'ستريت فلاش', rank_four: 'أربعة متشابهة', rank_fullHouse: 'فول هاوس',
      rank_flush: 'فلاش', rank_straight: 'ستريت', rank_three: 'ثلاثة متشابهة', rank_twoPair: 'زوجان', rank_pair: 'زوج',
      red: 'أحمر', black: 'أسود', even: 'زوجي', odd: 'فردي', low: '1-18', high: '19-36', dozen: 'دزينة', column: 'عمود',
    },
  };
  const t = (k) => DICT[lang][k] ?? DICT.fr[k] ?? k;
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.getElementById('t-balance').textContent = t('balance');

  let currency = '';
  const money = (n) => `${Number(n).toFixed(2)} ${currency}`.trim();
  const balanceEl = document.getElementById('balance');
  const setBalance = (b) => { balanceEl.textContent = money(b); };

  let toastTimer;
  function toast(msg, kind) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.className = `toast ${kind || ''}`;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
  }

  async function request(method, path, body) {
    const res = await fetch(`/api/demo-provider/${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const code = (data.error && data.error.code) || 'default';
      const err = new Error(DICT[lang][`err_${code}`] || t('err_default'));
      err.code = code;
      throw err;
    }
    return data;
  }

  const call = async (action, params) => {
    const out = await request('POST', 'play', { token, game: gameId, action, params });
    setBalance(out.balance);
    return out;
  };

  // Sélecteur de mise (jetons) : renvoie { get() }
  function chipPicker(container, chips, initial) {
    let value = initial ?? chips[1] ?? chips[0];
    const wrap = el('div', 'chips');
    const label = el('span', 'chips-label', t('stake'));
    wrap.append(label);
    chips.forEach((c) => {
      const b = el('button', `chip${c === value ? ' active' : ''}`, String(c));
      b.type = 'button';
      b.onclick = () => {
        value = c;
        wrap.querySelectorAll('.chip').forEach((x) => x.classList.toggle('active', x === b));
      };
      wrap.append(b);
    });
    container.append(wrap);
    return { get: () => value };
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  window.DemoGames = {};

  async function start() {
    const root = document.getElementById('game');
    try {
      const data = await request('GET', `init?${new URLSearchParams({ token, game: gameId })}`);
      currency = data.player.currency || '';
      setBalance(data.player.balance);
      document.getElementById('game-name').textContent = data.game.name;
      document.getElementById('game-sym').textContent = data.game.sym || '';
      document.title = data.game.name;
      document.body.dataset.engine = data.game.engine;
      document.body.dataset.category = data.game.category;
      await new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = `engines/${data.game.engine}.js`;
        s.onload = resolve;
        s.onerror = reject;
        document.body.append(s);
      });
      root.textContent = '';
      window.DemoGames[data.game.engine]({
        root, game: data.game, config: data.config, openHand: data.openHand, t, money, toast, el, sleep, chipPicker,
        play: (params) => call('play', params),
        deal: (params) => call('deal', params),
        draw: (params) => call('draw', params),
        program: () => request('GET', `program?${new URLSearchParams({ token, game: gameId })}`),
      });
    } catch (err) {
      root.innerHTML = '';
      root.append(el('div', 'fatal', err.message || t('err_default')));
    }
  }

  start();
})();
