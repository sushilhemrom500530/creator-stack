import { IsIn, IsMongoId, IsOptional } from 'class-validator';

export class ReportingQueryDto {
  @IsMongoId()
  workspaceId: string;

  @IsOptional()
  @IsIn(['7d', '30d', '90d'])
  timeframe?: string;

  @IsOptional()
  @IsMongoId()
  accountId?: string;
}
