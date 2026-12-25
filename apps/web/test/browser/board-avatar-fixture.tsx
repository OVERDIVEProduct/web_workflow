import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { Avatar, CurrentCommentAvatar } from '../../src/features/workflow/comments/BoardComments';
import { boardAvatarSource } from '../../src/features/workflow/api/workflowApi';

export function mountAvatars() {
  const host = document.body.appendChild(document.createElement('div'));
  host.id = 'avatar-probe';
  const root = createRoot(host);
  const peer = '00000000-0000-4000-8000-000000000001';
  return ({ viewer = '00000000-0000-4000-8000-000000000002', board = 'board-A', version = 0, online = true, sequence = 0 }) => {
    const avatarUrl = version ? boardAvatarSource(board, peer, version) : undefined;
    const collaborators = online ? [{ accountId: peer, clientId: 1, name: 'B', isSelf: false, avatarUrl }] : [];
    flushSync(() => root.render(
      <CurrentCommentAvatar.Provider key={sequence} value={{ boardId: board, authorId: 'account:' + viewer, collaborators }}>
        <Avatar author={{ id: 'account:' + viewer, name: viewer }} />
        {[0, 1, 2].map(i => <Avatar key={i} author={{ id: 'account:' + peer, name: 'B' }} />)}
      </CurrentCommentAvatar.Provider>
    ));
  };
}
