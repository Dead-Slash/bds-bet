const jwt = require('jsonwebtoken');
const env = require('./config/env');

let io = null;

function init(httpServer) {
  const { Server } = require('socket.io');
  io = new Server(httpServer, { cors: { origin: env.clientUrl, credentials: true } });

  io.on('connection', (socket) => {
    // Authentification optionnelle : les visiteurs reçoivent seulement les mises à jour publiques
    const token = socket.handshake.auth && socket.handshake.auth.token;
    if (token) {
      try {
        const payload = jwt.verify(token, env.jwt.accessSecret);
        socket.join(`user:${payload.sub}`);
        if (payload.role === 'superadmin' || payload.role === 'admin') socket.join('staff');
      } catch {
        /* token invalide : connexion publique */
      }
    }
    socket.on('match:subscribe', (matchId) => socket.join(`match:${Number(matchId)}`));
    socket.on('match:unsubscribe', (matchId) => socket.leave(`match:${Number(matchId)}`));
  });
  return io;
}

const emit = (room, event, data) => io && io.to(room).emit(event, data);

module.exports = {
  init,
  emitBalance: (userId, balance) => emit(`user:${userId}`, 'balance:update', { balance }),
  emitBetSettled: (userId, bet) => emit(`user:${userId}`, 'bet:settled', bet),
  // Diffusion globale de la liste des matchs (scores/minute/statut)
  emitMatches: (matches) => io && io.emit('matches:update', matches),
  emitOdds: (matchId, markets) => {
    if (!io) return;
    io.to(`match:${matchId}`).emit('odds:update', { matchId, markets });
    // Résumé pour les listes : 1X2, double chance, plus/moins 2.5
    io.emit('odds:summary', {
      matchId,
      markets: markets.filter((m) => m.type === '1x2' || m.type === 'double_chance' || (m.type === 'over_under' && Number(m.line) === 2.5)),
    });
  },
  // Matchs actuellement suivis par au moins un visiteur (salles « match:ID »)
  watchedMatchIds: () => {
    const ids = new Set();
    if (!io) return ids;
    for (const [room, members] of io.sockets.adapter.rooms) {
      if (room.startsWith('match:') && members.size) ids.add(Number(room.slice(6)));
    }
    return ids;
  },
  // Stats live (widget Live Info) : envoyées aux abonnés du match
  emitStats: (matchId, stats) => emit(`match:${matchId}`, 'stats:update', stats),
};
