import { BadRequestException, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** `1` (one proxy) unless TRUST_PROXY says otherwise; `0` when the API is reached directly. */
export const trustedProxies = (value = process.env.TRUST_PROXY): number => {
  const hops = Number(value?.trim() || 1);
  return Number.isInteger(hops) && hops >= 0 ? hops : 1;
};

/**
 * Browsers always name the page a changing request comes from. Refusing unknown pages stops other sites
 * from acting for a visitor, including with plain HTML forms, which CORS alone does not block.
 * Servers such as Meta and Stripe send no Origin and prove themselves with a signature.
 */
export function rejectForeignOrigins(allowed: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const { origin } = req.headers;
    if (!origin || SAFE_METHODS.has(req.method) || allowed.includes(origin)) return next();
    res.status(403).json({ success: false, statusCode: 403, message: 'Request origin is not allowed.' });
  };
}

export function applyHttpSecurity(app: NestExpressApplication, { origins, cookieSecret }: { origins: string[]; cookieSecret?: string }) {
  // Without this every visitor shares the proxy's address and rate limit; with too many hops the address can be faked.
  app.set('trust proxy', trustedProxies());
  app.use(helmet({
    // The API answers with JSON; only the documentation page needs its own styles, fonts and script.
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] },
    },
    crossOriginEmbedderPolicy: false,
    hsts: { maxAge: 31536000, includeSubDomains: true },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
  }));
  app.use((_req: Request, res: Response, next: NextFunction) => {
    // Answers are personal: no browser, proxy or CDN may keep them unless a route says so.
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(cookieParser(cookieSecret));
  app.enableCors({ origin: origins, methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS', credentials: true });
  app.use(rejectForeignOrigins(origins));
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true,
    transform: true,
    transformOptions: { enableImplicitConversion: true },
    exceptionFactory: (errors) => new BadRequestException({
      message: 'Validation failed.',
      errors: errors.map((err) => ({ field: err.property, message: (!err.constraints?.isMongoId && Object.values(err.constraints || {})[0]) || `${err.property} is invalid` })),
    }),
  }));
}
