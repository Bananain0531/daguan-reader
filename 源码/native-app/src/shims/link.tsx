import {forwardRef, type AnchorHTMLAttributes, type MouseEvent} from 'react';
import {navigate} from '../router';
type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {href: string | {pathname?: string; query?: Record<string, string>}; replace?: boolean; prefetch?: boolean; scroll?: boolean};
export default forwardRef<HTMLAnchorElement, Props>(function Link({href, replace, prefetch: _prefetch, scroll: _scroll, onClick, ...props}, ref) {
  const destination = typeof href === 'string' ? href : (href.pathname || '/') + (href.query ? '?' + new URLSearchParams(href.query).toString() : '');
  function click(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (!event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && (!props.target || props.target === '_self') && !props.download) {event.preventDefault();navigate(destination, replace);}
  }
  return <a {...props} ref={ref} href={destination} onClick={click}/>;
});
