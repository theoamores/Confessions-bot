import { createVault } from '../core/crypto.ts';
import { openDatabase } from '../core/db.ts';
import { readKey, requireEnv } from '../core/env.ts';
import { createLogSender } from '../core/log-sender.ts';
import { createApp } from './app.ts';
import { createDiscordApi } from './discord-api.ts';

const token = requireEnv('DISCORD_TOKEN');
const clientId = requireEnv('DISCORD_CLIENT_ID');
const baseUrl = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const db = openDatabase(process.env.DATABASE_PATH || './data/murmure.db');
const vault = createVault(readKey());
const api = createDiscordApi({ token, clientId, clientSecret: requireEnv('DISCORD_CLIENT_SECRET'), redirectUri: `${baseUrl}/callback` });
const port = Number(process.env.PORT || 3000);
createApp({ db, vault, api, sendLog: createLogSender({ db, vault, token }), baseUrl, clientId, developerIds: (process.env.DEVELOPER_IDS ?? '').split(/[\s,]+/).filter(Boolean) }).listen(port, (error?: Error & { code?: string }) => {
  if (!error) return console.log(`Dashboard Murmure : ${baseUrl}`);
  console.error(error.code === 'EADDRINUSE' ? `Le port ${port} est déjà utilisé. Murmure tourne peut-être déjà.` : `Dashboard non lancé : ${error.code ?? error.name}`);
  process.exit(1);
});
