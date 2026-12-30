import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useNavigate } from 'react-router';
import { PageTitles, usePageTitle } from '../../src/app/PageTitles';
import { updatePreferences } from '../../src/features/preferences/preferences';
import type { TranslationKey } from '../../src/features/preferences/translations';

function Screen() {
  const navigate = useNavigate();
  const [override, setOverride] = useState<{ key: TranslationKey; name?: string; nameOnly?: boolean }>();
  usePageTitle(override?.key ?? 'pageTitleBoards', override?.name, { enabled: Boolean(override), nameOnly: override?.nameOnly });
  Object.assign(window, {
    titleTest: { navigate, setOverride, updatePreferences },
  });
  return null;
}

createRoot(document.getElementById('root')!).render(<StrictMode><MemoryRouter><PageTitles><Screen /></PageTitles></MemoryRouter></StrictMode>);
