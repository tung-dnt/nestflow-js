import { HomeLayout } from 'fumadocs-ui/layouts/home';
import { baseOptions } from '@/lib/layout.shared';
import { Adapters } from './_components/adapters';
import { Cta } from './_components/cta';
import { Fit } from './_components/fit';
import { Footer } from './_components/footer';
import { Hero } from './_components/hero';
import { Reliability } from './_components/reliability';
import { GITHUB_URL, GitHubIcon } from './_components/shared';
import { TransitionSteps } from './_components/transition-steps';

export default function HomePage() {
  const base = baseOptions();

  return (
    // The landing page is dark in both themes, so `dark` scopes the tokens and the theme switch is hidden here.
    <HomeLayout
      {...base}
      className="dark nf-landing"
      themeSwitch={{ enabled: false }}
      links={[
        ...(base.links ?? []),
        { type: 'icon', text: 'GitHub', label: 'GitHub', url: GITHUB_URL, external: true, icon: <GitHubIcon /> },
      ]}
    >
      <Hero />
      <Adapters />
      <TransitionSteps />
      <Reliability />
      <Fit />
      <Cta />
      <Footer />
    </HomeLayout>
  );
}
