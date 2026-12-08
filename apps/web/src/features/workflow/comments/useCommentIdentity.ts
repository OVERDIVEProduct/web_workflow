import { useEffect, useState } from "react";
import { apiBaseUrl } from "../../profile/api/apiBase";
import { accountAvatarVersionKey, getRegisteredAccountDetails } from "../../profile/api/registrationApi";
import { readTeamData, type Role } from "../../teams/teamStore";
import { getBoards } from "../boards";

function guestId() {
  const key = "overdrive:comment-guest-id";
  const stored = localStorage.getItem(key);
  if (stored) return stored;
  const id = crypto.randomUUID();
  localStorage.setItem(key, id);
  return id;
}

function commentRole(boardId: string, email: string | null, name?: string): Role {
  const board = getBoards().find(item => item.id === boardId);
  if (!board) return "檢視者";
  if (!board.projectId) {
    return board.owner === "self" && name && board.ownerName === name ? "擁有者" : "檢視者";
  }
  if (!email) return "檢視者";
  const { projects, teams } = readTeamData();
  const project = projects.find(item => item.id === board.projectId);
  const team = teams.find(item => item.id === project?.teamId);
  const matches = (value?: string) => value?.trim().toLowerCase() === email;
  if (matches(project?.ownerEmail) || matches(team?.ownerEmail)) return "擁有者";
  const external = project?.externalMembers?.find(member => matches(member.email));
  const assigned = Object.entries(project?.authorizedMemberRoles ?? {}).find(([address]) => matches(address));
  return assigned?.[1] ?? external?.role ?? team?.members.find(member => matches(member.email))?.role ?? "檢視者";
}

export function useCommentIdentity(boardId: string, presenceName?: string) {
  const account = getRegisteredAccountDetails();
  const accountId = account && localStorage.getItem("overdrive:registered-account-id");
  const [guest] = useState(guestId);
  const [thumbnail, setThumbnail] = useState<{ accountId: string; data: string | null }>();

  useEffect(() => {
    if (!accountId) return;
    let controller: AbortController | undefined;
    let image: HTMLImageElement | undefined;

    function refresh() {
      if (!accountId) return;
      controller?.abort();
      const request = new AbortController();
      controller = request;
      const save = (data: string | null) => {
        if (!request.signal.aborted) setThumbnail({ accountId, data });
      };
      void fetch(`${apiBaseUrl}/api/account/profile`, { credentials: "include", cache: "no-store", signal: request.signal })
        .then(async response => {
          if (!response.ok) { save(null); return; }
          const profile: { id?: string; hasAvatar?: boolean } = await response.json();
          if (request.signal.aborted) return;
          if (profile.id !== accountId || !profile.hasAvatar) { save(null); return; }

          const avatar = new Image();
          image = avatar;
          avatar.crossOrigin = "use-credentials";
          avatar.onerror = () => save(null);
          avatar.onload = () => {
            const crop = Math.min(avatar.naturalWidth, avatar.naturalHeight);
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 48;
            const context = canvas.getContext("2d");
            if (!crop || !context) { save(null); return; }
            try {
              // JPEG has no alpha. Composite transparent uploads on white before encoding.
              context.fillStyle = "#fff";
              context.fillRect(0, 0, 48, 48);
              context.drawImage(avatar, (avatar.naturalWidth - crop) / 2, (avatar.naturalHeight - crop) / 2,
                crop, crop, 0, 0, 48, 48);
              save(canvas.toDataURL("image/jpeg", 0.8));
            } catch {
              save(null);
            }
          };
          // Revalidate on refocus even if the account changed on another device.
          avatar.src = `${apiBaseUrl}/api/account/avatar?v=${Date.now()}`;
        })
        .catch(() => save(null));
    }

    function onStorage(event: StorageEvent) {
      if (event.key === accountAvatarVersionKey || event.key === null) refresh();
    }

    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      controller?.abort();
      if (image) image.onload = image.onerror = null;
      window.removeEventListener("focus", refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, [accountId]);

  const latestAvatar = thumbnail?.accountId === accountId ? thumbnail?.data : undefined;

  return {
    author: {
      id: accountId ? `account:${accountId}` : `guest:${guest}`,
      name: account?.displayName || presenceName || "訪客",
      avatar: latestAvatar ?? undefined,
    },
    latestAvatar,
    role: commentRole(boardId, account?.email?.toLowerCase() ?? null, account?.displayName),
  };
}
