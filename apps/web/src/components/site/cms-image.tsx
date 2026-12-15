'use client';
import Image from 'next/image';
import { createContext, useContext } from 'react';
import { imageSource } from './image-source';

/** 업로드 이미지 정보 (공개 /site 응답의 media: 게시 콘텐츠가 참조하는 이미지만) */
export type MediaInfo = Record<string, { alt: string | null; width: number; height: number }>;

const MediaContext = createContext<MediaInfo>({});

/** 공개 레이아웃에서 업로드 이미지의 대체 텍스트·원본 크기를 하위 이미지에 제공 */
export function MediaProvider({ media, children }: { media?: MediaInfo | null; children: React.ReactNode }) {
  return <MediaContext.Provider value={media ?? {}}>{children}</MediaContext.Provider>;
}

interface Props {
  src: string;
  /** 업로드 시 입력한 대체 텍스트가 없을 때 사용할 문구 */
  alt: string;
  className?: string;
  /** 반응형 크기 힌트 (기본 100vw) */
  sizes?: string;
  /** 첫 화면(LCP) 이미지: 즉시 로딩 + 높은 우선순위 */
  priority?: boolean;
  /** 부모 박스를 채움 (부모는 relative/absolute) */
  fill?: boolean;
  /** 장식용: 항상 alt="" (보조기기에서 읽지 않음) */
  decorative?: boolean;
  /** true: 넘겨준 alt 를 업로드 시 대체 텍스트보다 우선 (갤러리 이미지별 설명) */
  preferAlt?: boolean;
  /** 원본 크기를 모를 때의 기본 비율 */
  width?: number;
  height?: number;
}

/**
 * CMS 이미지 — next/image. 업로드 저장소 이미지는 AVIF/WebP·리사이즈 최적화, 그 밖의 외부 URL 은 원본 그대로.
 * 첫 화면 밖 이미지는 지연 로딩, 너비·높이를 지정해 레이아웃 이동(CLS)을 막는다.
 */
export function CmsImage({ src, alt, className, sizes = '100vw', priority, fill, decorative, preferAlt, width = 1600, height = 900 }: Props) {
  const media = useContext(MediaContext);
  const source = imageSource(src, process.env.CMS_IMAGE_HOSTS);
  if (!source) return null;
  const info = media[src];
  const altText = decorative ? '' : preferAlt ? alt.trim() || info?.alt?.trim() || '' : info?.alt?.trim() || alt;
  const common = { src: source.src, className, sizes, priority, unoptimized: !source.optimize, referrerPolicy: 'no-referrer' as const };
  if (fill) return <Image {...common} alt={altText} fill />;
  return <Image {...common} alt={altText} width={info?.width || width} height={info?.height || height} />;
}
