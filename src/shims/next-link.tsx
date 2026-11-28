import React from 'react';

export interface LinkProps extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string;
  children?: React.ReactNode;
}

const SPA_INTERNAL_ROUTES = new Set(['/', '/privacy', '/terms', '/account/delete']);

export default function Link({ href, children, className, onClick, target, ...props }: LinkProps) {
  return (
    <a
      href={href}
      target={target}
      className={className}
      onClick={(e) => {
        if (onClick) onClick(e);
        if (
          !e.defaultPrevented &&
          !target &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.shiftKey &&
          !e.altKey &&
          e.button === 0 &&
          SPA_INTERNAL_ROUTES.has(href) &&
          typeof window !== 'undefined'
        ) {
          e.preventDefault();
          if (window.location.pathname !== href) {
            window.history.pushState({}, '', href);
            window.dispatchEvent(new PopStateEvent('popstate'));
            window.scrollTo({ top: 0, behavior: 'auto' });
          }
        }
      }}
      {...props}
    >
      {children}
    </a>
  );
}

export { Link };
