export type MemberProfile = {
  id: string;
  displayName: string;
  createdAt?: string;
  updatedAt?: string;
};

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');

export async function fetchMemberProfile(id: string): Promise<MemberProfile | null> {
  const response = await fetch(`${apiBaseUrl}/api/members/${encodeURIComponent(id)}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Member fetch failed: ${response.status}`);
  return response.json() as Promise<MemberProfile>;
}

export async function saveMemberProfile(profile: Pick<MemberProfile, 'id' | 'displayName'>): Promise<void> {
  const response = await fetch(`${apiBaseUrl}/api/members/${encodeURIComponent(profile.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: profile.displayName }),
  });
  if (!response.ok) throw new Error(`Member save failed: ${response.status}`);
}
