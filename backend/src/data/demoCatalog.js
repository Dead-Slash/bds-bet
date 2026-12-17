// Catalogue du fournisseur démo interne : jeux jouables avec le vrai solde, en attendant un contrat
// avec Pragmatic Play ou un agrégateur. `engine` = moteur de jeu utilisé (services/demo/engines).
// Visuels générés en CSS (dégradé + symbole) tant qu'aucune vignette n'est fournie.
const g = (id, name, category, engine, studio, popularity, sym, color1, color2, flags = {}) => ({
  id, name, category, engine, studio, popularity, sym, color1, color2,
  isNew: !!flags.isNew, isTop: flags.isTop ?? popularity >= 85,
});

const SLOTS = 'BDS Slots';
const TABLE = 'BDS Table';
const LIVE = 'BDS Live';
const VIRTUAL = 'BDS Virtual';
const ORIGINALS = 'BDS Originals';

const DEMO_GAMES = [
  // Machines à sous (3×3, 5 lignes)
  g('golden-pharaoh', 'Golden Pharaoh', 'slots', 'slot', SLOTS, 98, '🏺', '#7a4a00', '#f2b441', { isNew: true }),
  g('sugar-blast', 'Sugar Blast', 'slots', 'slot', SLOTS, 96, '🍭', '#b0327a', '#ff9ad5', { isNew: true }),
  g('fruit-fiesta', 'Fruit Fiesta', 'slots', 'slot', SLOTS, 95, '🍉', '#1d7a2e', '#9be35b', { isNew: true }),
  g('ice-escape', 'Ice Escape', 'slots', 'slot', SLOTS, 93, '🐧', '#1b4e8a', '#9fe2ff'),
  g('olympus-thunder', 'Olympus Thunder', 'slots', 'slot', SLOTS, 92, '⚡', '#3b2a8f', '#f1c75b'),
  g('hot-chilli', 'Hot Chilli', 'slots', 'slot', SLOTS, 90, '🌶️', '#8c0f0f', '#ff6a2b'),
  g('candy-kingdom', 'Candy Kingdom', 'slots', 'slot', SLOTS, 89, '🍬', '#9b2c9b', '#ffb3f0'),
  g('dog-palace', 'Dog Palace', 'slots', 'slot', SLOTS, 88, '🐶', '#6b3b12', '#e9a55a'),
  g('five-lions', 'Five Lions', 'slots', 'slot', SLOTS, 87, '🦁', '#7a1515', '#f0a83a'),
  g('cappadocia-skies', 'Cappadocia Skies', 'slots', 'slot', SLOTS, 84, '🎈', '#8a3b12', '#ffb36b'),
  g('madame-fortune', 'Madame Fortune', 'slots', 'slot', SLOTS, 83, '🔮', '#3d0f5a', '#c77dff'),
  g('buffalo-plains', 'Buffalo Plains', 'slots', 'slot', SLOTS, 82, '🦬', '#5a3510', '#e8a33d'),
  g('big-catch', 'Big Catch', 'slots', 'slot', SLOTS, 81, '🎣', '#0b4f6c', '#4fd1c5'),
  g('hot-fruit', 'Hot Fruit', 'slots', 'slot', SLOTS, 80, '🍒', '#8c0f2e', '#ff5470'),
  g('great-rhino', 'Great Rhino', 'slots', 'slot', SLOTS, 79, '🦏', '#3f4a1d', '#b5c56a'),
  g('burning-sevens', 'Burning Sevens', 'slots', 'slot', SLOTS, 78, '7️⃣', '#7a0c0c', '#ff8a00'),
  g('burning-heart', 'Burning Heart', 'slots', 'slot', SLOTS, 77, '❤️', '#6a0f2a', '#ff4d6d'),
  g('dragon-fortune', 'Dragon Fortune', 'slots', 'slot', SLOTS, 76, '🐉', '#7a1111', '#e8a33d'),
  g('pirate-treasure', 'Pirate Treasure', 'slots', 'slot', SLOTS, 75, '🏴‍☠️', '#1f2a36', '#c0a060'),
  g('diamond-rush', 'Diamond Rush', 'slots', 'slot', SLOTS, 74, '💎', '#0f2f5a', '#5ad1ff'),
  g('jungle-kings', 'Jungle Kings', 'slots', 'slot', SLOTS, 72, '🐒', '#1f4a14', '#8fd14f'),
  g('mystic-moon', 'Mystic Moon', 'slots', 'slot', SLOTS, 70, '🌙', '#16163f', '#8a8ae6'),
  g('lucky-clover', 'Lucky Clover', 'slots', 'slot', SLOTS, 68, '🍀', '#0f5a2a', '#5ee08a'),

  // Jeux de table
  g('roulette-royale', 'Roulette Royale', 'table', 'roulette', TABLE, 91, '🎡', '#5a0f0f', '#d4af37', { isNew: true }),
  g('european-roulette', 'European Roulette', 'table', 'roulette', TABLE, 84, '🎯', '#0f4a2a', '#2fae6b'),
  g('baccarat-gold', 'Baccarat Gold', 'table', 'baccarat', TABLE, 80, '🎴', '#3a2a0a', '#d4af37'),
  g('punto-banco', 'Punto Banco', 'table', 'baccarat', TABLE, 72, '🂡', '#12305a', '#4f8cff'),

  // Vidéo poker
  g('jacks-or-better', 'Jacks or Better', 'poker', 'videopoker', TABLE, 82, '🃏', '#12305a', '#4f8cff'),
  g('tens-or-better', 'Tens or Better', 'poker', 'videopoker', TABLE, 74, '♠️', '#2a2a2a', '#9a9a9a'),

  // Live casino (croupier simulé)
  g('live-roulette', 'Live Roulette', 'live', 'roulette', LIVE, 90, '🎡', '#3a0a0a', '#e5484d', { isNew: true }),
  g('speed-roulette', 'Speed Roulette', 'live', 'roulette', LIVE, 86, '⚡', '#1a1a4a', '#7b5cff'),
  g('vip-roulette', 'VIP Roulette', 'live', 'roulette', LIVE, 82, '👑', '#3a2a0a', '#e8a33d'),
  g('live-baccarat', 'Live Baccarat', 'live', 'baccarat', LIVE, 80, '🎴', '#0a3a22', '#08af72'),
  g('speed-baccarat', 'Speed Baccarat', 'live', 'baccarat', LIVE, 76, '💨', '#4a0f4a', '#ff7ad9'),

  // Virtuels
  g('virtual-football', 'Virtual Football', 'virtual', 'vfootball', VIRTUAL, 89, '⚽', '#0f3a1a', '#3fbf5f', { isNew: true }),
  g('virtual-horses', 'Virtual Horses', 'virtual', 'vrace', VIRTUAL, 80, '🏇', '#3a2a0a', '#c08a3d'),
  g('virtual-greyhounds', 'Virtual Greyhounds', 'virtual', 'vrace', VIRTUAL, 70, '🐕', '#2a2a3a', '#8a8ab5'),

  // Autres
  g('dice', 'Dice', 'other', 'dice', ORIGINALS, 84, '🎲', '#0a2a5a', '#5a9aff'),
  g('keno', 'Keno', 'other', 'keno', ORIGINALS, 76, '🔢', '#5a3a0a', '#ffb35a'),
];

const BY_ID = new Map(DEMO_GAMES.map((x) => [x.id, x]));

// Insère les jeux démo manquants (n'écrase jamais les réglages faits dans le superadmin)
async function seedDemoGames(query) {
  let inserted = 0;
  for (const [i, x] of DEMO_GAMES.entries()) {
    const res = await query(
      `INSERT IGNORE INTO casino_games
         (provider, external_id, studio, name, category, sym, color1, color2, is_new, is_top, popularity, sort_order)
       VALUES ('demo', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [x.id, x.studio, x.name, x.category, x.sym, x.color1, x.color2, x.isNew ? 1 : 0, x.isTop ? 1 : 0, x.popularity, i]
    );
    inserted += res.affectedRows || 0;
  }
  return inserted;
}

module.exports = { DEMO_GAMES, demoGame: (id) => BY_ID.get(id), seedDemoGames };
