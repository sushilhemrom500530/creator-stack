import { Global, Module, OnModuleInit } from '@nestjs/common';
import { SocialProviderFactory } from './social-provider.factory';
import { FacebookOAuth, FacebookClient, FacebookProvider } from './facebook';
import { InstagramOAuth, InstagramClient, InstagramProvider } from './instagram';
import { LinkedInProvider } from './linkedin/linkedin.provider';
import { XProvider } from './x/x.provider';
import { YouTubeProvider } from './youtube/youtube.provider';
import { TikTokProvider } from './tiktok/tiktok.provider';
import { PinterestProvider } from './pinterest/pinterest.provider';
import { ThreadsOAuth, ThreadsClient, ThreadsProvider } from './threads';

@Global()
@Module({
  providers: [
    SocialProviderFactory,
    // Facebook
    FacebookOAuth,
    FacebookClient,
    FacebookProvider,
    // Instagram
    InstagramOAuth,
    InstagramClient,
    InstagramProvider,
    // Threads
    ThreadsOAuth,
    ThreadsClient,
    ThreadsProvider,
    LinkedInProvider,
    XProvider,
    YouTubeProvider,
    TikTokProvider,
    PinterestProvider,
  ],
  exports: [
    SocialProviderFactory,
    FacebookOAuth,
    FacebookClient,
    FacebookProvider,
    InstagramOAuth,
    InstagramClient,
    InstagramProvider,
    ThreadsOAuth,
    ThreadsClient,
    ThreadsProvider,
    LinkedInProvider,
    XProvider,
    YouTubeProvider,
    TikTokProvider,
    PinterestProvider,
  ],
})
export class SocialProvidersModule implements OnModuleInit {
  constructor(
    private readonly providerFactory: SocialProviderFactory,
    private readonly facebookProvider: FacebookProvider,
    private readonly instagramProvider: InstagramProvider,
    private readonly threadsProvider: ThreadsProvider,
    private readonly linkedinProvider: LinkedInProvider,
    private readonly xProvider: XProvider,
    private readonly youtubeProvider: YouTubeProvider,
    private readonly tiktokProvider: TikTokProvider,
    private readonly pinterestProvider: PinterestProvider,
  ) {}

  onModuleInit() {
    this.providerFactory.registerProvider(this.facebookProvider);
    this.providerFactory.registerProvider(this.instagramProvider);
    this.providerFactory.registerProvider(this.threadsProvider);
    this.providerFactory.registerProvider(this.linkedinProvider);
    this.providerFactory.registerProvider(this.xProvider);
    this.providerFactory.registerProvider(this.youtubeProvider);
    this.providerFactory.registerProvider(this.tiktokProvider);
    this.providerFactory.registerProvider(this.pinterestProvider);
  }
}
