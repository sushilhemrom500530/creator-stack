import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';

export const STRIPE_CLIENT = 'STRIPE_CLIENT';
export type StripeClient = InstanceType<typeof Stripe>;

/** Null when Stripe is not configured, so the rest of the app still runs. */
export const stripeProvider = {
  provide: STRIPE_CLIENT,
  inject: [ConfigService],
  useFactory: (config: ConfigService): StripeClient | null => {
    const key = config.get<string>('STRIPE_SECRET_KEY');
    return key ? new Stripe(key, { maxNetworkRetries: 2, timeout: 20_000 }) : null;
  },
};
