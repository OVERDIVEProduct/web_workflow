import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import ProfilePage from '../../src/pages/ProfilePage';
import '../../src/styles/global.css';
const root = createRoot(document.getElementById('app')!);
root.render(<MemoryRouter initialEntries={['/profile']}><ProfilePage /></MemoryRouter>);
Object.assign(window, { avatarFixtureRoot: root });
