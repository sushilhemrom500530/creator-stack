import { Controller, Get, NotFoundException, Res, VERSION_NEUTRAL } from '@nestjs/common';
import type { Response } from 'express';
import { DocsService } from './docs.service';
import { Public } from '../../common/decorators/public.decorator';

@Controller({ path: 'docs', version: VERSION_NEUTRAL })
export class DocsController {
  constructor(private readonly docsService: DocsService) {}

  /** A map of every endpoint is a gift to attackers, so production hides it unless ENABLE_DOCS=true. */
  @Public()
  @Get()
  getDocs(@Res() res: Response) {
    if (process.env.NODE_ENV === 'production' && process.env.ENABLE_DOCS !== 'true') throw new NotFoundException();
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; base-uri 'none'");
    res.type('text/html').send(this.docsService.getDocsHtml());
  }
}
