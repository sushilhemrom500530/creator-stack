import { Types } from 'mongoose';
import { PostsService } from './posts.service';

describe('workspace post calendar', () => {
  const user = new Types.ObjectId();
  const workspace = new Types.ObjectId();
  const query = { workspaceId: workspace.toString(), start: '2026-11-01T18:00:00Z', end: '2026-12-06T18:00:00Z' };
  const model = { aggregate: jest.fn(), populate: jest.fn() };
  const workspaces = { findOne: jest.fn() };
  const service = new PostsService(model as never, workspaces as never, {} as never, {} as never);

  beforeEach(() => {
    jest.resetAllMocks();
    workspaces.findOne.mockResolvedValue({ _id: workspace });
    model.aggregate.mockResolvedValue([]);
  });

  it('checks workspace membership before fetching calendar content', async () => {
    workspaces.findOne.mockResolvedValue(null);
    await expect(service.calendar(user.toString(), query)).rejects.toThrow(/access denied/i);
    expect(model.aggregate).not.toHaveBeenCalled();
  });

  it.each(['2026-10-01', '2027-01-01', 'invalid'])('rejects an invalid or oversized range ending %s', async (end) => {
    await expect(service.calendar(user.toString(), { ...query, end })).rejects.toThrow(/calendar range/i);
    expect(model.aggregate).not.toHaveBeenCalled();
  });

  it('filters on effective post dates and paginates without cutting off a busy period', async () => {
    const records = Array.from({ length: 101 }, () => ({ _id: new Types.ObjectId() }));
    const last = records[99]._id.toString();
    model.aggregate.mockResolvedValueOnce(records);
    const first = await service.calendar(user.toString(), query);
    expect(first.entries).toHaveLength(100);
    expect(first.nextCursor).toBe(last);
    const range = { $gte: new Date(query.start), $lt: new Date(query.end) };
    expect(model.aggregate.mock.calls[0][0]).toEqual(expect.arrayContaining([
      { $match: { workspaceId: workspace, isDeleted: false, $or: [{ scheduledAt: range }, { publishedAt: range }, { createdAt: range }] } },
      { $match: { calendarAt: range } },
    ]));
    const rest = await service.calendar(user.toString(), { ...query, after: last });
    expect(rest).toEqual({ entries: [], nextCursor: null });
    expect(model.aggregate.mock.calls[1][0][0].$match._id.$gt.toString()).toBe(last);
  });
});
