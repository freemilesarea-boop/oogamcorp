import {
  Body, Controller, Delete, Get, Headers, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, StreamableFile, UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators';
import { loadConfig } from '../../config/configuration';
import { CronJob } from '../monitoring/cron-job.decorator';
import { FeedbackService } from './feedback.service';
import {
  AcknowledgeDto, AddParticipantDto, CalibrateDto, CreateCycleDto, CreateOneOnOneDto, DecideNominationDto, FeedbackQueryDto, GenerateParticipantsDto, GiveFeedbackDto,
  NominatePeersDto, OneOnOneQueryDto, RemindDto, RequestFeedbackDto, SaveReviewDto, SetReviewerDto, TemplateDto, TemplateQueryDto, UpdateCycleDto, UpdateOneOnOneDto,
} from './reviews.dto';
import { ReviewsAdminService, XLSX_MIME } from './reviews-admin.service';
import { ReviewsCronService } from './reviews-cron.service';
import { ReviewsService } from './reviews.service';

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** 이 배포에서 인사평가를 꺼 두었는지 (DISABLED_PERMISSION_PREFIXES 에 reviews. 포함) */
const reviewsDisabled = () => loadConfig().disabledPermissionPrefixes.some((d) => 'reviews.'.startsWith(d));

/** 인사평가 크론 — 클래스 단위 권한이 적용되지 않도록 별도 컨트롤러 */
@ApiTags('Reviews')
@Controller('reviews')
export class ReviewsCronController {
  constructor(private readonly cron: ReviewsCronService) {}

  /** Vercel Cron(매일 09:05 KST): 단계 시작 알림 보완·마감 2일 전 미제출자 알림 (CRON_SECRET 필요, 미설정·기능 꺼짐 배포는 404) */
  @Public()
  @CronJob('reviews')
  @Get('cron')
  async runCron(@Headers('authorization') authz?: string) {
    const secret = loadConfig().cronSecret;
    if (!secret || reviewsDisabled()) throw new NotFoundException();
    if (!authz || !safeEqual(authz, `Bearer ${secret}`)) throw new UnauthorizedException();
    return this.cron.run();
  }
}

/**
 * 평가 주기·양식 관리 (reviews.manage). 보정·최종 등급은 reviews.results 도 필요.
 * 메서드 단위 @RequirePermissions 는 클래스 단위를 대체하므로 필요한 권한을 모두 적는다.
 */
@ApiTags('Reviews')
@RequirePermissions('reviews.read', 'reviews.manage')
@Controller('reviews')
export class ReviewsAdminController {
  constructor(private readonly admin: ReviewsAdminService) {}

  // ── 양식
  @Get('templates')
  templates(@CurrentUser() u: AuthContext, @Query() q: TemplateQueryDto) {
    return this.admin.listTemplates(u, q.archived === '1');
  }

  @Get('templates/default')
  defaultTemplate() {
    return this.admin.defaultTemplate();
  }

  @Post('templates')
  createTemplate(@CurrentUser() u: AuthContext, @Body() dto: TemplateDto) {
    return this.admin.createTemplate(u, dto);
  }

  @Get('templates/:id')
  template(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.getTemplate(u, id);
  }

  @Put('templates/:id')
  updateTemplate(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TemplateDto) {
    return this.admin.updateTemplate(u, id, dto);
  }

  @Post('templates/:id/archive')
  @HttpCode(200)
  archiveTemplate(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.archiveTemplate(u, id, true);
  }

  @Post('templates/:id/restore')
  @HttpCode(200)
  restoreTemplate(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.archiveTemplate(u, id, false);
  }

  // ── 주기
  @Get('cycles')
  cycles(@CurrentUser() u: AuthContext) {
    return this.admin.listCycles(u);
  }

  @Post('cycles')
  createCycle(@CurrentUser() u: AuthContext, @Body() dto: CreateCycleDto) {
    return this.admin.createCycle(u, dto);
  }

  @Get('cycles/:id')
  cycle(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.getCycle(u, id);
  }

  @Patch('cycles/:id')
  updateCycle(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCycleDto) {
    return this.admin.updateCycle(u, id, dto);
  }

  @Delete('cycles/:id')
  deleteCycle(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.deleteCycle(u, id);
  }

  @Post('cycles/:id/participants/generate')
  @HttpCode(200)
  generate(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: GenerateParticipantsDto) {
    return this.admin.generateParticipants(u, id, dto);
  }

  @Post('cycles/:id/participants')
  addParticipant(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddParticipantDto) {
    return this.admin.addParticipant(u, id, dto.userId);
  }

  @Post('cycles/:id/advance')
  @HttpCode(200)
  advance(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.advance(u, id);
  }

  @Post('cycles/:id/remind')
  @HttpCode(200)
  remind(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RemindDto) {
    return this.admin.remind(u, id, dto);
  }

  @RequirePermissions('reviews.read', 'reviews.manage', 'reviews.results')
  @Get('cycles/:id/calibration')
  calibration(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.calibration(u, id);
  }

  /** 결과 내보내기 (reviews.results 만, 감사 로그) */
  @RequirePermissions('reviews.read', 'reviews.results')
  @Get('cycles/:id/export')
  async export(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const { buffer, filename } = await this.admin.exportCycle(u, id);
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(buffer);
  }

  @Delete('participants/:id')
  removeParticipant(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.removeParticipant(u, id);
  }

  @Patch('participants/:id/reviewer')
  setReviewer(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetReviewerDto) {
    return this.admin.setReviewer(u, id, dto.reviewerId ?? null);
  }

  @RequirePermissions('reviews.read', 'reviews.manage', 'reviews.results')
  @Patch('participants/:id/calibrate')
  calibrate(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CalibrateDto) {
    return this.admin.calibrate(u, id, dto);
  }
}

/** 상시 피드백·칭찬·피드백 요청·1:1 (reviews.read) */
@ApiTags('Reviews')
@RequirePermissions('reviews.read')
@Controller('reviews')
export class FeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @Get('feedback')
  list(@CurrentUser() u: AuthContext, @Query() q: FeedbackQueryDto) {
    return this.feedback.list(u, q);
  }

  @Post('feedback')
  give(@CurrentUser() u: AuthContext, @Body() dto: GiveFeedbackDto) {
    return this.feedback.give(u, dto);
  }

  @Get('feedback/requests')
  requests(@CurrentUser() u: AuthContext) {
    return this.feedback.requests(u);
  }

  @Post('feedback/requests')
  request(@CurrentUser() u: AuthContext, @Body() dto: RequestFeedbackDto) {
    return this.feedback.request(u, dto);
  }

  @Post('feedback/requests/:id/decline')
  @HttpCode(200)
  decline(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.feedback.decline(u, id);
  }

  @Delete('feedback/:id')
  remove(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.feedback.remove(u, id);
  }

  @Get('one-on-ones/partners')
  partners(@CurrentUser() u: AuthContext) {
    return this.feedback.partners(u);
  }

  @Get('one-on-ones')
  meetings(@CurrentUser() u: AuthContext, @Query() q: OneOnOneQueryDto) {
    return this.feedback.meetings(u, q.partnerId);
  }

  @Post('one-on-ones')
  createMeeting(@CurrentUser() u: AuthContext, @Body() dto: CreateOneOnOneDto) {
    return this.feedback.createMeeting(u, dto);
  }

  @Get('one-on-ones/:id')
  meeting(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.feedback.meeting(u, id);
  }

  @Patch('one-on-ones/:id')
  updateMeeting(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateOneOnOneDto) {
    return this.feedback.updateMeeting(u, id, dto);
  }

  @Delete('one-on-ones/:id')
  removeMeeting(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.feedback.removeMeeting(u, id);
  }
}

