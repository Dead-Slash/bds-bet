// Dice : choisir une cible et un sens (moins de / plus de), multiplicateur calculé pour un RTP de 97 %
window.DemoGames.dice = function (ctx) {
  const { root, config, t, money, toast, el, chipPicker } = ctx;
  let dir = 'under';
  let target = 50;

  const roll = el('div', 'dice-roll', '00.00');
  const result = el('div', 'result');
  const seg = el('div', 'seg');
  const underBtn = el('button', 'active', t('under'));
  const overBtn = el('button', null, t('over'));
  seg.append(underBtn, overBtn);
  const slider = el('input', 'slider');
  Object.assign(slider, { type: 'range', min: 2, max: 98, value: target });
  const stats = el('div', 'dice-stats');
  const stat = (label) => {
    const d = el('div');
    const b = el('b');
    d.append(b, el('span', 'muted', label));
    stats.append(d);
    return b;
  };
  const targetEl = stat(t('target'));
  const chanceEl = stat(t('chance'));
  const multEl = stat(t('multiplier'));
  const controls = el('div', 'controls');
  const picker = chipPicker(controls, config.chips, 1);
  const btn = el('button', 'btn', t('roll'));
  controls.append(btn);
  root.append(roll, result, seg, slider, stats, controls);

  function refresh() {
    const chance = dir === 'under' ? target : 100 - target;
    targetEl.textContent = `${dir === 'under' ? '<' : '≥'} ${target}`;
    chanceEl.textContent = `${chance} %`;
    multEl.textContent = `×${(Math.floor((config.rtp / (chance / 100)) * 10000) / 10000).toFixed(4)}`;
  }
  slider.oninput = () => { target = Number(slider.value); refresh(); };
  underBtn.onclick = () => { dir = 'under'; underBtn.classList.add('active'); overBtn.classList.remove('active'); refresh(); };
  overBtn.onclick = () => { dir = 'over'; overBtn.classList.add('active'); underBtn.classList.remove('active'); refresh(); };
  refresh();

  let busy = false;
  btn.onclick = async () => {
    if (busy) return;
    busy = true;
    btn.disabled = true;
    const anim = setInterval(() => { roll.textContent = (Math.random() * 100).toFixed(2).padStart(5, '0'); }, 40);
    try {
      const out = await ctx.play({ amount: picker.get(), target, dir });
      await new Promise((r) => setTimeout(r, 500));
      clearInterval(anim);
      roll.textContent = out.result.roll.toFixed(2).padStart(5, '0');
      roll.style.color = out.result.won ? 'var(--green)' : 'var(--red)';
      if (out.win > 0) {
        result.textContent = `${t('youWin')} ${money(out.win)}`;
        result.className = 'result win';
      } else {
        result.textContent = t('noWin');
        result.className = 'result lose';
      }
    } catch (err) {
      clearInterval(anim);
      toast(err.message, 'error');
    } finally {
      busy = false;
      btn.disabled = false;
    }
  };
};
