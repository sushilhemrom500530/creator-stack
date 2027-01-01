import * as Joi from 'joi';

/** Words from the examples that were once published with this code: a secret containing them is known to everyone. */
const PLACEHOLDER = /super|secret|change|example|creator|your[-_ ]|password|12345/i;

/** In production every secret must be long and random. Locally a readable one is fine. */
const secret = (min: number) => Joi.string().min(min).when('NODE_ENV', {
  is: 'production',
  then: Joi.string().min(32).custom((value: string, helpers) => (PLACEHOLDER.test(value) || new Set(value).size < 12 ? helpers.error('secret.weak') : value)),
}).messages({ 'secret.weak': '{{#label}} is a published example or easy to guess. Create a new one: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"' });

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .default('development'),
  PORT: Joi.number().default(5000),
  APP_NAME: Joi.string().default('Creator Stack API'),
  API_PREFIX: Joi.string().default('api/v1'),

  CORS_ORIGIN: Joi.string().required(),
  FRONTEND_URL: Joi.string().uri().optional().allow(''),

  MONGODB_URI: Joi.string().required(),

  JWT_SECRET: secret(32).required(),
  JWT_EXPIRES_IN: Joi.string().default('15m'),
  JWT_REFRESH_SECRET: secret(32).invalid(Joi.ref('JWT_SECRET')).required(),
  JWT_REFRESH_EXPIRES_IN: Joi.string().default('7d'),

  COOKIE_SECRET: secret(16).required(),
  ENCRYPTION_KEY: secret(16).optional().allow(''),
  ENCRYPTION_KEY_PREVIOUS: Joi.string().optional().allow(''),
  TRUST_PROXY: Joi.number().integer().min(0).max(10).optional().allow(''),
  ENABLE_DOCS: Joi.string().valid('true', 'false', '').optional(),
  UPLOAD_MEMORY_MB: Joi.number().integer().min(100).optional().allow(''),

  REDIS_HOST: Joi.string().default('localhost'),
  REDIS_PORT: Joi.number().default(6379),

  NODE_MAILER_EMAIL: Joi.string().optional().allow(''),
  NODE_MAILER_PASSWORD: Joi.string().optional().allow(''),

  // Social OAuth & Meta APIs (Optional in dev, required in prod social publishing)
  META_APP_ID: Joi.string().optional().allow(''),
  META_APP_SECRET: Joi.string().optional().allow(''),
  META_WEBHOOK_VERIFY_TOKEN: Joi.string().optional().allow(''),
  META_CALLBACK_URL: Joi.string().optional().allow(''),
  META_GRAPH_VERSION: Joi.string().default('v21.0'),
  META_FACEBOOK_SCOPES: Joi.string().optional().allow(''),
  META_FACEBOOK_CONNECTION: Joi.string().valid('profile', 'page').default('profile'),

  GOOGLE_CLIENT_ID: Joi.string().optional().allow(''),
  GOOGLE_CLIENT_SECRET: Joi.string().optional().allow(''),
  GOOGLE_CALLBACK_URL: Joi.string().optional().allow(''),
  FACEBOOK_LOGIN_CALLBACK_URL: Joi.string().optional().allow(''),
  CRON_SECRET: Joi.string().min(16).optional().allow(''),

  LINKEDIN_CLIENT_ID: Joi.string().optional().allow(''),
  LINKEDIN_CLIENT_SECRET: Joi.string().optional().allow(''),
  LINKEDIN_CALLBACK_URL: Joi.string().optional().allow(''),

  TWITTER_CLIENT_ID: Joi.string().optional().allow(''),
  TWITTER_CLIENT_SECRET: Joi.string().optional().allow(''),
  TWITTER_CALLBACK_URL: Joi.string().optional().allow(''),

  LINKEDIN_API_VERSION: Joi.string().optional().allow(''),
  YOUTUBE_CALLBACK_URL: Joi.string().optional().allow(''),
  TIKTOK_CLIENT_KEY: Joi.string().optional().allow(''),
  TIKTOK_CLIENT_SECRET: Joi.string().optional().allow(''),
  TIKTOK_CALLBACK_URL: Joi.string().optional().allow(''),
  PINTEREST_APP_ID: Joi.string().optional().allow(''),
  PINTEREST_APP_SECRET: Joi.string().optional().allow(''),
  PINTEREST_CALLBACK_URL: Joi.string().optional().allow(''),

  META_INBOX_PERMISSIONS: Joi.string().valid('true', 'false', '').optional(),
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: Joi.string().optional().allow(''),

  // AI Providers
  OPENAI_API_KEY: Joi.string().optional().allow(''),
  GEMINI_API_KEY: Joi.string().optional().allow(''),

  GEMINI_MODEL: Joi.string().optional().allow(''),
  OPENAI_MODEL: Joi.string().optional().allow(''),

  // Billing
  STRIPE_SECRET_KEY: Joi.string().optional().allow(''),
  STRIPE_WEBHOOK_SECRET: Joi.string().optional().allow(''),

  // Media & Storage
  MEDIA_STORAGE: Joi.string().valid('cloudinary', 's3').default('cloudinary'),
  AWS_S3_ENDPOINT: Joi.string().uri().optional().allow(''),
  AWS_S3_PUBLIC_URL: Joi.string().uri().optional().allow(''),
  CLOUDINARY_CLOUD_NAME: Joi.string().optional().allow(''),
  CLOUDINARY_API_KEY: Joi.string().optional().allow(''),
  CLOUDINARY_API_SECRET: Joi.string().optional().allow(''),
  AWS_S3_BUCKET: Joi.string().optional().allow(''),
  AWS_REGION: Joi.string().optional().allow(''),
  AWS_ACCESS_KEY_ID: Joi.string().optional().allow(''),
  AWS_SECRET_ACCESS_KEY: Joi.string().optional().allow(''),
});
