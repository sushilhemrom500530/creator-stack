import { CallHandler, ExecutionContext, Injectable, NestInterceptor, PayloadTooLargeException, ServiceUnavailableException } from '@nestjs/common';
import type { Request } from 'express';
import { finalize, from, mergeMap } from 'rxjs';
import { MAX_UPLOAD_BYTES } from './uploads.service';

const PER_PERSON = 2;
const MAX_WAITING = 200;
/** Form fields and separators around the file. */
const FORM_OVERHEAD = 1024 * 1024;

interface Waiting { userId: string; bytes: number; start: () => void }

/**
 * Uploads are held in memory until they are stored. This keeps all of them together within a budget
 * (UPLOAD_MEMORY_MB), and lets one person use only a few places. Others wait before their file is read.
 */
@Injectable()
export class UploadSlotsInterceptor implements NestInterceptor {
  private readonly budget = (Number(process.env.UPLOAD_MEMORY_MB) || 250) * 1024 * 1024;
  private used = 0;
  private readonly perPerson = new Map<string, number>();
  private readonly waiting = new Set<Waiting>();

  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest<Request & { user: { userId: string } }>();
    // Without a declared size the largest one is assumed.
    const bytes = Number(request.headers['content-length']) || MAX_UPLOAD_BYTES;
    if (bytes > MAX_UPLOAD_BYTES + FORM_OVERHEAD) throw new PayloadTooLargeException('The file is larger than 100 MB.');
    return from(this.acquire(request.user.userId, bytes, request)).pipe(
      mergeMap((release) => next.handle().pipe(finalize(release))),
    );
  }

  private acquire(userId: string, bytes: number, request: Request): Promise<() => void> {
    if (this.waiting.size >= MAX_WAITING) throw new ServiceUnavailableException('Many files are being uploaded right now. Try again in a minute.');
    return new Promise((resolve, reject) => {
      const entry: Waiting = {
        userId, bytes,
        start: () => {
          request.off('close', leave);
          resolve(() => this.release(userId, bytes));
        },
      };
      const leave = () => {
        this.waiting.delete(entry);
        reject(new ServiceUnavailableException('The upload was cancelled.'));
      };
      request.once('close', leave);
      this.waiting.add(entry);
      this.startNext();
    });
  }

  private release(userId: string, bytes: number) {
    this.used -= bytes;
    const left = (this.perPerson.get(userId) || 1) - 1;
    if (left) this.perPerson.set(userId, left);
    else this.perPerson.delete(userId);
    this.startNext();
  }

  private startNext() {
    for (const entry of this.waiting) {
      const mine = this.perPerson.get(entry.userId) || 0;
      if (mine >= PER_PERSON || (this.used > 0 && this.used + entry.bytes > this.budget)) continue;
      this.waiting.delete(entry);
      this.used += entry.bytes;
      this.perPerson.set(entry.userId, mine + 1);
      entry.start();
    }
  }
}
