import { Types } from 'mongoose';
import { firstValueFrom, of } from 'rxjs';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { TransformInterceptor } from '../../common/interceptors/transform.interceptor';

describe('NotificationsService', () => {
  const userId = new Types.ObjectId().toString();
  const notificationId = new Types.ObjectId().toString();
  let model: any;
  let service: NotificationsService;
  beforeEach(() => {
    model = {
      findOneAndUpdate: jest.fn(), findOne: jest.fn(),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 1 }),
      updateMany: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      countDocuments: jest.fn().mockResolvedValue(1),
    };
    service = new NotificationsService(model, {} as any, {} as any);
  });

  it('deduplicates events atomically without resetting read or dismissed state', async () => {
    const existing = { _id: notificationId, read: true, dismissed: true };
    model.findOneAndUpdate.mockResolvedValue({ value: existing, lastErrorObject: { updatedExisting: true } });
    const accountId = new Types.ObjectId();
    const dto = { userId, title: 'New comment', message: 'Exact text', eventKey: 'fb:comment:1', platforms: ['facebook'], accountIds: [accountId.toString()] };
    expect(await service.sendNotification(dto)).toBe(existing);
    const [filter, update, options] = model.findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual({ userId: new Types.ObjectId(userId), eventKey: dto.eventKey });
    expect(Object.keys(update)).toEqual(['$setOnInsert']);
    expect(update.$setOnInsert).toMatchObject({ message: 'Exact text', platforms: ['facebook'], createdAt: expect.any(Date) });
    expect(update.$setOnInsert.accountIds).toEqual([accountId]);
    expect(options).toMatchObject({ upsert: true, new: true, timestamps: false });
  });

  it('retains stable account identity when updating grouped alerts', async () => {
    const accountId = new Types.ObjectId();
    model.findOneAndUpdate.mockResolvedValue({ _id: notificationId });
    await service.sendGroupedNotification({ userId, title: 'Message', message: 'Hello', groupKey: 'conversation', accountIds: [accountId.toString()], platforms: ['facebook'] });
    expect(model.findOneAndUpdate.mock.calls[0][1].$set).toMatchObject({ accountIds: [accountId], platforms: ['facebook'] });
  });

  it('handles a simultaneous delivery losing the unique-index race', async () => {
    const existing = { _id: notificationId };
    model.findOneAndUpdate.mockRejectedValue({ code: 11000 });
    model.findOne.mockResolvedValue(existing);
    expect(await service.sendNotification({ userId, title: 'Comment', message: 'Hello', eventKey: 'fb:1' })).toBe(existing);
  });

  it('preserves optional email alerts without emailing again on webhook retries', async () => {
    const email = jest.spyOn(service as any, 'dispatchEmailAlert').mockResolvedValue(undefined);
    const notification = { _id: notificationId };
    model.findOneAndUpdate
      .mockResolvedValueOnce({ value: notification, lastErrorObject: { updatedExisting: false } })
      .mockResolvedValueOnce({ value: notification, lastErrorObject: { updatedExisting: true } });
    const dto = { userId, title: 'Reconnect Facebook', message: 'Permission revoked', eventKey: 'connection:1', sendEmail: true };
    await service.sendNotification(dto);
    await service.sendNotification(dto);
    expect(email).toHaveBeenCalledTimes(1);
  });

  it('filters all stored results, bounds pagination, and preserves the HTTP envelope', async () => {
    const query = { sort: jest.fn().mockReturnThis(), skip: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue([{ _id: notificationId, title: 'Reconnect Facebook' }]) };
    model.find = jest.fn().mockReturnValue(query);
    const controller = new NotificationsController(service, {} as any);
    const payload = await controller.getUserNotifications(userId, { page: -3, limit: 999, unreadOnly: false, platform: 'facebook' as any, category: 'security' });
    expect(model.find).toHaveBeenCalledWith({ userId: new Types.ObjectId(userId), dismissed: { $ne: true }, platforms: 'facebook', category: { $in: ['security', 'token_expiry'] } });
    expect(query.skip).toHaveBeenCalledWith(0);
    expect(query.limit).toHaveBeenCalledWith(100);
    const response = await firstValueFrom(new TransformInterceptor().intercept({} as any, { handle: () => of(payload) }));
    expect(response).toMatchObject({ data: [{ _id: notificationId }], meta: { page: 1, limit: 100, unreadCount: 1 } });
  });

  it('scopes mutations to the authenticated recipient and retains a dismissed event identity', async () => {
    model.findOneAndUpdate.mockResolvedValue({ _id: notificationId, read: true });
    await service.markAsRead(notificationId, userId);
    expect(model.findOneAndUpdate.mock.calls[0][0]).toMatchObject({ userId: new Types.ObjectId(userId), _id: new Types.ObjectId(notificationId) });
    await service.deleteNotification(notificationId, userId);
    expect(model.updateOne).toHaveBeenCalledWith({ userId: new Types.ObjectId(userId), _id: new Types.ObjectId(notificationId), dismissed: { $ne: true } }, { $set: { dismissed: true, read: true } });
    await expect(service.markAsRead('invalid', userId)).rejects.toThrow('Invalid notification id');
  });

  it('does not allow the manual endpoint to notify a different user', async () => {
    const send = jest.spyOn(service, 'sendNotification').mockResolvedValue({} as any);
    await new NotificationsController(service, {} as any).createNotification({ userId: new Types.ObjectId().toString(), title: 'Title', message: 'Message', workspaceId: new Types.ObjectId().toString() }, userId);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ userId, workspaceId: undefined }));
  });
});
