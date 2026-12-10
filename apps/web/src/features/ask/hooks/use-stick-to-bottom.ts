'use client';

import { useCallback, useEffect, useRef } from 'react';

/** How close to the bottom (px) still counts as "at the bottom". */
const THRESHOLD = 96;

function distanceFromBottom(): number {
  const page = document.scrollingElement ?? document.documentElement;
  return page.scrollHeight - page.scrollTop - page.clientHeight;
}

function scrollTop(): number {
  return (document.scrollingElement ?? document.documentElement).scrollTop;
}

function scrollToBottom(): void {
  const page = document.scrollingElement ?? document.documentElement;
  page.scrollTop = page.scrollHeight;
}

/**
 * Keeps the page scrolled to the bottom while `content` grows (a streaming answer), as long as
 * the reader is at the bottom: scrolling up to read stops it, scrolling back down resumes it.
 * `pin()` jumps to the bottom and follows again, e.g. when a question is sent.
 */
export function useStickToBottom<T extends HTMLElement>() {
  const content = useRef<T>(null);
  const following = useRef(true);

  useEffect(() => {
    let lastTop = scrollTop();
    // Only the reader scrolling *up* stops following. Content growing never does: the scroll
    // event of our own jump arrives a frame later, when the new message has already made the
    // page taller, and measuring "far from the bottom" then would stop following by mistake.
    const onScroll = () => {
      const top = scrollTop();
      if (distanceFromBottom() <= THRESHOLD) following.current = true;
      else if (top < lastTop) following.current = false;
      lastTop = top;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    const element = content.current;
    const observer = new ResizeObserver(() => {
      if (following.current) scrollToBottom();
    });
    if (element) observer.observe(element);
    return () => {
      window.removeEventListener('scroll', onScroll);
      observer.disconnect();
    };
  }, []);

  const pin = useCallback(() => {
    following.current = true;
    scrollToBottom();
  }, []);

  return { content, pin };
}
