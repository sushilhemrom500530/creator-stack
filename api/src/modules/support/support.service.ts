import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { randomInt } from 'crypto';
import { Ticket, TicketCategory, TicketDocument, TicketPriority, TicketStatus } from './schemas/ticket.schema';
import { CreateTicketDto, ListTicketsDto, StaffReplyDto, UpdateTicketDto } from './dto';
import { NotificationsService } from '../notifications/notifications.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { containsText } from '../../common/utils/regex.util';

const MAX_OPEN_TICKETS = 10;
const MAX_MESSAGES = 500;
const PERSON = 'name email avatar';

@Injectable()
export class SupportService {
  private readonly logger = new Logger(SupportService.name);

  constructor(
    @InjectModel(Ticket.name) private readonly tickets: Model<TicketDocument>,
    private readonly notifications: NotificationsService,
    private readonly auditLog: AuditLogService,
  ) {}

  // ───────────────────────────── Customers ─────────────────────────────

  async create(userId: string, dto: CreateTicketDto) {
    const author = new Types.ObjectId(userId);
    if (await this.tickets.countDocuments({ userId: author, status: { $ne: TicketStatus.CLOSED } }) >= MAX_OPEN_TICKETS) {
      throw new BadRequestException(`You already have ${MAX_OPEN_TICKETS} open requests. Reply to one of them instead.`);
    }
    const ticket = await this.tickets.create({
      number: await this.nextNumber(), userId: author, category: dto.category, subject: dto.subject,
      reportedSubject: dto.category === TicketCategory.ABUSE ? dto.reportedSubject : undefined,
      priority: dto.category === TicketCategory.ABUSE ? TicketPriority.HIGH : TicketPriority.NORMAL,
      messages: [{ authorId: author, body: dto.message }], lastMessageAt: new Date(),
    });
    return this.mine(userId, String(ticket._id));
  }

  listMine(userId: string) {
    return this.tickets.find({ userId: new Types.ObjectId(userId) }).select('-messages -assignedTo').sort({ lastMessageAt: -1 }).limit(100).lean();
  }

  async mine(userId: string, id: string) {
    const ticket = await this.tickets.findOne({ _id: this.toId(id), userId: new Types.ObjectId(userId) }).select('-assignedTo').lean();
    if (!ticket) throw new NotFoundException('Request not found.');
    // Staff appear as "Support", so no employee details reach the customer.
    return {
      ...ticket,
      messages: ticket.messages.filter((m) => !m.internal).map(({ authorId, internal, ...message }) => message),
    };
  }

  async reply(userId: string, id: string, message: string) {
    await this.push({ _id: this.toId(id), userId: new Types.ObjectId(userId) }, { authorId: userId, body: message }, TicketStatus.OPEN);
    return this.mine(userId, id);
  }

  // ───────────────────────────── Staff ─────────────────────────────

  async list(query: ListTicketsDto) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const type = query.type === 'abuse' ? { category: TicketCategory.ABUSE } : query.type ? { category: { $ne: TicketCategory.ABUSE } } : {};
    const filter: Record<string, any> = { ...type };
    if (query.status) filter.status = query.status;
    if (query.priority) filter.priority = query.priority;
    if (query.search?.trim()) filter.$or = [{ number: containsText(query.search) }, { subject: containsText(query.search) }];
    const [data, total, counts] = await Promise.all([
      this.tickets.find(filter).select('-messages').sort({ lastMessageAt: -1 }).skip((page - 1) * limit).limit(limit)
        .populate('userId', PERSON).populate('assignedTo', 'name').lean(),
      this.tickets.countDocuments(filter),
      this.tickets.aggregate([{ $match: type }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    ]);
    return {
      message: 'Tickets retrieved.', data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit), counts: Object.fromEntries(counts.map((c) => [c._id, c.count])) },
    };
  }

  async get(id: string) {
    const ticket = await this.tickets.findById(this.toId(id)).populate('userId', PERSON).populate('assignedTo', 'name').populate('messages.authorId', PERSON).lean();
    if (!ticket) throw new NotFoundException('Ticket not found.');
    return ticket;
  }

  async staffReply(staffId: string, id: string, dto: StaffReplyDto) {
    const ticket = await this.push(
      { _id: this.toId(id) }, { authorId: staffId, body: dto.message, fromStaff: true, internal: !!dto.internal },
      dto.internal ? undefined : TicketStatus.PENDING,
    );
    if (!dto.internal) {
      await this.notifications.sendNotification({
        userId: String(ticket.userId), title: 'Support replied', message: `${ticket.number}: ${ticket.subject}`,
        type: 'info', category: 'system', link: `/user/support?ticket=${ticket._id}`, sendEmail: true,
      } as any).catch((error) => this.logger.warn(`Could not notify the customer: ${error.message}`));
    }
    return this.get(id);
  }

  async update(staffId: string, id: string, dto: UpdateTicketDto) {
    const changes: Record<string, any> = {};
    if (dto.status) changes.status = dto.status;
    if (dto.priority) changes.priority = dto.priority;
    if (dto.assignToMe !== undefined) changes.assignedTo = dto.assignToMe ? new Types.ObjectId(staffId) : null;
    const ticket = await this.tickets.findByIdAndUpdate(this.toId(id), { $set: changes });
    if (!ticket) throw new NotFoundException('Ticket not found.');
    void this.auditLog.log({ userId: staffId, action: 'TICKET_UPDATED', resource: `ticket:${id}`, details: `${ticket.number}: ${JSON.stringify(dto)}`, ipAddress: 'unknown' });
    return this.get(id);
  }

  // ───────────────────────────── Helpers ─────────────────────────────

  private async push(filter: Record<string, any>, message: { authorId: string; body: string; fromStaff?: boolean; internal?: boolean }, status?: TicketStatus) {
    const ticket = await this.tickets.findOneAndUpdate(
      { ...filter, [`messages.${MAX_MESSAGES - 1}`]: { $exists: false } },
      {
        $push: { messages: { ...message, authorId: new Types.ObjectId(message.authorId) } },
        $set: { ...(status ? { status } : {}), ...(message.internal ? {} : { lastMessageAt: new Date() }) },
      },
      { returnDocument: 'after', runValidators: true },
    );
    if (ticket) return ticket;
    if (await this.tickets.exists(filter)) throw new BadRequestException('This request has too many messages. Please open a new one.');
    throw new NotFoundException('Request not found.');
  }

  private async nextNumber(): Promise<string> {
    for (;;) {
      const number = `CS-${randomInt(100_000, 1_000_000)}`;
      if (!await this.tickets.exists({ number })) return number;
    }
  }

  private toId(id: string) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Request not found.');
    return new Types.ObjectId(id);
  }
}
