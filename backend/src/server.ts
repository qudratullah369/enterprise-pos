import app from './app.js';
import { env } from './config/env.js';
import { prisma } from './shared/db.js';

const server = app.listen(env.PORT, env.HOST, (err?: Error) => {
  if (err) {
    console.error(`Could not start on port ${env.PORT}: ${err.message}`);
    process.exit(1);
  }
  console.log(`POS server running on http://localhost:${env.PORT} (${env.NODE_ENV})`);
});

function stop() {
  server.close(() => void prisma.$disconnect().finally(() => process.exit(0)));
  server.closeIdleConnections();
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
