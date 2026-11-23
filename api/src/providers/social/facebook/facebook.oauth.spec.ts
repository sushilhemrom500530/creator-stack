import { FacebookOAuth } from './facebook.oauth';

describe('FacebookOAuth.getAuthorizationUrl', () => {
  const config = {
    get: jest.fn((key: string) =>
      ({
        'social.meta.appId': 'APP_ID',
        'social.meta.callbackUrl': 'http://localhost:8080/cb',
        'social.meta.graphVersion': 'v21.0',
      })[key],
    ),
  };
  const oauth = new FacebookOAuth(config as any);
  const paramsOf = (url: string) => new URL(url).searchParams;

  it('requests the compact popup dialog for popup flows', () => {
    const url = oauth.getAuthorizationUrl('STATE', undefined, { display: 'popup' });
    expect(paramsOf(url).get('display')).toBe('popup');
    expect(paramsOf(url).get('state')).toBe('STATE');
    expect(paramsOf(url).get('client_id')).toBe('APP_ID');
  });

  it('uses the full-page dialog by default', () => {
    expect(paramsOf(oauth.getAuthorizationUrl('STATE')).get('display')).toBe('page');
  });

  it('requests the main account plus Page permissions (Login for Business needs a supported permission)', () => {
    const scope = paramsOf(oauth.getAuthorizationUrl('STATE')).get('scope')?.split(',') || [];
    expect(scope[0]).toBe('public_profile');
    expect(scope).toEqual(expect.arrayContaining(['pages_show_list', 'pages_manage_posts']));
    expect(scope.length).toBeGreaterThan(1);
  });

  it('always includes public_profile, even when custom scopes omit it', () => {
    const custom = new FacebookOAuth({ get: (k: string) => (k === 'social.meta.scopes.facebook' ? ['pages_show_list'] : config.get(k)) } as any);
    expect(paramsOf(custom.getAuthorizationUrl('STATE')).get('scope')).toBe('public_profile,pages_show_list');
  });

  it('uses a Login for Business configuration instead of scopes when configured', () => {
    const withConfig = new FacebookOAuth({ get: (k: string) => (k === 'META_FACEBOOK_CONFIG_ID' ? 'CFG_1' : config.get(k)) } as any);
    const params = paramsOf(withConfig.getAuthorizationUrl('STATE'));
    expect(params.get('config_id')).toBe('CFG_1');
    expect(params.get('scope')).toBeNull();
  });
});
