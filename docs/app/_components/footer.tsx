import Link from 'next/link';
import { GITHUB_URL, NPM_URL } from './shared';

interface FooterLink {
  label: string;
  href: string;
}

const COLUMNS: { title: string; links: FooterLink[] }[] = [
  {
    title: 'Documentation',
    links: [
      { label: 'Introduction', href: '/docs/introduction' },
      { label: 'Quick Start', href: '/docs/quick-start' },
      { label: 'Workflow', href: '/docs/concepts/workflow-definition' },
      { label: 'Adapters', href: '/docs/api-reference/adapters' },
    ],
  },
  {
    title: 'Resources',
    links: [
      { label: 'Examples', href: '/docs/examples/lambda-order-state-machine' },
      { label: 'API Reference', href: '/docs/api-reference/workflow-module' },
      { label: 'GitHub', href: GITHUB_URL },
      { label: 'npm', href: NPM_URL },
    ],
  },
  {
    title: 'More',
    links: [
      { label: 'Contributing', href: `${GITHUB_URL}/blob/main/CONTRIBUTING.md` },
      { label: 'Changelog', href: `${GITHUB_URL}/blob/main/CHANGELOG.md` },
      { label: 'License', href: `${GITHUB_URL}/blob/main/LICENSE` },
    ],
  },
];

const LINK_CLASS = 'py-2.5 text-[15px] text-nf-muted no-underline transition-colors hover:text-nf-text';

function FooterItem({ label, href }: FooterLink) {
  if (href.startsWith('/')) {
    return (
      <Link href={href} className={LINK_CLASS}>
        {label}
      </Link>
    );
  }
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
      {label}
    </a>
  );
}

export function Footer() {
  return (
    <footer className="border-t border-nf-hairline">
      <div className="mx-auto w-full max-w-[1344px] px-5 pb-10 pt-14 sm:px-8 lg:px-12">
        <div className="flex flex-wrap justify-between gap-x-16 gap-y-10">
          <div className="max-w-[360px]">
            <div className="flex items-center gap-2.5 text-[17px] font-semibold">
              <img src="/img/logo.jpeg" alt="" width={30} height={30} className="rounded-[7px]" />
              NestflowJS
            </div>
            <p className="mt-3.5 text-[15px] text-nf-muted">Workflow and state machine for NestJS.</p>
          </div>
          <div className="flex flex-wrap gap-x-[72px] gap-y-8">
            {COLUMNS.map((column) => (
              <nav key={column.title} aria-label={column.title} className="flex flex-col">
                <h3 className="mb-1.5 text-[13px] font-normal text-nf-dim">{column.title}</h3>
                {column.links.map((link) => (
                  <FooterItem key={link.label} {...link} />
                ))}
              </nav>
            ))}
          </div>
        </div>
        <p className="mt-12 border-t border-nf-hairline pt-5 text-[13px] text-nf-dim">
          Copyright © {new Date().getFullYear()} Thomas Do (tung-dnt). Built with Fumadocs.
        </p>
      </div>
    </footer>
  );
}
