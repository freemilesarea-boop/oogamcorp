'use client';

import { BookOpen, Cpu, Headphones, Music2, Play, Radio, Sparkles, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

/** 히어로 오른쪽 '브랜드 화면' — 게시된 브랜드를 차례로 보여 준다 (장식용, 화면 읽기 프로그램에서는 숨김) */
export interface ShowcaseBrand {
  slug: string;
  name: string;
  category?: string | null;
  tagline?: string | null;
}

type Row = { label: string; value: string; on?: boolean };
interface Preset {
  /** 화면 위 주황 칩·한 줄 소개 (시안 문구) */
  chip?: string;
  sub?: string;
  icon: typeof Music2;
  cardKicker: string;
  cardTitle: string;
  kind: 'eq' | 'chapters' | 'clock' | 'gen' | 'chips' | 'stat';
  chips?: string[];
  listKicker: string;
  listHint: string;
  listTitle: string;
  rows: Row[];
}

/** 브랜드별 장식 화면 (주소 이름 기준). 모르는 브랜드는 기본 화면 */
const PRESETS: Record<string, Preset> = {
  deutda: {
    chip: '오디오 콘텐츠', sub: 'AI 매장음악 구독 · 저작권료와 공연권료까지 월 구독료에 포함',
    icon: Headphones, cardKicker: '매장 플레이어 · 카페', cardTitle: '시간대별 자동 재생', kind: 'eq',
    listKicker: '안내방송 · 분리 송출', listHint: '저작권료·공연권료 포함', listTitle: '공간마다 따로 송출',
    rows: [{ label: '홀', value: '브랜드 플레이어', on: true }, { label: '포장 대기', value: '안내방송 · 정한 시간 자동 송출' }, { label: '테라스', value: '매장 플레이어' }, { label: '다점포', value: '전 매장 같은 플레이리스트' }],
  },
  'srr-ai': {
    chip: 'AI 교육', sub: 'AI 실전 교육 플랫폼 · 보고, 따라 하고, 바로 써 보기',
    icon: BookOpen, cardKicker: 'SRR AI · 실전 강의', cardTitle: 'Chapter 3 · 따라 하며 만들기', kind: 'chapters',
    listKicker: '실습 과제', listHint: '단계별', listTitle: '배운 걸 바로 써 보기',
    rows: [{ label: '과제 1 · 기초 실습', value: '완료' }, { label: '과제 2 · 응용 실습', value: '완료' }, { label: '과제 3 · 결과물 제출', value: '진행 중', on: true }],
  },
  '247streams': {
    chip: '스트리밍 솔루션', sub: '24시간 라이브 스트리밍 자동 송출 플랫폼',
    icon: Radio, cardKicker: '자동 송출 중', cardTitle: 'LIVE 24/7', kind: 'clock',
    listKicker: '송출 스케줄', listHint: '끊김 없이', listTitle: '24시간 자동 편성',
    rows: [{ label: '00:00 · Sleep Lo-fi', value: '송출 완료' }, { label: '06:00 · Morning Café', value: '송출 완료' }, { label: '12:00 · Focus Jazz', value: '송출 중', on: true }, { label: '18:00 · Evening Chill', value: '예약' }],
  },
  'boorda-ai': {
    chip: 'AI 음악 생성', sub: '생성형 AI 기반 음악 창작 플랫폼',
    icon: Music2, cardKicker: '프롬프트', cardTitle: '새벽 감성의 시티팝, 여성 보컬, 신스 베이스', kind: 'gen',
    listKicker: '생성 결과', listHint: '마음에 드는 곡 선택', listTitle: '버전 비교',
    rows: [{ label: 'A · 새벽 감성 시티팝', value: '3:30', on: true }, { label: 'B · 새벽 감성 시티팝', value: '3:12' }, { label: 'C · 새벽 감성 시티팝', value: '3:41' }],
  },
  e2um: {
    chip: 'MCN', sub: '크리에이터 채널을 함께 키우는 MCN',
    icon: Users, cardKicker: '채널 성장 관리', cardTitle: '기획 · 제작 · 수익화', kind: 'chips', chips: ['콘텐츠 기획', '음원 지원', '수익 관리'],
    listKicker: 'MCN 이음 · 크리에이터', listHint: '채널 성장', listTitle: '함께하는 채널',
    rows: [{ label: '크리에이터 A', value: '음악 채널' }, { label: '크리에이터 B', value: '플레이리스트' }, { label: '크리에이터 C', value: '교육 채널' }],
  },
};

/** 시안 순서 */
const ORDER = ['deutda', 'srr-ai', '247streams', 'boorda-ai', 'e2um'];

/** 첫 화면: AI 음원 수익화 강의 (브랜드가 아닌 대표 강의) */
const LECTURE: { item: ShowcaseBrand; preset: Preset } = {
  item: { slug: 'ai-music-course', name: 'AI 음원 수익화 강의', category: 'AI 교육', tagline: '정책부터 수익 구조까지 배우는 실전 강의' },
  preset: {
    chip: 'AI 교육', sub: '정책부터 수익 구조까지 배우는 실전 강의',
    icon: BookOpen, cardKicker: '강의 현황', cardTitle: '1,000명+', kind: 'stat',
    listKicker: '온라인 강의 · 커리큘럼', listHint: '4단계', listTitle: 'AI 음원 수익화 강의',
    rows: [
      { label: '01 · 유통사·DSP·유튜브 정책', value: '가장 먼저', on: true }, { label: '02 · AI로 내 노래 만들기', value: '프롬프트 실습' },
      { label: '03 · 유튜브 플레이리스트 채널', value: '채널 운영' }, { label: '04 · 음원 발매와 스트리밍 수익', value: '수익화' },
    ],
  },
};

/** 보여 줄 화면 목록: 강의 + 시안에 있는 브랜드(게시된 것만, 시안 순서). 시안 브랜드가 하나도 없으면 게시된 브랜드 전부 */
export function showcaseItems(brands: ShowcaseBrand[]): { item: ShowcaseBrand; label: string; preset: Preset }[] {
  const known = ORDER.map((slug) => brands.find((b) => b.slug === slug)).filter((b): b is ShowcaseBrand => !!b);
  if (!known.length) return brands.slice(0, 6).map((b) => ({ item: b, label: b.name, preset: presetFor(b, brands) }));
  return [{ ...LECTURE, label: 'AI 교육' }, ...known.map((b) => ({ item: b, label: b.name, preset: PRESETS[b.slug] }))];
}

function presetFor(b: ShowcaseBrand, all: ShowcaseBrand[]): Preset {
  const known = PRESETS[b.slug];
  if (known) return known;
  return {
    icon: Sparkles, cardKicker: b.category || 'OOGAM', cardTitle: b.tagline || b.name, kind: 'chips', chips: [b.category || 'AI'].filter(Boolean),
    listKicker: 'OOGAM 브랜드', listHint: `${all.length}개 서비스`, listTitle: '함께 운영하는 서비스',
    rows: all.filter((x) => x.slug !== b.slug).slice(0, 3).map((x) => ({ label: x.name, value: x.category || '' })),
  };
}

const HOLD_MS = 4200;

function useTick(ms: number, enabled: boolean) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const t = setInterval(() => setN((v) => v + 1), ms);
    return () => clearInterval(t);
  }, [ms, enabled]);
  return n;
}

