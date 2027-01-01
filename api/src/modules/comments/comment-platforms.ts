import { createHmac } from 'crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PlatformError, jsonRequest, platformRequest } from '../../providers/social/shared/platform-http';
import { ThreadsClient } from '../../providers/social/threads/threads.client';
import { SocialPlatform } from '../social-accounts/schemas/social-account.schema';

export interface CommentItem {
  id: string;
  author: string;
  text: string;
  createdAt: string;
  likes: number | null;
  hidden: boolean;
  /** Written by the connected account itself. */
  mine: boolean;
  replies: CommentItem[];
}
export interface CommentPage { comments: CommentItem[]; after?: string }
export interface CommentAccount { platform: SocialPlatform; platformAccountId: string; username?: string; token: string }

export const COMMENT_PLATFORMS = [SocialPlatform.FACEBOOK, SocialPlatform.INSTAGRAM, SocialPlatform.THREADS];
const PAGE_SIZE = 25;
const LABELS: Partial<Record<SocialPlatform, string>> = { facebook: 'Facebook', instagram: 'Instagram', threads: 'Threads' };
type Raw = Record<string, any>;
interface RawPage { data?: Raw[]; paging?: { next?: string; cursors?: { after?: string } } }

const sameName = (a?: string, b?: string) => !!a && !!b && a.replace(/^@/, '').toLowerCase() === b.replace(/^@/, '').toLowerCase();

/** Reads and manages comments directly on each platform, so what people see here is always current. */
@Injectable()
export class CommentPlatforms {
  constructor(private readonly config: ConfigService, private readonly threads: ThreadsClient) {}

  private async call<T = Raw>(account: CommentAccount, path: string, body?: unknown, method?: string): Promise<T> {
    const label = LABELS[account.platform]!;
    const base = account.platform === SocialPlatform.THREADS
      ? 'https://graph.threads.net/v1.0'
      : `https://graph.facebook.com/${this.config.get<string>('social.meta.graphVersion') || 'v21.0'}`;
    const secret = this.config.get<string>('social.meta.appSecret');
    // Required by Meta apps that have "Require App Secret" switched on.
    const proof = secret && account.platform !== SocialPlatform.THREADS
      ? `${path.includes('?') ? '&' : '?'}appsecret_proof=${createHmac('sha256', secret).update(account.token).digest('hex')}` : '';
    try {
      return (await platformRequest<T>(label, `${base}/${path}${proof}`, jsonRequest(account.token, body, method))).data;
    } catch (error) {
      if (!(error instanceof PlatformError)) throw error;
      if (error.code === '190') throw new PlatformError(`Your ${label} connection has expired or was removed. Reconnect it to continue.`, { code: error.code, requiresReauth: true });
      if (['10', '200', '283'].includes(error.code || '')) {
        throw new PlatformError(`${label} has not allowed this app to manage comments for this account. Reconnect it and allow access to comments.`, { code: error.code });
      }
      if (error.code === '100') throw new PlatformError(`This is no longer available on ${label}.`, { code: error.code });
      throw error;
    }
  }

  async list(account: CommentAccount, mediaId: string, after?: string): Promise<CommentPage> {
    const params = (fields: string, extra: Record<string, string> = {}) =>
      new URLSearchParams({ fields, limit: String(PAGE_SIZE), ...extra, ...(after ? { after } : {}) }).toString();
    const next = (page: RawPage) => (page.paging?.next ? page.paging.cursors?.after : undefined);

    if (account.platform === SocialPlatform.FACEBOOK) {
      const fields = 'id,message,from,created_time,like_count,is_hidden';
      const page = await this.call<RawPage>(account, `${mediaId}/comments?${params(`${fields},comments.limit(${PAGE_SIZE}){${fields}}`, { order: 'reverse_chronological' })}`);
      const read = (c: Raw): CommentItem => ({
        // Facebook withholds the name of people who have not shared it with the app.
        id: c.id, author: c.from?.name || 'Facebook user', text: c.message || '', createdAt: c.created_time, likes: c.like_count ?? null,
        hidden: c.is_hidden === true, mine: c.from?.id === account.platformAccountId, replies: (c.comments?.data || []).map(read),
      });
      return { comments: (page.data || []).map(read), after: next(page) };
    }

    if (account.platform === SocialPlatform.INSTAGRAM) {
      const fields = 'id,text,username,timestamp,like_count,hidden';
      const page = await this.call<RawPage>(account, `${mediaId}/comments?${params(`${fields},replies.limit(${PAGE_SIZE}){${fields}}`)}`);
      const read = (c: Raw): CommentItem => ({
        id: c.id, author: c.username ? `@${c.username}` : 'Instagram user', text: c.text || '', createdAt: c.timestamp, likes: c.like_count ?? null,
        hidden: c.hidden === true, mine: sameName(c.username, account.username), replies: (c.replies?.data || []).map(read),
      });
      return { comments: (page.data || []).map(read), after: next(page) };
    }

    // Threads returns the whole discussion as one flat list.
    const page = await this.call<RawPage>(account, `${mediaId}/conversation?${params('id,text,username,timestamp,hide_status,replied_to', { reverse: 'true' })}`);
    const items = new Map((page.data || []).map((c) => [c.id as string, {
      parent: c.replied_to?.id as string | undefined,
      item: {
        id: c.id, author: c.username ? `@${c.username}` : 'Threads user', text: c.text || '', createdAt: c.timestamp, likes: null,
        hidden: ['HIDDEN', 'COVERED'].includes(c.hide_status), mine: sameName(c.username, account.username), replies: [],
      } as CommentItem,
    }]));
    const comments: CommentItem[] = [];
    for (const { item, parent } of items.values()) {
      let top = parent ? items.get(parent) : undefined;
      for (let depth = 0; top?.parent && items.has(top.parent) && depth < 50; depth++) top = items.get(top.parent);
      if (top && top.item !== item) top.item.replies.push(item);
      else comments.push(item);
    }
    for (const c of comments) c.replies.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { comments, after: next(page) };
  }

  async reply(account: CommentAccount, commentId: string, text: string): Promise<string> {
    if (account.platform === SocialPlatform.THREADS) {
      const container = await this.threads.createContainer(account.platformAccountId, account.token, { media_type: 'TEXT', text, reply_to_id: commentId });
      await this.threads.pollContainerStatus(container.id, account.token);
      return (await this.threads.publishContainer(account.platformAccountId, account.token, container.id)).id;
    }
    const edge = account.platform === SocialPlatform.FACEBOOK ? 'comments' : 'replies';
    return (await this.call<{ id: string }>(account, `${commentId}/${edge}`, { message: text })).id;
  }

  async setHidden(account: CommentAccount, commentId: string, hidden: boolean): Promise<void> {
    if (account.platform === SocialPlatform.FACEBOOK) await this.call(account, commentId, { is_hidden: hidden });
    else if (account.platform === SocialPlatform.INSTAGRAM) await this.call(account, commentId, { hide: hidden });
    else await this.call(account, `${commentId}/manage_reply`, { hide: hidden });
  }

  async remove(account: CommentAccount, commentId: string): Promise<void> {
    if (account.platform === SocialPlatform.THREADS) throw new PlatformError('Threads does not let apps delete replies. Hide it instead.');
    await this.call(account, commentId, undefined, 'DELETE');
  }
}
