import { ActivityType, Client, Events, GatewayIntentBits, type Guild } from 'discord.js';
import { createVault } from '../core/crypto.ts';
import { openDatabase } from '../core/db.ts';
import { createEntries } from '../core/entries.ts';
import { readKey, requireEnv } from '../core/env.ts';
import { createLogSender } from '../core/log-sender.ts';
import { createPolls } from '../core/polls.ts';
import { getSettings } from '../core/settings.ts';
import { getState, setState } from '../core/state.ts';
import { aliasCommands, globalCommands } from './commands.ts';
import { createGateway, refreshPoll, textChannel } from './gateway.ts';
import { createHandler } from './interactions.ts';
import { createPublisher } from './publisher.ts';

const token = requireEnv('DISCORD_TOKEN');
const db = openDatabase(process.env.DATABASE_PATH || './data/murmure.db');
const vault = createVault(readKey());
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const entries = createEntries(db, vault);
const polls = createPolls(db);
const localeOf = (guildId: string) => getSettings(db, guildId).locale;
const publisher = createPublisher({ entries, gateway: createGateway(client, polls, localeOf), settings: (g, c) => getSettings(db, g, c), openPoll: (id, poll) => polls.open(id, poll) });
const handle = createHandler({ client, db, vault, entries, polls, publisher, sendLog: createLogSender({ db, vault, token }), baseUrl: process.env.BASE_URL || 'http://localhost:3000' });

const aliases = new Map<string, string>();
async function syncAliases(guild: Guild): Promise<void> {
  const commands = aliasCommands(getSettings(db, guild.id));
  const signature = commands.map((c) => c.name).join();
  if (aliases.get(guild.id) === signature) return;
  await guild.commands.set(commands);
  aliases.set(guild.id, signature);
}
async function closePolls(): Promise<void> {
  for (const id of polls.due()) {
    const entry = entries.get(id)!;
    const final = polls.close(id);
    const message = await (await textChannel(client, entry.channelId)).messages.fetch(entry.messageId!);
    if (final) await refreshPoll(message, final, localeOf(entry.guildId));
  }
}
const warn = (what: string) => (error: unknown) => console.error(what, { code: (error as { code?: unknown } | null)?.code ?? 'inconnu' });
const startedAt = Date.now();
let shown = '';
function syncState(): void {
  const { activity, presence } = getState(db);
  const signature = `${presence}:${activity}`;
  if (signature !== shown) client.user?.setPresence({ status: presence, activities: activity ? [{ name: activity, state: activity, type: ActivityType.Custom }] : [] });
  shown = signature;
  setState(db, { heartbeat: { at: Date.now(), ping: Math.max(0, client.ws.ping), startedAt } });
}
let busy = false;
async function tick(): Promise<void> {
  if (busy) return;
  busy = true;
  try { syncState(); } catch (error) { warn('État non enregistré')(error); }
  for (const guild of client.guilds.cache.values()) await syncAliases(guild).catch(warn('Alias non enregistrés'));
  await closePolls().catch(warn('Sondage non clos'));
  busy = false;
}

client.once(Events.ClientReady, async (ready) => {
  // Un arrêt en plein envoi ne doit pas laisser d'entrée fantôme.
  db.exec("UPDATE entries SET status = CASE WHEN body_sealed IS NULL THEN 'rejected' ELSE 'pending' END WHERE status = 'publishing'");
  await ready.application.commands.set(globalCommands()).catch(warn('Commandes non enregistrées'));
  console.log(`Murmure est prêt sur ${ready.guilds.cache.size} serveur(s).`);
  await tick();
  setInterval(() => void tick(), 15_000);
});
client.on(Events.InteractionCreate, (i) => void handle(i));
client.on('error', warn('Connexion Discord'));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void client.destroy().finally(() => { db.close(); process.exit(0); }));
await client.login(token);
