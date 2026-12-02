import { NotificationEventsService } from './notification-events.service';

describe('NotificationEventsService recovery', () => {
  it('asks clients to reconnect if opening the database cursor fails synchronously', async () => {
    const watch = jest.fn(() => { throw new Error('Database unavailable'); });
    const service = new NotificationEventsService({ collection: { watch } } as any);
    const listener = jest.fn();
    const unsubscribe = service.subscribe('owner', listener);
    await new Promise(resolve => setImmediate(resolve));
    expect(listener).toHaveBeenCalledWith({ type: 'retry' });
    unsubscribe();
    await service.onModuleDestroy();
  });

  it('shares one cursor, notifies clients of cursor failure, and releases it', async () => {
    let rejectRead!: (reason: Error) => void;
    const cursor = {
      tryNext: jest.fn().mockResolvedValueOnce(null).mockImplementation(() => new Promise((_, reject) => { rejectRead = reject; })),
      close: jest.fn().mockResolvedValue(undefined), closed: false,
    };
    const watch = jest.fn().mockReturnValue(cursor);
    const service = new NotificationEventsService({ collection: { watch } } as any);
    const owner = jest.fn();
    const other = jest.fn();
    const stopOwner = service.subscribe('owner', owner);
    const stopOther = service.subscribe('other', other);
    await new Promise(resolve => setImmediate(resolve));
    expect(watch).toHaveBeenCalledTimes(1);
    expect(owner).toHaveBeenCalledWith({ type: 'ready' });
    expect(other).toHaveBeenCalledWith({ type: 'ready' });
    rejectRead(new Error('Resume token unavailable'));
    await new Promise(resolve => setImmediate(resolve));
    expect(owner).toHaveBeenLastCalledWith({ type: 'retry' });
    expect(other).toHaveBeenLastCalledWith({ type: 'retry' });
    expect(cursor.close).toHaveBeenCalled();
    stopOwner();
    stopOther();
    await service.onModuleDestroy();
  });
});
