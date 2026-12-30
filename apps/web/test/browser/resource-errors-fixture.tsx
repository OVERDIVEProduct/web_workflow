import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { BrowserRouter } from 'react-router';
import { Suspense } from 'react';
import ResourceRouteGuard from '../../src/features/errors/ResourceRouteGuard';
import { usePreferences, updatePreferences } from '../../src/features/preferences/preferences';
import { t } from '../../src/features/preferences/translations';
import '../../src/styles/global.css';
import '../../src/styles/workspacePages.css';

const params = new URLSearchParams(location.search);
history.replaceState({}, '', params.get('path') || '/projects/fixture/boards');
Object.assign(window, { setTestLanguage: updatePreferences });
function Draft() {
  const { language } = usePreferences();
  const [value, setValue] = useState('');
  return <textarea data-testid="draft" aria-label={t(language,'projectDescriptionOptional')} value={value} onChange={event => setValue(event.target.value)} />;
}
createRoot(document.getElementById('root')!).render(<BrowserRouter><Suspense fallback={null}>
  <ResourceRouteGuard><Draft /></ResourceRouteGuard>
</Suspense></BrowserRouter>);