/** 내 평가·작성할 평가·팀원 평가 (reviews.read + 관계 기반 접근) */
@ApiTags('Reviews')
@RequirePermissions('reviews.read')
@Controller('reviews')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get('me')
  me(@CurrentUser() u: AuthContext) {
    return this.reviews.me(u);
  }

  @Get('participants/:id')
  participant(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.reviews.participant(u, id);
  }

  @Get('participants/:id/peer')
  peerView(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.reviews.peerView(u, id);
  }

  /** kind: self | peer | manager — 임시 저장(submit 없음) 또는 제출 */
  @Put('participants/:id/reviews/:kind')
  save(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('kind') kind: string, @Body() dto: SaveReviewDto) {
    return this.reviews.saveReview(u, id, kind, dto);
  }

  @Post('participants/:id/peers')
  nominate(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NominatePeersDto) {
    return this.reviews.nominate(u, id, dto);
  }

  @Post('participants/:id/acknowledge')
  @HttpCode(200)
  acknowledge(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AcknowledgeDto) {
    return this.reviews.acknowledge(u, id, dto.comment);
  }

  @Post('nominations/:id/decide')
  @HttpCode(200)
  decide(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideNominationDto) {
    return this.reviews.decide(u, id, dto.approve);
  }

  @Delete('nominations/:id')
  removeNomination(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.reviews.removeNomination(u, id);
  }
}
