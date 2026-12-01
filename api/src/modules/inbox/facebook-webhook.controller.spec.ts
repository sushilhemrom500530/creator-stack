import { FacebookWebhookController } from './facebook-webhook.controller';

describe('Facebook webhook acknowledgements', () => {
  const response = () => {
    const res: any = { sendStatus: jest.fn(), status: jest.fn(), type: jest.fn(), send: jest.fn() };
    res.status.mockReturnValue(res);
    res.type.mockReturnValue(res);
    return res;
  };

  it.each([0, 1])('returns a retriable error only when %s events failed', async (failures) => {
    const service = { isValidSignature: () => true, handlePayload: jest.fn().mockResolvedValue({ failures }) };
    const res = response();
    await new FacebookWebhookController(service as any).receive({ body: {} } as any, 'signed', res);
    if (failures) expect(res.sendStatus).toHaveBeenCalledWith(503);
    else expect(res.send).toHaveBeenCalledWith('EVENT_RECEIVED');
  });

  it('rejects an invalid signature without ingesting the payload', async () => {
    const service = { isValidSignature: () => false, handlePayload: jest.fn() };
    const res = response();
    await new FacebookWebhookController(service as any).receive({ body: {} } as any, undefined, res);
    expect(res.sendStatus).toHaveBeenCalledWith(401);
    expect(service.handlePayload).not.toHaveBeenCalled();
  });
});
