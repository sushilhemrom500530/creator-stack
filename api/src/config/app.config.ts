import { registerAs } from '@nestjs/config';

export const appConfig = registerAs('app', () => ({
  nodeEnv: process.env.NODE_ENV || 'development',
  name: process.env.APP_NAME || 'Creator Stack API',
  port: parseInt(process.env.PORT || '8080', 10),
  frontendUrl: (process.env.FRONTEND_URL || process.env.CORS_ORIGIN?.split(',')[0] || 'http://localhost:3000').trim().replace(/\/+$/, ''),
  apiPrefix: process.env.API_PREFIX || 'api',
}));
