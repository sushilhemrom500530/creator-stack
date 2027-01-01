export interface WhatsAppMessageResponse {
  messaging_product: string;
  contacts?: Array<{ input: string; wa_id: string }>;
  messages: Array<{ id: string }>;
}

export interface WhatsAppTemplateComponent {
  type: string; // HEADER | BODY | FOOTER | BUTTONS | CAROUSEL ...
  format?: string; // TEXT | IMAGE | VIDEO | DOCUMENT | LOCATION
  text?: string;
  buttons?: Array<{ type: string; text: string; url?: string; phone_number?: string }>;
}

export interface WhatsAppTemplate {
  id: string;
  name: string;
  status: string;
  category: string;
  language: string;
  /** NAMED templates use {{first_name}} placeholders, the others {{1}}. */
  parameter_format?: string;
  components?: WhatsAppTemplateComponent[];
}

export interface WhatsAppPhoneNumber {
  id: string;
  verified_name?: string;
  display_phone_number: string;
  quality_rating?: string;
}

/** A template prepared for the "send a template" screen. */
export interface TemplateOption {
  name: string;
  language: string;
  category: string;
  header: string;
  body: string;
  footer: string;
  buttons: string[];
  headerVariables: string[];
  bodyVariables: string[];
  /** Why it cannot be sent from here, when that is the case. */
  unsupported?: string;
}

interface WhatsAppFile { id: string; mime_type?: string; caption?: string; filename?: string }

export interface WhatsAppIncomingMessage {
  /** Missing when the person hides their phone number. */
  from?: string;
  from_user_id?: string;
  id: string;
  timestamp: string;
  type: string;
  text?: { body: string };
  image?: WhatsAppFile;
  video?: WhatsAppFile;
  audio?: WhatsAppFile;
  document?: WhatsAppFile;
  sticker?: WhatsAppFile;
  button?: { text?: string; payload?: string };
  interactive?: { type: string; button_reply?: { title: string }; list_reply?: { title: string } };
  location?: { latitude: number; longitude: number; name?: string; address?: string };
  contacts?: Array<{ name?: { formatted_name?: string }; phones?: Array<{ phone?: string }> }>;
}

export interface WhatsAppWebhookStatus {
  id: string;
  status: string; // sent | delivered | read | failed
  timestamp: string;
  recipient_id?: string;
  errors?: Array<{ code: number; title?: string; message?: string }>;
}

export interface WhatsAppWebhookValue {
  metadata?: { display_phone_number: string; phone_number_id: string };
  contacts?: Array<{ profile?: { name?: string }; wa_id?: string; user_id?: string }>;
  messages?: WhatsAppIncomingMessage[];
  statuses?: WhatsAppWebhookStatus[];
}

export interface WhatsAppWebhookPayload {
  object: string;
  entry?: Array<{ id: string; changes?: Array<{ field: string; value: WhatsAppWebhookValue }> }>;
}
