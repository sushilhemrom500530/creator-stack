import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { BillingService } from './billing.service';
import { CheckoutDto } from './dto';
import { CurrentUser } from '../../common/decorators';
import { Public } from '../../common/decorators/public.decorator';
import { JwtAuthGuard } from '../auth/guards';

@ApiTags('Billing')
@UseGuards(JwtAuthGuard)
@Controller('billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Public()
  @Get('plans')
  plans() {
    return this.billing.listPublicPlans();
  }

  @Get()
  overview(@CurrentUser('userId') userId: string) {
    return this.billing.overview(userId);
  }

  @Post('checkout')
  @HttpCode(HttpStatus.OK)
  checkout(@CurrentUser('userId') userId: string, @Body() dto: CheckoutDto) {
    return this.billing.checkout(userId, dto);
  }

  @Post('portal')
  @HttpCode(HttpStatus.OK)
  portal(@CurrentUser('userId') userId: string) {
    return this.billing.portal(userId);
  }

  @Public()
  @SkipThrottle()
  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  @ApiExcludeEndpoint()
  webhook(@Req() req: RawBodyRequest<Request>, @Headers('stripe-signature') signature?: string) {
    return this.billing.handleWebhook(req.rawBody, signature);
  }
}
