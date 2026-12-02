import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Notification, NotificationDocument } from './schemas/notification.schema';

export type NotificationStreamEvent = { type: 'ready' | 'change' | 'retry' };
type Listener = (event: NotificationStreamEvent) => void;

/** One database change stream per API process, shared by authenticated SSE connections. */
@Injectable()
export class NotificationEventsService implements OnModuleDestroy {
  private readonly logger = new Logger(NotificationEventsService.name);
  private readonly listeners = new Map<string, Set<Listener>>();
  private stream?: ReturnType<Model<NotificationDocument>['collection']['watch']>;
  private task?: Promise<void>;
  private restart?: NodeJS.Timeout;
  private ready = false;
  private destroyed = false;

  constructor(@InjectModel(Notification.name) private readonly model: Model<NotificationDocument>) {}

  subscribe(userId: string, listener: Listener): () => void {
    const subscribers = this.listeners.get(userId) || new Set<Listener>();
    subscribers.add(listener);
    this.listeners.set(userId, subscribers);
    if (this.ready) listener({ type: 'ready' });
    this.start();
    return () => {
      subscribers.delete(listener);
      if (!subscribers.size) this.listeners.delete(userId);
      if (!this.listeners.size) {
        this.ready = false;
        if (this.restart) clearTimeout(this.restart);
        const current = this.stream;
        this.stream = undefined;
        void current?.close().catch(() => undefined);
      }
    };
  }

  private broadcast(event: NotificationStreamEvent): void {
    for (const subscribers of this.listeners.values()) for (const listener of [...subscribers]) listener(event);
  }

  private start(): void {
    if (this.task || this.destroyed || !this.listeners.size) return;
    this.task = this.consume().catch((error: Error) => {
      this.logger.warn(`Notification stream unavailable (${error.name}); clients will reconnect.`);
      this.broadcast({ type: 'retry' });
    }).finally(() => {
      this.task = undefined;
      if (!this.destroyed && this.listeners.size) this.restart = setTimeout(() => this.start(), 1000);
    });
  }

  private async consume(): Promise<void> {
    const current = this.model.collection.watch([
      { $match: { operationType: { $in: ['insert', 'update', 'replace', 'delete'] } } },
    ], { fullDocument: 'updateLookup', maxAwaitTimeMS: 1000 });
    this.stream = current;
    try {
      while (!this.destroyed && this.listeners.size && this.stream === current) {
        const change = await current.tryNext();
        if (this.stream !== current) break;
        // tryNext opens the cursor before readiness; the client then reloads its snapshot.
        if (!this.ready) {
          this.ready = true;
          this.broadcast({ type: 'ready' });
        }
        if (change) {
          if ('fullDocument' in change && change.fullDocument?.userId) {
            const userId = change.fullDocument.userId.toString();
            for (const listener of this.listeners.get(userId) || []) listener({ type: 'change' });
          } else if (change.operationType === 'delete') {
            // Administrative hard deletes lack a recipient. Only request a fresh authenticated snapshot.
            this.broadcast({ type: 'change' });
          }
        }
        if (current.closed) throw new Error('Notification change stream closed');
      }
    } catch (error) {
      if (this.stream === current && !this.destroyed && this.listeners.size) {
        this.logger.warn(`Notification stream interrupted (${(error as Error).name}); clients will reconnect.`);
        this.broadcast({ type: 'retry' });
      }
    } finally {
      this.ready = false;
      if (this.stream === current) this.stream = undefined;
      await current.close().catch(() => undefined);
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.destroyed = true;
    if (this.restart) clearTimeout(this.restart);
    this.broadcast({ type: 'retry' });
    this.listeners.clear();
    await this.stream?.close().catch(() => undefined);
    await this.task;
  }
}
