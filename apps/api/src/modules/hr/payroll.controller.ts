import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Res, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { CreatePayrollRunDto, SuggestDeductionsDto, UpdatePayrollRunDto, UpdatePayslipDto } from './hr.dto';
import { PayrollService, XLSX_MIME } from './payroll.service';

/** 급여명세서 작성·발행 (payroll.manage, 기본은 대표만) */
@ApiTags('HR')
@Controller('hr/payroll')
export class PayrollController {
  constructor(private readonly payroll: PayrollService) {}

  @RequirePermissions('payroll.manage')
  @Get('runs')
  list(@CurrentUser() u: AuthContext) {
    return this.payroll.listRuns(u);
  }

  @RequirePermissions('payroll.manage')
  @Post('runs')
  create(@CurrentUser() u: AuthContext, @Body() dto: CreatePayrollRunDto) {
    return this.payroll.createRun(u, dto);
  }

  @RequirePermissions('payroll.manage')
  @Get('runs/:id')
  get(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.payroll.getRun(u, id);
  }

  @RequirePermissions('payroll.manage')
  @Patch('runs/:id')
  update(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePayrollRunDto) {
    return this.payroll.updateRun(u, id, dto.payDate);
  }

  @RequirePermissions('payroll.manage')
  @Delete('runs/:id')
  remove(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.payroll.deleteRun(u, id);
  }

  @RequirePermissions('payroll.manage')
  @Post('runs/:id/publish')
  @HttpCode(200)
  publish(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.payroll.publish(u, id);
  }

  @RequirePermissions('payroll.manage')
  @Post('runs/:id/unpublish')
  @HttpCode(200)
  unpublish(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.payroll.unpublish(u, id);
  }

  @RequirePermissions('payroll.manage')
  @Get('runs/:id/export')
  async export(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const { buffer, filename } = await this.payroll.exportRun(u, id);
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(buffer);
  }

  @RequirePermissions('payroll.manage')
  @Put('payslips/:id')
  updatePayslip(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePayslipDto) {
    return this.payroll.updatePayslip(u, id, dto);
  }

  /** 4대보험·지방소득세 제안값 (저장하지 않음) */
  @RequirePermissions('payroll.manage')
  @Post('suggest-deductions')
  @HttpCode(200)
  suggest(@Body() dto: SuggestDeductionsDto) {
    return this.payroll.suggest(dto.gross, dto.incomeTax);
  }
}

/** 내 급여명세서 (발행된 본인 명세서만) */
@ApiTags('HR')
@Controller('hr/me/payslips')
export class MyPayslipsController {
  constructor(private readonly payroll: PayrollService) {}

  @Get()
  list(@CurrentUser() u: AuthContext) {
    return this.payroll.myPayslips(u);
  }

  @Get(':id')
  get(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.payroll.myPayslip(u, id);
  }
}
