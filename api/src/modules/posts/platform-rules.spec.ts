import { SocialPlatform as P } from '../social-accounts/schemas/social-account.schema';
import { platformProblem } from './platform-rules';

const image = 'https://res.cloudinary.com/d/image/upload/a.jpg';
const video = 'https://res.cloudinary.com/d/video/upload/a.mp4';
const youtube = { title: 'T', privacyStatus: 'public', madeForKids: false };

describe('platformProblem', () => {
  it.each([
    [P.X, 'a'.repeat(280), [image, image, image, image], {}],
    [P.LINKEDIN, 'x', [video], {}],
    [P.INSTAGRAM, 'x', [image, video], {}],
    [P.THREADS, 'x', [], {}],
    [P.YOUTUBE, 'x', [video], youtube],
    [P.TIKTOK, 'x', [video], { privacyLevel: 'SELF_ONLY' }],
    [P.PINTEREST, 'x', [image], { boardId: 'b' }],
    [P.FACEBOOK, 'x', Array(10).fill(image), {}],
  ])('accepts a valid %s post', (platform, text, media, options) => expect(platformProblem(platform, text, media, options)).toBeNull());

  it.each([
    [P.X, 'a'.repeat(281), [], {}, 'too long for X'],
    [P.X, 'x', Array(5).fill(image), {}, 'up to 4'],
    [P.X, 'x', [image, video], {}, 'not both'],
    [P.LINKEDIN, 'a'.repeat(3001), [], {}, 'too long'],
    [P.INSTAGRAM, 'x', [], {}, 'at least one'],
    [P.THREADS, 'a'.repeat(501), [], {}, 'too long'],
    [P.FACEBOOK, 'x', [video, image], {}, 'not both'],
    [P.YOUTUBE, 'x', [image], youtube, 'exactly one video'],
    [P.YOUTUBE, 'x', [video], { ...youtube, title: ' ' }, 'title'],
    [P.YOUTUBE, 'x', [video], { ...youtube, madeForKids: undefined }, 'made for kids'],
    [P.YOUTUBE, 'a < b', [video], youtube, 'cannot contain'],
    [P.TIKTOK, 'x', [video], {}, 'who can see'],
    [P.TIKTOK, 'x', [video], { privacyLevel: 'SELF_ONLY', paidPartnership: true }, 'paid partnership'],
    [P.PINTEREST, 'x', [image], {}, 'board'],
  ])('rejects an invalid %s post', (platform, text, media, options, reason) => expect(platformProblem(platform, text, media, options)).toContain(reason));
});
