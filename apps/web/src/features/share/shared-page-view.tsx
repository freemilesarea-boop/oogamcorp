import { notFound } from 'next/navigation';
import type { ShareResult } from '@/lib/share-server';
import '@/features/docs/rendered.css';
import { SharePasswordForm } from './password-form';

const kstDate = (iso: string) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(iso));

/**
 * 공개 웹 공유 보기 (서버 렌더링, 읽기 전용). 본문 HTML 은 API 가 저장된 내용으로 만들어 모든 텍스트를 이스케이프하고
 * 허용 목록 밖 블록은 자리표시자로 바꾼 결과다 (page-render.ts). 공동 편집 연결·로그인·사내 메뉴 없음.
 */
export function SharedPageView({ result, token }: { result: ShareResult; token: string }) {
  if (result.kind === 'notfound') notFound();
  if (result.kind === 'password') return <main className="min-h-screen bg-white px-4 text-gray-900"><SharePasswordForm token={token} /></main>;
  if (result.kind === 'error') {
    return <main className="flex min-h-screen items-center justify-center bg-white px-4 text-sm text-gray-600">페이지를 불러오지 못했습니다. 잠시 후 다시 시도하세요.</main>;
  }
  const p = result.page;
  return (
    <div className="min-h-screen bg-white text-gray-900">
      <header className="sticky top-0 z-10 border-b border-gray-100 bg-white/90 backdrop-blur">
        <nav aria-label="문서 경로" className="mx-auto flex max-w-5xl items-center gap-1 overflow-x-auto whitespace-nowrap px-4 py-2.5 text-sm text-gray-600">
          {p.breadcrumbs.map((b) => (
            <span key={b.href} className="flex items-center gap-1">
              <a href={b.href} className="hover:text-gray-900">{b.icon ? `${b.icon} ` : ''}{b.title}</a>
              <span aria-hidden>/</span>
            </span>
          ))}
          <span className="truncate font-medium text-gray-900">{p.icon ? `${p.icon} ` : ''}{p.title}</span>
        </nav>
      </header>
      {p.coverUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={p.coverUrl} alt="" className="h-40 w-full object-cover sm:h-56" />
      )}
      <main className={`mx-auto px-4 py-10 sm:px-6 ${p.fullWidth ? 'max-w-none sm:px-12' : 'max-w-3xl'}`}>
        <h1 className="text-3xl font-bold leading-tight tracking-tight md:text-4xl">{p.icon ? <span className="mr-2">{p.icon}</span> : null}{p.title}</h1>
        <p className="mt-2 text-xs text-gray-500">마지막 수정 {kstDate(p.updatedAt)}</p>
        <div className={`rendered-doc mt-8 ${p.smallText ? 'rendered-small' : ''}`} data-testid="shared-content" dangerouslySetInnerHTML={{ __html: p.html }} />
        {p.children.length > 0 && (
          <section aria-label="하위 페이지" className="mt-12 border-t border-gray-100 pt-4">
            <h2 className="mb-2 text-xs font-semibold text-gray-500">하위 페이지</h2>
            <ul className="space-y-1">
              {p.children.map((c) => (
                <li key={c.id}><a href={c.href} className="inline-flex items-center gap-1.5 rounded px-1 py-0.5 hover:bg-gray-100"><span aria-hidden>{c.icon ?? '📄'}</span>{c.title}</a></li>
              ))}
            </ul>
          </section>
        )}
      </main>
      <footer className="pb-10 text-center text-[11px] text-gray-400">읽기 전용 공개 페이지</footer>
    </div>
  );
}
