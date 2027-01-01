import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { createHash } from 'crypto';
import { Model } from 'mongoose';

@Schema({ versionKey: false })
export class RateCounter {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ required: true })
  count: number;

  @Prop({ type: Date, required: true, expires: 0 })
  expiresAt: Date;
}
export const RateCounterSchema = SchemaFactory.createForClass(RateCounter);

/**
 * Limits tied to an account, address or workspace instead of an IP, so they also hold when requests come
 * from many places or reach several servers. Names are stored hashed.
 */
@Injectable()
export class RateLimitService {
  constructor(@InjectModel(RateCounter.name) private readonly counters: Model<RateCounter>) {}

  private id(action: string, subject: string) {
    return `${action}:${createHash('sha256').update(subject).digest('hex')}`;
  }

  /** Counts one use and returns how many there were in the current window, including this one. */
  async hit(action: string, subject: string, windowMs: number): Promise<number> {
    const active = { $gt: ['$expiresAt', '$$NOW'] };
    const count = () => this.counters.findOneAndUpdate(
      { _id: this.id(action, subject) },
      [{ $set: {
        count: { $cond: [active, { $add: ['$count', 1] }, 1] },
        expiresAt: { $cond: [active, '$expiresAt', { $add: ['$$NOW', windowMs] }] },
      } }],
      { upsert: true, returnDocument: 'after', updatePipeline: true },
    ).lean();
    // Two first uses at the same moment: one insert loses and simply counts again.
    const counter = await count().catch((error) => { if (error?.code === 11000) return count(); throw error; });
    return counter!.count;
  }

  async assert(action: string, subject: string, limit: number, windowMs: number, message: string): Promise<void> {
    if (await this.hit(action, subject, windowMs) > limit) throw new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);
  }

  async reset(action: string, subject: string): Promise<void> {
    await this.counters.deleteOne({ _id: this.id(action, subject) });
  }
}
