import { ActivityType, Client, Team, TeamMemberMembershipState, TeamMemberRole, Events, GatewayIntentBits, type Guild } from 'discord.js';
import { createVault } from '../core/crypto.ts';
import { openDatabase } from '../core/db.ts';
import { createEntries } from '../core/entries.ts';
import { readKey, requireEnv } from '../core/env.ts';
import { createLogSender } from '../core/log-sender.ts';
import { createPolls } from '../core/polls.ts';
import { getSettings } from '../core/settings.ts';
import { getState, setState } from '../core/state.ts';
import { aliasCommands, contextCommands, globalCommands } from './commands.ts';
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
/** Propriétaire de l'application Discord, membres de son équipe, ou identifiants de DEVELOPER_IDS. */
const extraDevelopers = (process.env.DEVELOPER_IDS ?? '').split(/[\s,]+/).filter(Boolean);
let owners: { at: number; ids: string[] } | null = null;
async function isDeveloper(userId: string): Promise<boolean> {
  if (extraDevelopers.includes(userId)) return true;
  if (!owners || Date.now() - owners.at > 300_000) {
    const { owner } = await client.application!.fetch();
    const ids = owner instanceof Team ? owner.members.filter((m) => m.membershipState === TeamMemberMembershipState.Accepted && m.role !== TeamMemberRole.ReadOnly).map((m) => m.id) : owner ? [owner.id] : [];
    owners = { at: Date.now(), ids };
  }
  return owners.ids.includes(userId);
}
const handle = createHandler({ isDeveloper, client, db, vault, entries, polls, publisher, sendLog: createLogSender({ db, vault, token }), baseUrl: process.env.BASE_URL || 'http://localhost:3000' });

// Commandes enregistrées serveur par serveur : Discord les affiche aussitôt, contrairement aux globales.
const registered = new Map<string, string>();
let globalsCleared = false;
async function syncCommands(guild: Guild): Promise<boolean> {
  const aliases = aliasCommands(getSettings(db, guild.id));
  const signature = [getState(db).resync, ...aliases.map((c) => c.name)].join();
  if (registered.get(guild.id) === signature) return false;
  await guild.commands.set([...globalCommands(), ...contextCommands(), ...aliases]);
  registered.set(guild.id, signature);
  return true;
}
async function syncAll(): Promise<void> {
  let failed = 0;
  let changed = false;
  for (const guild of client.guilds.cache.values()) {
    try { changed = (await syncCommands(guild)) || changed; } catch (error) { failed++; warn('Commandes non enregistrées')(error); }
  }
  // Les anciennes commandes globales feraient doublon. On ne les retire qu'une fois les nouvelles en place.
  if (!globalsCleared && !failed && client.guilds.cache.size) { await client.application!.commands.set([]); globalsCleared = true; }
  if (changed || failed) setState(db, { commands: { at: Date.now(), guilds: client.guilds.cache.size - failed, failed } });
}
async function closePolls(): Promise<void> {
  for (const id of polls.due()) {
    const entry = entries.get(id)!;
    const final = polls.state(id);
    try {
      const message = await (await textChannel(client, entry.channelId)).messages.fetch(entry.messageId!);
      if (final) await refreshPoll(message, { ...final, closed: true }, localeOf(entry.guildId));
    } catch (error) {
      // Message disparu ou inaccessible : on clôt. Autre panne : nouvel essai au prochain passage.
      if (![10003, 10008, 50001, 50013].includes(Number((error as { code?: unknown }).code))) { warn('Sondage non clos')(error); continue; }
    }
    polls.close(id);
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
  await syncAll().catch(warn('Commandes non enregistrées'));
  await closePolls().catch(warn('Sondage non clos'));
  busy = false;
}

client.once(Events.ClientReady, async (ready) => {
  // Un arrêt en plein envoi ne doit pas laisser d'entrée fantôme.
  db.exec("UPDATE entries SET status = CASE WHEN body_sealed IS NULL THEN 'rejected' ELSE 'pending' END WHERE status = 'publishing'");
  console.log(`Murmure est prêt sur ${ready.guilds.cache.size} serveur(s).`);
  await tick();
  setInterval(() => void tick(), 15_000);
});
client.on(Events.GuildCreate, (guild) => void syncCommands(guild).catch(warn('Commandes non enregistrées')));
client.on(Events.InteractionCreate, (i) => void handle(i));
client.on('error', warn('Connexion Discord'));
// Une erreur isolée ne doit pas arrêter le bot.
process.on('unhandledRejection', warn('Erreur inattendue'));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void client.destroy().finally(() => { db.close(); process.exit(0); }));
await client.login(token);
