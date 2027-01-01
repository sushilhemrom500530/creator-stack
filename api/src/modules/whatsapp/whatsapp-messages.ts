import type { MessageAttachment } from '../inbox/schemas/message.schema';
import type { TemplateOption, WhatsAppIncomingMessage, WhatsAppTemplate } from './whatsapp.types';

const FILE_TYPES = ['image', 'video', 'audio', 'document', 'sticker'] as const;
/** Changes to earlier messages or system notices rather than something the person wrote. */
const IGNORED = new Set(['reaction', 'system', 'ephemeral']);

/** What someone sent, as text and files. Null when there is nothing to show in the conversation. */
export function readIncoming(message: WhatsAppIncomingMessage): { text: string; attachments: MessageAttachment[] } | null {
  if (IGNORED.has(message.type)) return null;
  for (const type of FILE_TYPES) {
    const file = message.type === type ? message[type] : undefined;
    if (file?.id) {
      return { text: file.caption || '', attachments: [{ type: type === 'document' ? 'file' : type, mediaId: file.id, mimeType: file.mime_type, name: file.filename }] };
    }
  }
  let text = message.text?.body || message.button?.text || message.interactive?.button_reply?.title || message.interactive?.list_reply?.title || '';
  if (message.location) {
    const { latitude, longitude, name, address } = message.location;
    text = [name, address, `https://www.google.com/maps?q=${Number(latitude)},${Number(longitude)}`].filter(Boolean).join('\n');
  }
  if (message.contacts?.length) {
    text = message.contacts.map((c) => [c.name?.formatted_name || 'Contact', c.phones?.[0]?.phone].filter(Boolean).join(': ')).join('\n');
  }
  // Anything else is kept without content, so the team knows to open WhatsApp.
  return { text, attachments: [] };
}

const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;
const placeholders = (text: string) => [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]))];

export function toTemplateOption(template: WhatsAppTemplate): TemplateOption {
  const find = (type: string) => template.components?.find((c) => c.type?.toUpperCase() === type);
  const header = find('HEADER');
  const buttons = find('BUTTONS')?.buttons || [];
  const body = find('BODY')?.text || '';
  const headerText = header?.text || '';
  const known = ['HEADER', 'BODY', 'FOOTER', 'BUTTONS'];
  let unsupported: string | undefined;
  if (header?.format && header.format.toUpperCase() !== 'TEXT') unsupported = 'This template needs a photo, video or document.';
  else if (template.category?.toUpperCase() === 'AUTHENTICATION') unsupported = 'Login code templates are sent by your own systems.';
  else if (buttons.some((b) => b.url?.includes('{{')) || template.components?.some((c) => !known.includes(c.type?.toUpperCase()))) unsupported = 'This template uses a layout that is not supported here yet.';
  return {
    name: template.name, language: template.language, category: template.category,
    header: headerText, body, footer: find('FOOTER')?.text || '', buttons: buttons.map((b) => b.text),
    headerVariables: placeholders(headerText), bodyVariables: placeholders(body), unsupported,
  };
}

const fill = (text: string, names: string[], values: string[]) => text.replace(PLACEHOLDER, (_, name) => values[names.indexOf(name)] ?? '');

/** The text the person will read, kept in our copy of the conversation. */
export const renderTemplate = (t: TemplateOption, header: string[], body: string[]): string =>
  [fill(t.header, t.headerVariables, header), fill(t.body, t.bodyVariables, body), t.footer].filter(Boolean).join('\n\n');

/** Values in the shape WhatsApp expects. Named placeholders also carry their name. */
export function templateComponents(t: TemplateOption, header: string[], body: string[]): unknown[] {
  const part = (type: string, names: string[], values: string[]) => names.length
    ? [{ type, parameters: names.map((name, i) => ({ type: 'text', text: values[i], ...(/^\d+$/.test(name) ? {} : { parameter_name: name }) })) }]
    : [];
  return [...part('header', t.headerVariables, header), ...part('body', t.bodyVariables, body)];
}
