import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import {
  ThreadsUser,
  ThreadsContainerResponse,
  ThreadsContainerStatus,
  ThreadsPublishResponse,
  ThreadsInsightsResponse,
} from './threads.types';

import { CountryCount, readCountries } from '../shared/demographics';

@Injectable()
export class ThreadsClient {
  private readonly logger = new Logger(ThreadsClient.name);
  private readonly baseUrl = 'https://graph.threads.net/v1.0';

  /**
   * Fetches the authenticated Threads user profile.
   */
  async getUserProfile(accessToken: string): Promise<ThreadsUser> {
    const fields = 'id,username,name,threads_profile_picture_url,threads_biography';
    const url = `${this.baseUrl}/me?fields=${fields}&access_token=${accessToken}`;

    const response = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(30_000) });
    const data = await response.json();

    if (!response.ok || data.error) {
      this.logger.error(`Threads getUserProfile failed: ${JSON.stringify(data.error || data)}`);
      throw new BadRequestException(data.error?.message || 'Failed to fetch Threads profile.');
    }

    return data as ThreadsUser;
  }

  /** Step 1: prepares a text, photo, video, carousel item, carousel or reply. */
  async createContainer(threadsUserId: string, accessToken: string, fields: Record<string, string>): Promise<ThreadsContainerResponse> {
    const response = await fetch(`${this.baseUrl}/${threadsUserId}/threads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...fields, access_token: accessToken }).toString(),
      signal: AbortSignal.timeout(60_000),
    });
    const data = await response.json();

    if (!response.ok || data.error) {
      this.logger.error(`Threads container creation failed: ${JSON.stringify(data.error || data)}`);
      throw new BadRequestException(data.error?.error_user_msg || data.error?.message || 'Threads could not prepare this post.');
    }
    return data as ThreadsContainerResponse;
  }

  /** Public address of a published post. Best effort: the post is already live when this is asked. */
  async getPermalink(mediaId: string, accessToken: string): Promise<string | undefined> {
    try {
      const params = new URLSearchParams({ fields: 'permalink', access_token: accessToken });
      const response = await fetch(`${this.baseUrl}/${mediaId}?${params}`, { signal: AbortSignal.timeout(10_000) });
      const data = await response.json();
      return response.ok && typeof data.permalink === 'string' ? data.permalink : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Step 2: Poll container status until FINISHED or ERROR.
   */
  async pollContainerStatus(
    containerId: string,
    accessToken: string,
    maxAttempts = 40,
    delayMs = 3000,
  ): Promise<boolean> {
    const url = `${this.baseUrl}/${containerId}?fields=id,status,error_message&access_token=${accessToken}`;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const response = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(30_000) });
      const data: ThreadsContainerStatus = await response.json();

      if ((data as any).error) {
        throw new BadRequestException((data as any).error?.message || 'Error checking Threads container status.');
      }

      if (data.status === 'FINISHED') {
        return true;
      }

      if (data.status === 'ERROR' || data.status === 'EXPIRED') {
        throw new BadRequestException(`Threads media processing failed: ${data.error_message || data.status}`);
      }

      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    throw new BadRequestException('Threads media container processing timed out.');
  }

  /**
   * Step 3: Publish the ready Media Container.
   */
  async publishContainer(
    threadsUserId: string,
    accessToken: string,
    creationId: string,
  ): Promise<ThreadsPublishResponse> {
    const url = `${this.baseUrl}/${threadsUserId}/threads_publish`;
    const params = new URLSearchParams({
      creation_id: creationId,
      access_token: accessToken,
    });

    const response = await fetch(`${url}?${params.toString()}`, { method: 'POST', signal: AbortSignal.timeout(30_000) });
    const data = await response.json();

    if (!response.ok || data.error) {
      this.logger.error(`Threads Publish execution failed: ${JSON.stringify(data.error || data)}`);
      throw new BadRequestException(data.error?.message || 'Failed to publish Thread.');
    }

    return data as ThreadsPublishResponse;
  }

  /**
   * Fetches Threads Account Insights & Metrics.
   */
  async getFollowerCount(threadsUserId: string, accessToken: string): Promise<number | null> {
    const url = new URL(`${this.baseUrl}/${threadsUserId}/threads_insights`);
    url.searchParams.set('metric', 'followers_count');
    url.searchParams.set('access_token', accessToken);
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    const data = await response.json();
    if (!response.ok || data.error) return null;
    const row = data.data?.find((metric: { name: string }) => metric.name === 'followers_count');
    // Followers are a current total, never the sum of daily samples.
    const value = row?.total_value?.value ?? row?.values?.at(-1)?.value;
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }

  /** Likes, replies, reposts, quotes and shares together; null when Threads returns no likes. */
  async getMediaEngagement(mediaId: string, accessToken: string): Promise<number | null> {
    const url = `${this.baseUrl}/${mediaId}/insights?metric=likes,replies,reposts,quotes,shares&access_token=${encodeURIComponent(accessToken)}`;
    const body = await (await fetch(url, { signal: AbortSignal.timeout(30_000) })).json();
    const rows: Array<{ name: string; values?: Array<{ value: number }> }> = Array.isArray(body.data) ? body.data : [];
    if (!rows.some((row) => row.name === 'likes' && typeof row.values?.[0]?.value === 'number')) return null;
    return rows.reduce((sum, row) => sum + (row.values?.[0]?.value || 0), 0);
  }

  async getFollowerCountries(threadsUserId: string, accessToken: string): Promise<CountryCount[]> {
    const url = `${this.baseUrl}/${threadsUserId}/threads_insights?metric=follower_demographics&breakdown=country&access_token=${encodeURIComponent(accessToken)}`;
    return readCountries(await (await fetch(url, { signal: AbortSignal.timeout(30_000) })).json());
  }

  async getUserInsights(
    threadsUserId: string,
    accessToken: string,
    since?: number,
    until?: number,
  ): Promise<ThreadsInsightsResponse> {
    const metrics = 'views,likes,replies,reposts,quotes';
    let url = `${this.baseUrl}/${threadsUserId}/threads_insights?metric=${metrics}&access_token=${accessToken}`;

    if (since) url += `&since=${since}`;
    if (until) url += `&until=${until}`;

    const response = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(30_000) });
    const data = await response.json();

    if (!response.ok || data.error) {
      this.logger.warn('Threads insights unavailable for this connection.');
      return { data: [] };
    }

    return data as ThreadsInsightsResponse;
  }
}
