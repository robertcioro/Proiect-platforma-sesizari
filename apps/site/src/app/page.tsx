import {
  Compare,
  Configurator,
  PanelDemo,
  ProofReports,
  Roles,
  Steps,
} from '../components/interactive';
import {
  Audience,
  Bento,
  CitizenSearch,
  Contact,
  Faq,
  Footer,
  Header,
  Hero,
  Security,
  Start,
  TryItLabel,
} from '../components/sections';
import {
  contactEmail,
  contactFormEnabled,
  portalUrl,
  productBrand,
  productName,
} from '../lib/config';

/** Site-ul de prezentare, în ordinea stabilită: ce e, de ce, ce primiți, cum, încercați, sigur, start. */
export default async function HomePage() {
  const brand = { name: await productName(), hasLogo: Boolean(await productBrand()) };
  return (
    <div className="site">
      <div className="site__grid" aria-hidden="true" />
      <Header brand={brand} />
      <main id="continut">
        <Hero />
        <Audience />
        <CitizenSearch portal={await portalUrl()} />
        <Compare product={brand.name} />
        <Bento />
        <Steps />
        <Roles />
        <TryItLabel />
        <Configurator />
        <PanelDemo />
        <ProofReports />
        <Security />
        <Start />
        <Faq />
        <Contact email={await contactEmail()} form={await contactFormEnabled()} />
      </main>
      <Footer brand={brand} />
    </div>
  );
}
