import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { CertificatesService } from './certificates.service';
import { CertificateQueryDto, IssueCertificateDto, SelfCertificateDto } from './hr.dto';

/** 재직·경력증명서 */
@ApiTags('HR')
@Controller('hr/certificates')
export class CertificatesController {
  constructor(private readonly certs: CertificatesService) {}

  /** 본인 재직증명서 즉시 발급 */
  @Post('me')
  issueSelf(@CurrentUser() u: AuthContext, @Body() dto: SelfCertificateDto) {
    return this.certs.issueSelf(u, dto.purpose);
  }

  @Get('me')
  mine(@CurrentUser() u: AuthContext) {
    return this.certs.mine(u);
  }

  @RequirePermissions('employees.manage')
  @Get()
  list(@CurrentUser() u: AuthContext, @Query() q: CertificateQueryDto) {
    return this.certs.list(u, q);
  }

  @RequirePermissions('employees.manage')
  @Post()
  issue(@CurrentUser() u: AuthContext, @Body() dto: IssueCertificateDto) {
    return this.certs.issue(u, dto);
  }

  @Get(':id')
  get(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.certs.get(u, id);
  }
}
