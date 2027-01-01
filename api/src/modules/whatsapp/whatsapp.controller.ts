import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Param, Post, Query, Req, Res, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators';
import { Public } from '../../common/decorators/public.decorator';
import { JwtAuthGuard } from '../auth/guards';
import { ConnectWhatsAppDto, SendTemplateDto } from './dto';
import { WhatsAppService } from './whatsapp.service';
import type { WhatsAppWebhookPayload } from './whatsapp.types';

/** Conversations themselves live in the inbox; this covers what only WhatsApp has. */
@ApiTags('WhatsApp')
@Controller('whatsapp')
export class WhatsAppController {
  constructor(private readonly whatsappService: WhatsAppService) {}

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('connect')
  @ApiOperation({ summary: 'Connect a WhatsApp Business number to a workspace' })
  connect(@CurrentUser('userId') userId: string, @Body() dto: ConnectWhatsAppDto) {
    return this.whatsappService.connect(userId, dto);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('accounts/:accountId/templates')
  @ApiOperation({ summary: 'List approved message templates of a connected number' })
  getTemplates(@Param('accountId') accountId: string, @CurrentUser('userId') userId: string) {
    return this.whatsappService.getTemplates(accountId, userId);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Post('accounts/:accountId/template-messages')
  @ApiOperation({ summary: 'Send an approved template to a conversation or a new phone number' })
  sendTemplate(@Param('accountId') accountId: string, @CurrentUser('userId') userId: string, @Body() dto: SendTemplateDto) {
    return this.whatsappService.sendTemplate(accountId, userId, dto);
  }

  /** Meta compares the answer byte for byte, so it must be the bare challenge. */
  @Public()
  @Get('webhook')
  @ApiOperation({ summary: 'Meta webhook verification' })
  verifyWebhook(@Query('hub.mode') mode: string, @Query('hub.verify_token') token: string, @Query('hub.challenge') challenge: string, @Res() res: Response) {
    return res.status(HttpStatus.OK).type('text/plain').send(this.whatsappService.verifyWebhookChallenge(mode, token, challenge));
  }

  @Public()
  @SkipThrottle()
  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Receives messages and delivery reports from Meta' })
  async handleWebhook(@Body() payload: WhatsAppWebhookPayload, @Req() req: RawBodyRequest<Request>, @Headers('x-hub-signature-256') signature?: string) {
    this.whatsappService.assertWebhookSignature(req.rawBody, signature);
    const { failures } = await this.whatsappService.processWebhookEvent(payload);
    // Meta retries failures. Stored events are idempotent, so never acknowledge lost writes.
    if (failures) throw new ServiceUnavailableException('Some events could not be saved.');
    return { status: 'EVENT_RECEIVED' };
  }
}
