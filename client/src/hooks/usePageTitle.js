import { useEffect } from 'react';

export function usePageTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} · Krikbuzz Live` : 'Krikbuzz Live';
  }, [title]);
}
