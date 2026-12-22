import { FileUploadBuilder, LabelBuilder, ModalBuilder, StringSelectMenuBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import type { EntryKind } from '../core/entries.ts';
import { t } from '../core/texts.ts';

type Locale = 'fr' | 'en';
/** Contenu du formulaire : type, cible (salon ou murmure d'origine) et avertissement affiché. */
export interface FormRef { kind: EntryKind; target: string; identified: boolean }
export const formId = (f: FormRef) => `send:${f.kind}:${f.target}:${f.identified ? 1 : 0}`;
export function readFormId(id: string): FormRef | null {
  const m = /^send:(confession|reply|poll):(\d+):([01])$/.exec(id);
  return m ? { kind: m[1] as EntryKind, target: m[2]!, identified: m[3] === '1' } : null;
}

export function submissionForm(ref: FormRef, locale: Locale, files: boolean): ModalBuilder {
  const modal = new ModalBuilder().setCustomId(formId(ref)).setTitle(t(locale, `form.${ref.kind}`));
  modal.addTextDisplayComponents(new TextDisplayBuilder().setContent(t(locale, ref.identified ? 'notice.identified' : 'notice.anonymous')));
  const poll = ref.kind === 'poll';
  modal.addLabelComponents(new LabelBuilder().setLabel(t(locale, poll ? 'form.question' : 'form.text'))
    .setTextInputComponent(new TextInputBuilder().setCustomId('text').setStyle(TextInputStyle.Paragraph).setMaxLength(poll ? 300 : 2000).setRequired(poll || !files)));
  if (poll) {
    modal.addLabelComponents(
      new LabelBuilder().setLabel(t(locale, 'form.choices')).setTextInputComponent(new TextInputBuilder().setCustomId('choices').setStyle(TextInputStyle.Paragraph).setMaxLength(600)),
      new LabelBuilder().setLabel(t(locale, 'form.hours')).setTextInputComponent(new TextInputBuilder().setCustomId('hours').setStyle(TextInputStyle.Short).setMaxLength(3).setValue('24')),
      new LabelBuilder().setLabel(t(locale, 'form.options')).setStringSelectMenuComponent(new StringSelectMenuBuilder().setCustomId('options').setRequired(false).setMinValues(0).setMaxValues(3)
        .addOptions({ label: t(locale, 'form.multiple'), value: 'multiple' }, { label: t(locale, 'form.hidden'), value: 'hidden' }, { label: t(locale, 'form.sensitive'), value: 'sensitive' })));
  } else {
    if (files) modal.addLabelComponents(new LabelBuilder().setLabel(t(locale, 'form.file')).setFileUploadComponent(new FileUploadBuilder().setCustomId('file').setRequired(false).setMaxValues(1)));
    modal.addLabelComponents(new LabelBuilder().setLabel(t(locale, 'form.options')).setStringSelectMenuComponent(new StringSelectMenuBuilder().setCustomId('options').setRequired(false).setMinValues(0).setMaxValues(1)
      .addOptions({ label: t(locale, 'form.sensitive'), value: 'sensitive' })));
  }
  return modal;
}

export const rejectForm = (entryId: number, locale: Locale) => new ModalBuilder().setCustomId(`refuse:${entryId}`).setTitle(t(locale, 'form.reject'))
  .addLabelComponents(new LabelBuilder().setLabel(t(locale, 'form.reason')).setTextInputComponent(new TextInputBuilder().setCustomId('reason').setStyle(TextInputStyle.Paragraph).setMaxLength(500).setRequired(false)));
