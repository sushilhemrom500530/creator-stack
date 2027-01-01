import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { NewsletterSubscriber, NewsletterSubscriberDocument } from './subscriber.schema';

@Injectable()
export class NewsletterService {
  constructor(@InjectModel(NewsletterSubscriber.name) private readonly subscribers: Model<NewsletterSubscriberDocument>) {}

  /** Answers the same for a known address, so nobody can find out who has subscribed. */
  async subscribe(email: string) {
    await this.subscribers.updateOne({ email }, { $setOnInsert: { email } }, { upsert: true }).catch((error) => {
      // Two requests at the same moment: the other one has stored it.
      if (error?.code !== 11000) throw error;
    });
    return { message: 'Thank you for subscribing.' };
  }
}
