import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, EmbedBuilder, StringSelectMenuBuilder, type Client, type GuildTextBasedChannel, type Message } from 'discord.js';
import type { Polls, PollState } from '../core/polls.ts';
import { t } from '../core/texts.ts';
import { emojiOf, mark } from './emojis.ts';
import type { Gateway, OutButton } from './publisher.ts';

const STYLES = { primary: ButtonStyle.Primary, secondary: ButtonStyle.Secondary, success: ButtonStyle.Success, danger: ButtonStyle.Danger };
type Locale = 'fr' | 'en';
type Row = ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>;
export const relative = (ms: number) => `<t:${Math.floor(ms / 1000)}:R>`;

export async function textChannel(client: Client, id: string): Promise<GuildTextBasedChannel> {
  const channel = await client.channels.fetch(id);
  if (!channel?.isTextBased() || channel.isDMBased()) throw new Error('channel');
  return channel;
}

export function pollField(poll: PollState, locale: Locale) {
  const secret = poll.hidden && !poll.closed;
  const total = Math.max(1, poll.counts.reduce((a, b) => a + b, 0));
  const lines = poll.choices.map((choice, i) => {
    if (secret) return `○ ${choice}`;
    const share = Math.round((poll.counts[i]! / total) * 100);
    return `${'▰'.repeat(Math.round(share / 20))}${'▱'.repeat(5 - Math.round(share / 20))} ${choice} · ${poll.counts[i]}`;
  });
  const end = poll.closed ? t(locale, 'poll.closed') : t(locale, secret ? 'poll.hidden' : 'poll.open', { when: relative(poll.closesAt) });
  return { name: t(locale, 'poll.results'), value: [...lines, '', `${t(locale, 'poll.voters', { n: poll.voters })} · ${end}`].join('\n').slice(0, 1024) };
}

const voteRow = (entryId: number, poll: PollState, locale: Locale) => new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
  new StringSelectMenuBuilder().setCustomId(`vote:${entryId}`).setPlaceholder(t(locale, 'poll.pick')).setMinValues(1).setMaxValues(poll.multiple ? poll.choices.length : 1)
    .addOptions(poll.choices.map((label, i) => ({ label, value: String(i) }))));
export const buttonRow = (buttons: OutButton[]) => new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.map((b) => {
  const button = new ButtonBuilder().setCustomId(`open:${b.action}`).setLabel(b.label).setStyle(STYLES[b.style]);
  const emoji = b.icon ? emojiOf(b.action) : undefined;
  return emoji ? button.setEmoji(emoji) : button;
}));
const isSelectRow = (row: Message['components'][number]) => row.type === ComponentType.ActionRow && row.components.some((c) => c.type === ComponentType.StringSelect);

export async function refreshPoll(message: Message, poll: PollState, locale: Locale): Promise<void> {
  const embed = message.embeds[0];
  if (!embed) return;
  await message.edit({
    embeds: [EmbedBuilder.from(embed).setFields(pollField(poll, locale))],
    ...(poll.closed && { components: message.components.filter((r) => !isSelectRow(r)) }),
  });
}

export function createGateway(client: Client, polls: Polls, localeOf: (guildId: string) => Locale): Gateway {
  return {
    async send(channelId, out) {
      const channel = await textChannel(client, channelId);
      const locale = localeOf(channel.guildId);
      const poll = out.poll ? polls.state(out.entryId) : null;
      const embed = new EmbedBuilder().setTitle(`${out.icon ? mark(out.icon) : ''} ${out.title}`.trim()).setColor(out.color);
      if (out.dated) embed.setTimestamp();
      if (out.image) embed.setImage(out.image);
      if (out.text) embed.setDescription(out.text);
      if (out.footer) embed.setFooter({ text: out.footer });
      if (poll) embed.addFields(pollField(poll, locale));
      const rows: Row[] = [...(poll ? [voteRow(out.entryId, poll, locale)] : []), ...(out.buttons.length ? [buttonRow(out.buttons)] : [])];
      const message = await channel.send({ embeds: [embed], components: rows, files: out.files.map((f) => ({ attachment: f.url, name: f.name })), allowedMentions: { parse: [] } });
      return message.id;
    },
    async setButtons(channelId, messageId, buttons) {
      const message = await (await textChannel(client, channelId)).messages.fetch(messageId);
      await message.edit({ components: [...message.components.filter(isSelectRow), ...(buttons.length ? [buttonRow(buttons)] : [])] });
    },
    async openThread(channelId, messageId, name) {
      const message = await (await textChannel(client, channelId)).messages.fetch(messageId);
      return (message.thread ?? (await message.startThread({ name: name.slice(0, 100) }))).id;
    },
    async remove(channelId, messageId) {
      await (await textChannel(client, channelId)).messages.delete(messageId);
    },
  };
}
