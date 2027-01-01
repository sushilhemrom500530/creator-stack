import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RateCounter, RateCounterSchema, RateLimitService } from './rate-limit/rate-limit.service';

@Global()
@Module({
  imports: [MongooseModule.forFeature([{ name: RateCounter.name, schema: RateCounterSchema }])],
  providers: [RateLimitService],
  exports: [RateLimitService],
})
export class CommonModule {}
