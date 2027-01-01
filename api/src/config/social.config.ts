import { registerAs } from '@nestjs/config';

const callback = (platform: string, configured?: string) =>
  configured || `http://localhost:${process.env.PORT || 5000}/api/v1/social-accounts/oauth/${platform}/callback`;

/**
 * Comments and Instagram messages need permissions that must first be added to the Meta app.
 * Meta refuses the whole login when an app asks for one it does not have, so they are opt-in.
 */
const inboxPermissions = (...scopes: string[]) => (process.env.META_INBOX_PERMISSIONS === 'true' ? scopes : []);

export const socialConfig = registerAs('social', () => ({
  encryptionKey: process.env.ENCRYPTION_KEY || process.env.TOKEN_ENCRYPTION_KEY || process.env.JWT_SECRET,

  meta: {
    webhookVerifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN,
    appId: process.env.META_APP_ID || process.env.FACEBOOK_CLIENT_ID,
    appSecret: process.env.META_APP_SECRET || process.env.FACEBOOK_CLIENT_SECRET,
    callbackUrl: process.env.FACEBOOK_REDIRECT_URI || process.env.META_CALLBACK_URL || 'http://localhost:8080/api/v1/social-accounts/oauth/facebook/callback',
    instagramCallbackUrl: process.env.INSTAGRAM_REDIRECT_URI || 'http://localhost:8080/api/v1/social-accounts/oauth/instagram/callback',
    threadsAppId: process.env.THREADS_CLIENT_ID || process.env.THREAD_APP_ID || process.env.META_APP_ID,
    threadsAppSecret: process.env.THREADS_CLIENT_SECRET || process.env.THREAD_APP_SECRET || process.env.META_APP_SECRET,
    threadsCallbackUrl: process.env.THREADS_REDIRECT_URI || 'http://localhost:8080/api/v1/social-accounts/oauth/threads/callback',
    graphVersion: process.env.META_GRAPH_VERSION || 'v21.0',
    inboxPermissions: process.env.META_INBOX_PERMISSIONS === 'true',
    // Optional Facebook Login for Business configuration id (its permissions are defined in the Meta app).
    facebookConfigId: process.env.META_FACEBOOK_CONFIG_ID,
    graphApiUrl: `https://graph.facebook.com/${process.env.META_GRAPH_VERSION || 'v21.0'}`,
    scopes: {
      facebook: process.env.META_FACEBOOK_SCOPES
        ? process.env.META_FACEBOOK_SCOPES.split(',').map((s) => s.trim())
        : [
          'public_profile',
          'pages_show_list',
          'pages_read_engagement',
          'pages_manage_posts',
          'read_insights',
          'pages_manage_metadata',
          'pages_messaging',
          ...inboxPermissions('pages_read_user_content', 'pages_manage_engagement'),
        ],
      instagram: [
        'instagram_basic',
        'instagram_content_publish',
        'instagram_manage_insights',
        'instagram_manage_comments',
        'pages_show_list',
        'pages_read_engagement',
        ...inboxPermissions('instagram_manage_messages', 'pages_manage_metadata', 'pages_messaging'),
      ],
      threads: [
        'threads_basic',
        'threads_content_publish',
        'threads_read_replies',
        'threads_manage_replies',
        'threads_manage_insights',
      ],
    },
  },

  google: {
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    callbackUrl: process.env.GOOGLE_CALLBACK_URL || 'http://localhost:5000/api/v1/auth/google/callback',
  },

  linkedin: {
    clientId: process.env.LINKEDIN_CLIENT_ID,
    clientSecret: process.env.LINKEDIN_CLIENT_SECRET,
    callbackUrl: callback('linkedin', process.env.LINKEDIN_CALLBACK_URL),
    // Posting as a company page needs LinkedIn's Community Management approval and is not requested:
    // LinkedIn rejects the whole login when an app asks for a permission it does not have.
    scopes: ['openid', 'profile', 'w_member_social'],
  },

  twitter: {
    clientId: process.env.TWITTER_CLIENT_ID,
    clientSecret: process.env.TWITTER_CLIENT_SECRET,
    callbackUrl: callback('x', process.env.TWITTER_CALLBACK_URL),
    scopes: ['tweet.read', 'tweet.write', 'users.read', 'media.write', 'offline.access'],
  },

  youtube: {
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    callbackUrl: callback('youtube', process.env.YOUTUBE_CALLBACK_URL),
    scopes: ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'],
  },

  tiktok: {
    clientId: process.env.TIKTOK_CLIENT_KEY,
    clientSecret: process.env.TIKTOK_CLIENT_SECRET,
    callbackUrl: callback('tiktok', process.env.TIKTOK_CALLBACK_URL),
    scopes: ['user.info.basic', 'video.publish'],
  },

  pinterest: {
    clientId: process.env.PINTEREST_APP_ID,
    clientSecret: process.env.PINTEREST_APP_SECRET,
    callbackUrl: callback('pinterest', process.env.PINTEREST_CALLBACK_URL),
    scopes: ['user_accounts:read', 'boards:read', 'boards:write', 'pins:read', 'pins:write'],
  },

  whatsapp: {
    // Numbers and their tokens are connected per workspace, never shared through the server settings.
    webhookVerifyToken: process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
  },

  ai: {
    openaiApiKey: process.env.OPENAI_API_KEY,
    geminiApiKey: process.env.GEMINI_API_KEY,
  },

  storage: {
    cloudinary: {
      cloudName: process.env.CLOUDINARY_CLOUD_NAME,
      apiKey: process.env.CLOUDINARY_API_KEY,
      apiSecret: process.env.CLOUDINARY_API_SECRET,
    },
    s3: {
      bucket: process.env.AWS_S3_BUCKET,
      region: process.env.AWS_REGION,
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
  },
}));
