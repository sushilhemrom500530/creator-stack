import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { TicketCategory, TicketPriority, TicketStatus } from '../schemas/ticket.schema';

export class CreateTicketDto {
  @IsEnum(TicketCategory) category: TicketCategory;
  @IsString() @IsNotEmpty() @MaxLength(150) subject: string;
  @IsString() @IsNotEmpty() @MaxLength(5000) message: string;
  @IsOptional() @IsString() @MaxLength(500) reportedSubject?: string;
}

export class ReplyTicketDto {
  @IsString() @IsNotEmpty() @MaxLength(5000) message: string;
}

export class StaffReplyDto extends ReplyTicketDto {
  @IsOptional() @IsBoolean() internal?: boolean;
}

export class UpdateTicketDto {
  @IsOptional() @IsEnum(TicketStatus) status?: TicketStatus;
  @IsOptional() @IsEnum(TicketPriority) priority?: TicketPriority;
  @IsOptional() @IsBoolean() assignToMe?: boolean;
}

export class ListTicketsDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsIn(['support', 'abuse']) type?: 'support' | 'abuse';
  @IsOptional() @IsEnum(TicketStatus) status?: TicketStatus;
  @IsOptional() @IsEnum(TicketPriority) priority?: TicketPriority;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
}
