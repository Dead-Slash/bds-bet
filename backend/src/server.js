const http = require('http');
const env = require('./config/env');
const app = require('./app');
const realtime = require('./realtime');
const jobs = require('./jobs/cron');

const server = http.createServer(app);
realtime.init(server);

server.listen(env.port, () => {
  console.log(`BDSBET API : http://localhost:${env.port} (fournisseur : ${env.provider})`);
  if (!env.disableJobs) jobs.start();
});
