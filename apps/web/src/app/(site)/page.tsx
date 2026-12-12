import type { Metadata } from 'next';
import { getHome, getSite, seoMetadata } from '@/components/site/data';
import { HomeSections, toAreaCards } from '@/components/site/home-sections';
import { JsonLd } from '@/components/site/json-ld';
import { organizationJsonLd, websiteJsonLd } from '@/components/site/seo';
import { siteUrl } from '@/lib/server-api';


export async function generateMetadata(): Promise<Metadata> {
  const home = await getHome();
  return seoMetadata({
    seo: home?.page?.seo,
    fallbackTitle: 'OOGAM — Ideas Become Impact.',
    fallbackDescription: home?.page?.content.intro?.body ?? 'OOGAM — AI Education. AI Music Media. AI Technology.',
    path: '/',
  });
}

export default async function HomePage() {
  const [home, site] = await Promise.all([getHome(), getSite()]);
  const content = home?.page?.content;
  const name = site?.name ?? 'OOGAM';
  const description = site?.seo?.description || home?.page?.seo?.description || 'OOGAM — AI Education. AI Music Media. AI Technology.';
  return (
    <>
      <JsonLd data={[organizationJsonLd({ name, base: siteUrl, settings: site?.footer, description }), websiteJsonLd({ name, base: siteUrl, description })]} />
      <HomeSections
        content={content}
        name={name}
        businessAreas={home?.businessAreas?.length ? home.businessAreas : toAreaCards(content?.business)}
        brands={home?.brands ?? []}
        featured={home?.featured ?? []}
        news={home?.news ?? []}
      />
      <div className="h-16 md:h-24" />
    </>
  );
}
