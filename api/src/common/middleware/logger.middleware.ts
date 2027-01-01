import { Injectable, NestMiddleware, Logger } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { pathOnly } from '../utils/request-path.util';

@Injectable()
export class LoggerMiddleware implements NestMiddleware {
  private logger = new Logger('HTTP');

  use(req: Request, res: Response, next: NextFunction): void {
    const { ip, method } = req;
    // Query strings can hold sign-in codes and verification tokens.
    const path = pathOnly(req.originalUrl);
    const userAgent = req.get('user-agent') || '';

    res.on('finish', () => {
      const { statusCode } = res;
      this.logger.log(
        `${method} ${path} ${statusCode} - ${userAgent} ${ip}`,
      );
    });

    next();
  }
}
