import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  InstagramMediaContainerResponse,
  InstagramContainerStatus,
  InstagramPublishResponse,
  InstagramBusinessAccount,
  InstagramInsightsResponse,
} from './instagram.types';

import { CountryCount, readCountries } from '../shared/demographics';

@Injectable()
export class InstagramClient {
  private readonly logger = new Logger(InstagramClient.name);

  constructor(private readonly configService: ConfigService) {}

  private getGraphApiUrl(): string {
    const version = this.configService.get<string>('social.meta.graphVersion') || 'v21.0';
    return `https://graph.facebook.com/${version}`;
  }

  /**
   * Fetches full profile details for an Instagram Business/Creator account.
   */
  async getAccountDetails(igUserId: string, pageAccessToken: string): Promise<InstagramBusinessAccount> {
    const fields = 'id,username,name,profile_picture_url,followers_count,media_count,biography,website';
    const url = `${this.getGraphApiUrl()}/${igUserId}?fields=${fields}&access_token=${pageAccessToken}`;

    const response = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(30_000) });
    const data = await response.json();

    if (!response.ok || data.error) {
      this.logger.error(`Instagram getAccountDetails failed: ${JSON.stringify(data.error || data)}`);
      throw new BadRequestException(data.error?.message || `Failed to fetch Instagram profile ${igUserId}`);
    }

    return data as InstagramBusinessAccount;
  }

  /** Step 1: prepares a photo, video, carousel item or carousel (see Instagram's content publishing guide for the fields). */
  async createContainer(igUserId: string, pageAccessToken: string, fields: Record<string, string>): Promise<InstagramMediaContainerResponse> {
    const response = await fetch(`${this.getGraphApiUrl()}/${igUserId}/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...fields, access_token: pageAccessToken }).toString(),
      signal: AbortSignal.timeout(60_000),
    });
    const data = await response.json();

    if (!response.ok || data.error) {
      this.logger.error(`Instagram container creation failed: ${JSON.stringify(data.error || data)}`);
      throw new BadRequestException(data.error?.error_user_msg || data.error?.message || 'Instagram could not prepare this post.');
    }
    return data as InstagramMediaContainerResponse;
  }

  /** Public address of a published post. Best effort: the post is already live when this is asked. */
  async getPermalink(mediaId: string, pageAccessToken: string): Promise<string | undefined> {
    try {
      const params = new URLSearchParams({ fields: 'permalink', access_token: pageAccessToken });
      const response = await fetch(`${this.getGraphApiUrl()}/${mediaId}?${params}`, { signal: AbortSignal.timeout(10_000) });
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
    pageAccessToken: string,
    maxAttempts = 40,
    delayMs = 3000,
  ): Promise<boolean> {
    const url = `${this.getGraphApiUrl()}/${containerId}?fields=status_code,status&access_token=${pageAccessToken}`;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const response = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(30_000) });
      const data: InstagramContainerStatus = await response.json();

      if ((data as any).error) {
        throw new BadRequestException((data as any).error?.message || 'Error checking Instagram container status.');
      }

      if (data.status_code === 'FINISHED') {
        return true;
      }

      if (data.status_code === 'ERROR' || data.status_code === 'EXPIRED') {
        throw new BadRequestException(`Instagram media processing failed with status: ${data.status_code}`);
      }

      // Wait before polling again
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    throw new BadRequestException('Instagram media processing timed out. Please try again.');
  }

  /**
   * Step 3: Publish the ready Media Container.
   */
  async publishContainer(
    igUserId: string,
    pageAccessToken: string,
    creationId: string,
  ): Promise<InstagramPublishResponse> {
    const url = `${this.getGraphApiUrl()}/${igUserId}/media_publish`;
    const params = new URLSearchParams({
      creation_id: creationId,
      access_token: pageAccessToken,
    });

    const response = await fetch(`${url}?${params.toString()}`, { method: 'POST', signal: AbortSignal.timeout(30_000) });
    const data = await response.json();

    if (!response.ok || data.error) {
      this.logger.error(`Instagram Media Publish failed: ${JSON.stringify(data.error || data)}`);
      throw new BadRequestException(data.error?.message || 'Failed to publish Instagram media container.');
    }

    return data as InstagramPublishResponse;
  }

  /** Likes plus comments. Null when unknown: Instagram leaves out `like_count` if the owner hides it. */
  async getMediaEngagement(mediaId: string, token: string): Promise<number | null> {
    const url = `${this.getGraphApiUrl()}/${mediaId}?fields=like_count,comments_count&access_token=${encodeURIComponent(token)}`;
    const data = await (await fetch(url, { signal: AbortSignal.timeout(30_000) })).json();
    return typeof data.like_count === 'number' ? data.like_count + (data.comments_count ?? 0) : null;
  }

  async getFollowerCountries(igUserId: string, token: string): Promise<CountryCount[]> {
    const url = `${this.getGraphApiUrl()}/${igUserId}/insights?metric=follower_demographics&period=lifetime&timeframe=this_month&metric_type=total_value&breakdown=country&access_token=${encodeURIComponent(token)}`;
    return readCountries(await (await fetch(url, { signal: AbortSignal.timeout(30_000) })).json());
  }

  /**
   * Fetches Instagram Account Insights & Metrics.
   */
  async getAccountInsights(
    igUserId: string,
    pageAccessToken: string,
    since?: number,
    until?: number,
  ): Promise<InstagramInsightsResponse> {
    const metrics = 'views,reach,total_interactions,likes,comments,shares';
    let url = `${this.getGraphApiUrl()}/${igUserId}/insights?metric=${metrics}&metric_type=total_value&period=day&access_token=${pageAccessToken}`;

    if (since) url += `&since=${since}`;
    if (until) url += `&until=${until}`;

    const response = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(30_000) });
    const data = await response.json();

    if (!response.ok || data.error) {
      this.logger.warn('Instagram insights unavailable for this connection.');
      return { data: [] };
    }

    return data as InstagramInsightsResponse;
  }
}
