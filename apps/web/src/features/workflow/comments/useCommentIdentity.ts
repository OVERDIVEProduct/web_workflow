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

export function useCommentIdentity(boardId: string, presenceName?: string, avatarUrl?: string) {
  const account = getRegisteredAccountDetails();
  const accountId = account && localStorage.getItem("overdrive:registered-account-id");
  const [guest] = useState(guestId);
  const [thumbnail, setThumbnail] = useState<{ url: string; accountId: string; data: string }>();
  const version = localStorage.getItem(accountAvatarVersionKey);
  const url = accountId && (avatarUrl || (version ? `${apiBaseUrl}/api/account/avatar?v=${encodeURIComponent(version)}` : undefined));

  useEffect(() => {
    if (!url || !accountId) return;
    const image = new Image();
    image.crossOrigin = "use-credentials";
    image.onload = () => {
      const crop = Math.min(image.naturalWidth, image.naturalHeight);
      if (!crop) return;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 48;
      const context = canvas.getContext("2d");
      if (!context) return;
      try {
        context.drawImage(image, (image.naturalWidth - crop) / 2, (image.naturalHeight - crop) / 2,
          crop, crop, 0, 0, 48, 48);
        setThumbnail({ url, accountId, data: canvas.toDataURL("image/jpeg", 0.8) });
      } catch {
        // The default participant icon remains available if the image cannot be shared.
      }
    };
    image.src = url;
    return () => { image.onload = null; };
  }, [accountId, url]);

  return {
    author: {
      id: accountId ? `account:${accountId}` : `guest:${guest}`,
      name: account?.displayName || presenceName || "訪客",
      avatar: thumbnail && thumbnail.accountId === accountId && thumbnail.url === url ? thumbnail.data : undefined,
    },
    role: commentRole(boardId, account?.email?.toLowerCase() ?? null, account?.displayName),
  };
}
