const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');
const mongoose = require('mongoose');

async function indexes(collection) {
  try { return await collection.indexes(); }
  catch (error) { if (error.code === 26) return []; throw error; }
}

/** Add replacement indexes before removing the exact obsolete global message-id index. */
async function migrateNotificationIndexes(db, apply = false) {
  const messages = db.collection('messages');
  const notifications = db.collection('notifications');
  const existing = await indexes(messages);
  const legacy = existing.find(index => index.name === 'platformMessageId_1' && index.unique === true
    && Object.keys(index.key).length === 1 && index.key.platformMessageId === 1);
  const report = { mode: apply ? 'apply' : 'check', legacyGlobalMessageIndex: !!legacy,
    accountScopedMessageIndex: existing.some(index => index.unique && index.key.socialAccountId === 1 && index.key.platformMessageId === 1),
    notificationEventIndex: (await indexes(notifications)).some(index => index.unique && index.key.userId === 1 && index.key.eventKey === 1) };
  if (!apply) return report;
  await messages.createIndex({ socialAccountId: 1, platformMessageId: 1 }, {
    unique: true, partialFilterExpression: { platformMessageId: { $type: 'string' } },
  });
  await notifications.createIndex({ userId: 1, eventKey: 1 }, {
    unique: true, partialFilterExpression: { eventKey: { $type: 'string' } },
  });
  await notifications.createIndex({ userId: 1, platforms: 1, createdAt: -1 });
  if (legacy) await messages.dropIndex(legacy.name);
  return { ...report, accountScopedMessageIndex: true, notificationEventIndex: true, legacyGlobalMessageIndex: false };
}

module.exports = { migrateNotificationIndexes };

if (require.main === module) {
  (async () => {
    const env = parseEnv(fs.readFileSync(path.resolve(__dirname, '../.env'), 'utf8'));
    const uri = process.env.MONGODB_URI || env.MONGODB_URI;
    if (!uri) throw new Error('MONGODB_URI is required.');
    const connection = mongoose.createConnection(uri, { autoIndex: false, serverSelectionTimeoutMS: 10000 });
    try {
      await connection.asPromise();
      console.log(JSON.stringify(await migrateNotificationIndexes(connection.db, process.argv.includes('--apply')), null, 2));
    } finally { await connection.close(); }
  })().catch(error => {
    console.error(`Notification index operation failed (${error.code || error.name}). Connection details omitted.`);
    process.exitCode = 1;
  });
}
