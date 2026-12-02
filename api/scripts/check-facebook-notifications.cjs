const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');
const mongoose = require('mongoose');

// Read-only diagnostics. Never print tokens, personal activity, or connection strings.
(async () => {
  const env = { ...parseEnv(fs.readFileSync(path.resolve(__dirname, '../.env'), 'utf8')), ...process.env };
  const connection = mongoose.createConnection(env.MONGODB_URI, { autoIndex: false, serverSelectionTimeoutMS: 10000 });
  try {
    await connection.asPromise();
    const accounts = await connection.db.collection('socialaccounts').find({ platform: 'facebook', isDeleted: false }, {
      projection: { status: 1, 'metadata.connectionType': 1, 'metadata.webhooksSubscribed': 1, 'metadata.missingMessagingPermissions': 1 },
    }).toArray();
    const pages = accounts.filter(account => account.metadata?.connectionType !== 'profile');
    const report = {
      connectedFacebookAccounts: accounts.length,
      facebookPages: pages.length,
      personalProfiles: accounts.length - pages.length,
      storedSubscribedPages: pages.filter(account => account.metadata?.webhooksSubscribed === true).length,
      pagesNeedingReconnection: pages.filter(account => account.status !== 'active').length,
      pagesWithMissingPermissions: pages.filter(account => account.metadata?.missingMessagingPermissions?.length > 0).length,
    };
    const appId = env.META_APP_ID || env.FACEBOOK_CLIENT_ID;
    const secret = env.META_APP_SECRET || env.FACEBOOK_CLIENT_SECRET;
    if (appId && secret) {
      const version = /^v\d+\.\d+$/.test(env.META_GRAPH_VERSION || '') ? env.META_GRAPH_VERSION : 'v21.0';
      const response = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(appId)}/subscriptions`, {
        headers: { Authorization: `Bearer ${appId}|${secret}` }, signal: AbortSignal.timeout(15000),
      });
      const data = await response.json();
      if (response.ok) {
        const page = data.data?.find(subscription => subscription.object === 'page');
        report.appPageSubscription = page ? {
          active: page.active, callbackHost: new URL(page.callback_url).hostname,
          publicHttps: new URL(page.callback_url).protocol === 'https:' && !['localhost', '127.0.0.1'].includes(new URL(page.callback_url).hostname),
          fields: (page.fields || []).map(field => field.name),
        } : null;
      } else report.appSubscriptionCheck = { status: response.status, errorCode: data.error?.code };
    } else report.appSubscriptionCheck = 'App credentials are not configured';
    console.log(JSON.stringify(report, null, 2));
  } finally { await connection.close(); }
})().catch(error => {
  console.error(`Facebook notification health check failed (${error.code || error.name}). Credentials and connection details omitted.`);
  process.exitCode = 1;
});
