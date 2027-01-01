import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { CreateWorkspaceDto } from './create-workspace.dto';

export class UpdateWorkspaceDto extends PartialType(CreateWorkspaceDto) {
  @ApiPropertyOptional({ description: "Editors' posts wait for an owner, admin or approver." })
  @IsOptional()
  @IsBoolean()
  requireApproval?: boolean;
}
