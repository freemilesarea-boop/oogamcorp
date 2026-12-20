import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ContentStatus, Prisma } from '@prisma/client';
import { CMS_MAX_ITEM_IMAGES, isCmsImageUrl, slugify, SLUG_PATTERN } from '@oogam/shared';
import type { AuthContext } from '../../common/auth/auth.types';

/**
 * 콘텐츠 상태 워크플로
 *  - 편집자(cms.write): DRAFT ↔ REVIEW 만 가능
 *  - 게시 승인자(cms.publish): 게시(PUBLISHED), 게시 중단(→DRAFT), 보관(ARCHIVED), 보관 해제(→DRAFT)
 */
const TRANSITIONS: Record<ContentStatus, ContentStatus[]> = {
  DRAFT: ['REVIEW', 'PUBLISHED', 'ARCHIVED'],
  REVIEW: ['DRAFT', 'PUBLISHED', 'ARCHIVED'],
  PUBLISHED: ['DRAFT', 'ARCHIVED'],
  ARCHIVED: ['DRAFT'],
};

export function canPublish(auth: AuthContext): boolean {
  return auth.permissions.has('cms.publish');
}

export function assertTransition(auth: AuthContext, from: ContentStatus, to: ContentStatus): void {
  if (!TRANSITIONS[from].includes(to)) throw new BadRequestException(`'${from}' 상태에서 '${to}' 상태로 변경할 수 없습니다.`);
  const editorMove = (from === 'DRAFT' || from === 'REVIEW') && (to === 'DRAFT' || to === 'REVIEW');
  if (!editorMove && !canPublish(auth)) {
    throw new ForbiddenException('게시·게시 중단·보관은 게시 승인 권한(cms.publish)이 필요합니다.');
  }
}

/** 게시 중인 콘텐츠의 직접 수정/삭제는 게시 권한자만 (편집자는 게시 중단 요청 후 수정) */
export function assertEditable(auth: AuthContext, status: ContentStatus): void {
  if (status === 'PUBLISHED' && !canPublish(auth)) {
    throw new ForbiddenException('게시 중인 콘텐츠는 게시 승인 권한(cms.publish)이 있어야 수정할 수 있습니다.');
  }
}

/** 상태 변경 감사 로그 액션명 */
export function transitionAction(entity: string, from: ContentStatus, to: ContentStatus): string {
  if (to === 'PUBLISHED') return `cms.${entity}.published`;
  if (from === 'PUBLISHED') return to === 'ARCHIVED' ? `cms.${entity}.archived` : `cms.${entity}.unpublished`;
  if (to === 'ARCHIVED') return `cms.${entity}.archived`;
  return `cms.${entity}.status_changed`;
}

export function resolveSlug(explicit: string | undefined, source: string): string {
  const slug = explicit ?? slugify(source);
  if (!slug || !SLUG_PATTERN.test(slug)) throw new BadRequestException('유효한 슬러그를 입력하세요 (영문 소문자·숫자·한글·하이픈).');
  return slug;
}

/** 소프트 삭제 시 슬러그를 비워 동일 슬러그 재사용 허용 */
export function deletedSlug(slug: string, id: string): string {
  return `${slug.slice(0, 80)}--deleted-${id.slice(0, 8)}-${Date.now().toString(36)}`;
}

export const nullableDate = (v: string | null | undefined) => (v === undefined ? undefined : v === null ? null : new Date(v));

/**
 * 수정 저장 시 게시일. 게시된 글에서 게시일 칸이 비어 있으면(null) 기존 게시일을 지킨다 —
 * 게시 직후 편집창에서 다시 저장하면 빈 게시일이 넘어와 공개 사이트에서 사라지던 문제 방지.
 */
export function updatedPublishedAt(status: string, current: Date | null, v: string | null | undefined): Date | null | undefined {
  if (v === null && status === 'PUBLISHED') return current ?? new Date();
  return nullableDate(v);
}

// ───────────── 채용 메타데이터 ─────────────
const CAREER_FIELDS: Record<string, number> = { location: 200, employmentType: 80, deadline: 40, team: 120, applyUrl: 1000, experience: 120 };
const EMPLOYMENT_TYPES = ['FULL_TIME', 'CONTRACT', 'PART_TIME', 'INTERN', 'FREELANCE'];

/** 뉴스·인사이트 부가정보: 기사 출처(언론사), 원문 주소 */
const NEWS_FIELDS: Record<string, number> = { source: 40, sourceUrl: 1000 };