function useReducedMotion() {
  const [r, setR] = useState(false);
  useEffect(() => {
    const q = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setR(q.matches);
    on();
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
  return r;
}

const EQ = [0.55, 0.9, 0.4, 1, 0.7, 0.5, 0.85, 0.35, 0.95, 0.6, 0.75, 0.45, 0.9, 0.5, 0.8, 0.65];

function Eq({ count = 16, className }: { count?: number; className?: string }) {
  return (
    <div className={cn('flex h-8 items-end gap-[3px]', className)}>
      {EQ.slice(0, count).map((h, i) => (
        <span key={i} className="animate-eq w-full rounded-[2px] bg-accent" style={{ height: `${h * 100}%`, animationDelay: `${(i % 7) * -0.17}s` }} />
      ))}
    </div>
  );
}

function Clock() {
  const [s, setS] = useState(86352);
  useEffect(() => {
    const t = setInterval(() => setS((v) => v + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const p = (n: number) => String(n).padStart(2, '0');
  return <span className="font-mono text-2xl font-bold tabular-nums tracking-tight">{p(Math.floor(s / 3600) % 24)}:{p(Math.floor(s / 60) % 60)}:{p(s % 60)}</span>;
}

function InfoCard({ p }: { p: Preset }) {
  return (
    <div className="flex flex-col rounded-2xl border border-white/10 bg-white/[0.03] p-5">
      <span className="text-xs text-white/55">{p.cardKicker}</span>
      <span className={cn('mt-1.5 font-bold leading-snug', p.kind === 'stat' ? 'text-3xl tracking-[-0.03em]' : 'text-[15px]')}>{p.cardTitle}</span>
      <div className="mt-auto pt-4">
        {p.kind === 'eq' && <Eq />}
        {p.kind === 'stat' && (
          <div className="space-y-1">
            <p className="text-xs text-white/55">누적 수강생</p>
            <p className="pt-2 text-2xl font-extrabold tracking-[-0.03em]">8기</p>
            <p className="text-xs text-white/55">AI 음악 교육 운영</p>
          </div>
        )}
        {p.kind === 'clock' && (
          <div className="space-y-2">
            <Clock />
            <div className="flex h-3 gap-[3px]">{Array.from({ length: 16 }, (_, i) => <span key={i} className={cn('flex-1 rounded-[2px]', i === 9 ? 'bg-white/20' : 'bg-accent')} />)}</div>
          </div>
        )}
        {p.kind === 'chapters' && (
          <div className="space-y-2">
            <div className="flex gap-1">{Array.from({ length: 6 }, (_, i) => <span key={i} className={cn('h-1.5 flex-1 rounded-full', i < 3 ? 'bg-accent' : 'bg-white/15')} />)}</div>
            <p className="text-xs text-white/55">3 / 6 챕터 진행</p>
          </div>
        )}
        {p.kind === 'gen' && (
          <div className="space-y-2">
            <div className="flex justify-between text-xs text-white/55"><span>생성 중…</span><span className="text-accent">72%</span></div>
            <div className="h-1.5 rounded-full bg-white/15"><div className="h-full w-[72%] animate-soft-pulse rounded-full bg-accent" /></div>
          </div>
        )}
        {p.kind === 'chips' && (
          <div className="flex flex-wrap gap-1.5">
            {(p.chips ?? []).map((c, i) => <span key={c} className={cn('rounded-full border px-2.5 py-1 text-xs', i === 0 ? 'border-accent text-accent' : 'border-white/20 text-white/75')}>{c}</span>)}
          </div>
        )}
      </div>
    </div>
  );
}

function Orbit({ icon: Icon }: { icon: Preset['icon'] }) {
  const sat = [Play, Music2, Cpu, Sparkles];
  return (
    <div className="relative flex items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-[radial-gradient(circle_at_50%_50%,rgba(255,77,28,0.22),transparent_62%)]">
      <div aria-hidden className="absolute inset-0 opacity-30 [background-image:radial-gradient(rgba(255,255,255,0.25)_1px,transparent_1px)] [background-size:14px_14px]" />
      <div className="relative grid size-40 place-items-center">
        <span className="absolute inset-0 rounded-full border border-dashed border-white/15" />
        {sat.map((S, i) => (
          <span key={i} className="absolute grid size-9 place-items-center rounded-full border border-white/25 bg-umber" style={{ top: i < 2 ? '2%' : undefined, bottom: i >= 2 ? '2%' : undefined, left: i % 2 === 0 ? '2%' : undefined, right: i % 2 === 1 ? '2%' : undefined }}>
            <S className="size-4 animate-soft-pulse text-accent" style={{ animationDelay: `${i * 0.4}s` }} />
          </span>
        ))}
        <span className="grid size-16 place-items-center rounded-full bg-accent shadow-[0_0_0_10px_rgba(255,77,28,0.18)]">
          <Icon className="size-7 text-umber" />
        </span>
      </div>
    </div>
  );
}

export function HeroShowcase({ brands }: { brands: ShowcaseBrand[] }) {
  const list = showcaseItems(brands);
  const reduced = useReducedMotion();
  const tick = useTick(HOLD_MS, list.length > 1 && !reduced);
  if (!list.length) return null;
  const cur = tick % list.length;
  return (
    <div aria-hidden data-testid="hero-showcase" className="overflow-hidden rounded-[22px] border border-white/10 bg-umber-2/90 shadow-[0_40px_120px_-40px_rgba(255,77,28,0.35)]">
      <div className="flex h-11 items-center gap-2 border-b border-white/10 px-5">
        <span className="size-2.5 rounded-full bg-accent" />
        <span className="size-2.5 rounded-full bg-white/20" />
        <span className="size-2.5 rounded-full bg-white/20" />
        <span className="mx-auto rounded-md bg-white/[0.06] px-14 py-1 text-xs text-white/55">oogam.co.kr</span>
      </div>
      <div className="grid grid-cols-[190px_minmax(0,1fr)]">
        <div className="border-r border-white/10 px-6 py-7">
          <p className="text-lg font-extrabold tracking-[-0.03em]">OOGAM</p>
          <ul className="mt-6 space-y-4 text-sm">
            {list.map(({ item, label }, i) => (
              <li key={item.slug} className={cn('flex items-center gap-2 font-semibold transition-colors duration-500', i === cur ? 'text-white' : 'text-white/45')}>
                <span className={cn('size-1.5 rounded-full transition-colors duration-500', i === cur ? 'bg-accent' : 'bg-transparent')} />
                <span className="truncate">{label}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="relative min-h-[580px]">
          {list.map(({ item: b, preset: p }, i) => {
            const on = i === cur;
            const chip = p.chip ?? b.category;
            const sub = p.sub ?? b.tagline;
            return (
              <div
                key={b.slug}
                className={cn('absolute inset-0 flex flex-col gap-4 p-7 transition-[opacity,transform] duration-700 ease-[var(--ease-out-expo)]', on ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-3 opacity-0')}
              >
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <span className="tabular-nums text-accent">{String(i + 1).padStart(2, '0')}</span>
                    {chip && <span className="rounded-full bg-accent px-2.5 py-1 text-umber">{chip}</span>}
                  </div>
                  <p className="mt-3 text-[26px] font-extrabold tracking-[-0.03em]">{b.name}</p>
                  {sub && <p className="mt-1 line-clamp-1 text-sm text-white/60">{sub}</p>}
                </div>
                <div className="grid flex-1 grid-cols-2 gap-4">
                  <Orbit icon={p.icon} />
                  <InfoCard p={p} />
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-white/55">{p.listKicker}</span>
                    <span className="rounded-full border border-accent px-2.5 py-0.5 text-accent">{p.listHint}</span>
                  </div>
                  <p className="mt-1.5 text-[15px] font-bold">{p.listTitle}</p>
                  <ul className="mt-3 divide-y divide-white/10 text-sm">
                    {p.rows.map((r) => (
                      <li key={r.label} className="flex items-center justify-between gap-3 py-2">
                        <span className="flex min-w-0 items-center gap-2"><span className={cn('size-1.5 shrink-0 rounded-full', r.on ? 'bg-accent' : 'bg-white/25')} /><span className="truncate">{r.label}</span></span>
                        <span className={cn('shrink-0 text-xs', r.on ? 'font-semibold text-accent' : 'text-white/50')}>{r.value}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
