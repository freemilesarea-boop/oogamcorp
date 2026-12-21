import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type { AuthContext } from '../../common/auth/auth.types';
import { decodeBody, fetchHtml, PreviewFetchError, validateTarget, type FetchOptions } from '../link-preview/link-preview.service';
import { parseArticle, type ArticleDraft } from './article-import';
import { MediaService } from './media.service';

export interface ArticleImportResult extends Omit<ArticleDraft, 'imageUrl'> {
  /** 우리 저장소로 옮겨 온 대표 이미지 (실패하면 null) */
  coverImageUrl: string | null;
}

const IMAGE_TYPES = /^image\/(jpeg|jpg|pjpeg|png|webp|gif)\b/i;

/**
 * 기사 주소로 뉴스·인사이트 채우기.
 * 서버가 기사 페이지를 대신 열어 제목·요약·언론사·날짜·대표 이미지를 읽는다 (본문 전문은 가져오지 않음).
 * 가져오기는 링크 미리보기와 같은 SSRF 방어(사설망 차단·리다이렉트마다 재검사·크기·시간 제한)를 쓴다.
 * 대표 이미지는 언론사 서버를 직접 가리키면 핫링크 차단으로 깨지기 쉬워, 받아서 이미지 업로드와 같은 경로(WebP 재인코딩)로 저장한다.
 */
@Injectable()
export class ArticleImportService {
  private readonly logger = new Logger(ArticleImportService.name);
  /** 테스트에서만 바꾸는 가져오기 옵션 */
  fetchOptions: FetchOptions = {};

  constructor(private readonly media: MediaService) {}

  async import(auth: AuthContext, raw: string): Promise<ArticleImportResult> {
    const input = (raw ?? '').trim();
    if (!input || input.length > 2048) throw new BadRequestException('기사 주소를 입력하세요.');
    let target: URL;
    try {
      target = validateTarget(input, this.fetchOptions.isAllowed, this.fetchOptions.allowedPorts);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    let draft: ArticleDraft;
    try {
      const res = await fetchHtml(target.toString(), { timeoutMs: 8_000, ...this.fetchOptions });
      if (!res.body.length) throw new PreviewFetchError('기사 페이지가 아닙니다.');
      draft = parseArticle(decodeBody(res.body, res.contentType), res.url);
    } catch (e) {
      this.logger.debug(`기사 가져오기 실패: ${(e as Error).message}`);
      throw new BadRequestException(
        e instanceof PreviewFetchError && /허용되지 않는|올바른 주소|http\(s\)|계정 정보|포트/.test(e.message)
          ? e.message
          : '기사를 읽어오지 못했습니다. 언론사가 자동 접근을 막았을 수 있어요. 직접 입력해 주세요.',
      );
    }
    if (!draft.title) throw new BadRequestException('기사 제목을 찾지 못했습니다. 직접 입력해 주세요.');
    const { imageUrl, ...rest } = draft;
    return { ...rest, coverImageUrl: imageUrl ? await this.copyImage(auth, imageUrl, draft.title) : null };
  }

  private async copyImage(auth: AuthContext, url: string, alt: string): Promise<string | null> {
    try {
      const res = await fetchHtml(url, { timeoutMs: 8_000, maxBytes: this.media.maxBytes(), ...this.fetchOptions, contentTypes: IMAGE_TYPES });
      if (!res.body.length || res.body.length >= this.media.maxBytes()) return null;
      const saved = await this.media.upload(auth, { buffer: res.body, size: res.body.length, originalname: 'article-cover' }, alt);
      return saved.url;
    } catch (e) {
      this.logger.debug(`기사 대표 이미지 저장 실패: ${(e as Error).message}`);
      return null;
    }
  }
}
