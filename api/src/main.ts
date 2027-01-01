import { NestFactory } from '@nestjs/core';
import { Logger, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import compression from 'compression';

import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/filters/http-exception.filter';
import { applyHttpSecurity } from './common/http-security';

async function bootstrap() {
  const logger = new Logger('Bootstrap');

  // rawBody: keeps the exact request bytes so Meta webhook signatures (X-Hub-Signature-256) can be verified
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });

  const configService = app.get(ConfigService);
  const nodeEnv = configService.get<string>('app.nodeEnv') || 'development';
  const port = process.env.PORT || configService.get<number>('app.port') || 8080;
  const apiPrefix = (configService.get<string>('app.apiPrefix') || 'api').split('/')[0];

  app.enableShutdownHooks();
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  applyHttpSecurity(app, {
    origins: configService.get<string[]>('cors.origin') || [],
    cookieSecret: configService.get<string>('COOKIE_SECRET'),
  });
  app.use(compression());
  app.setGlobalPrefix(apiPrefix, { exclude: ['/', 'docs', 'health'] });
  app.useGlobalFilters(new GlobalExceptionFilter());

  logger.log(`Initializing application in [${nodeEnv}] mode on port ${port}...`);
  const server = await app.listen(port);
  // Must outlast the load balancer's idle timeout (usually 60s); otherwise a reused connection can be closed mid-request.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  logger.log(`🚀 Server running on: http://localhost:${port}`);
}

void bootstrap();