/** 포트폴리오 성과 숫자 [{ value, label }] 검증 (최대 4개) */
export function normalizeStats(stats: unknown[] | undefined): Prisma.InputJsonValue | undefined {
  if (stats === undefined) return undefined;
  if (!Array.isArray(stats) || stats.length > 4) throw new BadRequestException('성과 숫자는 최대 4개까지 입력할 수 있습니다.');
  return stats
    .map((x, i) => {
      if (!x || typeof x !== 'object' || Array.isArray(x)) throw new BadRequestException(`stats[${i}]: 객체여야 합니다.`);
      const o = x as Record<string, unknown>;
      for (const k of Object.keys(o)) if (k !== 'value' && k !== 'label') throw new BadRequestException(`stats[${i}].${k}: 허용되지 않은 필드입니다.`);
      const value = typeof o.value === 'string' ? o.value.trim() : '';
      const label = typeof o.label === 'string' ? o.label.trim() : '';
      if (value.length > 20 || label.length > 30) throw new BadRequestException(`stats[${i}]: 숫자는 20자, 설명은 30자 이하로 입력해 주세요.`);
      return { value, label };
    })
    .filter((x) => x.value);
}

export function validatePostMetadata(type: string, metadata: Record<string, unknown> | undefined): Prisma.InputJsonValue | undefined {
  if (metadata === undefined) return undefined;
  if (type !== 'CAREER') {
    // 뉴스·인사이트: 기사 출처(언론사)와 원문 주소만 허용
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(metadata)) {
      if (!(k in NEWS_FIELDS)) throw new BadRequestException(`허용되지 않은 부가정보 필드: ${k}`);
      if (v === null || v === '') continue;
      if (typeof v !== 'string' || v.length > NEWS_FIELDS[k]) throw new BadRequestException(`부가정보 '${k}' 값이 올바르지 않습니다.`);
      if (k === 'sourceUrl' && !/^https?:\/\//i.test(v)) throw new BadRequestException('기사 원문 주소는 http(s):// 로 시작해야 합니다.');
      out[k] = v;
    }
    return out;
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(metadata)) {
    if (!(k in CAREER_FIELDS)) throw new BadRequestException(`허용되지 않은 채용 정보 필드: ${k}`);
    if (v === null || v === '') continue;
    if (typeof v !== 'string' || v.length > CAREER_FIELDS[k]) throw new BadRequestException(`채용 정보 '${k}' 값이 올바르지 않습니다.`);
    if (k === 'employmentType' && !EMPLOYMENT_TYPES.includes(v)) throw new BadRequestException('고용 형태 값이 올바르지 않습니다.');
    if (k === 'deadline' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new BadRequestException('마감일은 YYYY-MM-DD 형식이어야 합니다.');
    if (k === 'applyUrl' && !/^(https?:\/\/|mailto:)/i.test(v)) throw new BadRequestException('지원 링크는 http(s):// 또는 mailto: 로 시작해야 합니다.');
    out[k] = v;
  }
  return out;
}

// ───────────── 추가 이미지(갤러리) ─────────────
/**
 * 브랜드·포트폴리오·사업 영역·게시물의 추가 이미지 검증·정리.
 * 항목: { url(필수, http(s)·내부 경로), alt?(300자), caption?(300자) } — 그 외 필드는 거부한다.
 */
export function normalizeImages(images: unknown[] | undefined): Prisma.InputJsonValue | undefined {
  if (images === undefined) return undefined;
  if (!Array.isArray(images)) throw new BadRequestException('images 는 배열이어야 합니다.');
  if (images.length > CMS_MAX_ITEM_IMAGES) throw new BadRequestException(`추가 이미지는 최대 ${CMS_MAX_ITEM_IMAGES}장까지 등록할 수 있습니다.`);
  return images.map((x, i) => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) throw new BadRequestException(`images[${i}]: 객체여야 합니다.`);
    const o = x as Record<string, unknown>;
    for (const k of Object.keys(o)) if (!['url', 'alt', 'caption'].includes(k)) throw new BadRequestException(`images[${i}].${k}: 허용되지 않은 필드입니다.`);
    if (typeof o.url !== 'string' || !o.url || o.url.length > 1000 || !isCmsImageUrl(o.url)) {
      throw new BadRequestException(`images[${i}].url: 이미지 주소는 업로드한 이미지 또는 http(s) 주소여야 합니다.`);
    }
    const out: Record<string, string> = { url: o.url };
    for (const k of ['alt', 'caption'] as const) {
      const v = o[k];
      if (v === undefined || v === null || v === '') continue;
      if (typeof v !== 'string' || v.length > 300) throw new BadRequestException(`images[${i}].${k}: 300자 이하 문자열이어야 합니다.`);
      out[k] = v;
    }
    return out;
  });
}
