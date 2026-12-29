import { getAccountSession } from "./accountSessions.js";
import { readJsonBody } from "./readJsonBody.js";
import { createProjectRepository } from "./projectRepository.js";
import { createProjectInvitationRepository } from './projectInvitationRepository.js';
import { checkInvitationRegistration } from './invitationEmailRegistration.js';
import { protectMutationOrigin } from "./security/requestOrigin.js";
const clientCodes = new Set([
  "DUPLICATE_RESOURCE_NAME",
  "PROJECT_MEMBER_CONFLICT",
  "PROJECT_MEMBER_UNREGISTERED",
  "PROJECT_MEMBER_LIMIT",
  "PROJECT_INVITATION_REQUIRED",
  "PROJECT_OWNER_EXCLUDED",
  "PROJECT_DESTINATION_OWNER_EXCLUDED",
]);
const reply = (res, status, body) => {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
  return true;
};
export async function handleProjectRequest({
  req,
  res,
  pool,
  pathname,
  allowedOrigins,
  journal,
  repository = createProjectRepository(pool, { journal }),
  invitationRepository = createProjectInvitationRepository(pool, { journal, checkSession: db => getAccountSession(db, req) }),
}) {
  const match = pathname.match(
    /^\/api\/projects(?:\/([^/]+)(?:\/(members|invitations|email-registration)(?:\/([^/]+))?)?)?$/,
  );
  const inbox = pathname.match(/^\/api\/project-invitations(?:\/([^/]+)\/(accept|reject))?$/);
  if (!match && !inbox) return false;
  if (protectMutationOrigin(req, res, pathname, allowedOrigins)) return true;
  try {
    const actor = await getAccountSession(pool, req);
    if (!actor) return reply(res, 401, { error: "請先登入。" });
    const method = req.method,
      id = match?.[1] && decodeURIComponent(match[1]),
      kind = match?.[2],
      sub = match?.[3] && decodeURIComponent(match[3]);
    let body = {};
    if (method !== "GET") {
      // Allow 200 additions (including UTF-8 addresses) plus 200 conditional removals.
      const memberPatch = kind === "members" && !sub && method === "PATCH";
      body = await readJsonBody(req, memberPatch ? 262144 : 65536);
      if (!body || typeof body !== "object" || Array.isArray(body))
        return reply(res, 400, { error: "資料格式錯誤。" });
      if (body.expectedAccountId !== actor.id)
        return reply(res, 409, {
          code: memberPatch || kind === 'email-registration' ? "TEAM_SESSION_CHANGED" : undefined,
          error: "會員工作階段已變更。",
        });
    }
    if (inbox) {
      if (!inbox[1] && method === 'GET') return reply(res, 200, { accountId: actor.id, invitations: await invitationRepository.inbox(actor) });
      if (inbox[1] && method === 'POST') return reply(res, 200, await invitationRepository.respond(actor, decodeURIComponent(inbox[1]), inbox[2] === 'accept', body.expectedRole));
      return reply(res, 405, { error: 'Method not allowed' });
    }
    if (kind === 'email-registration' && !sub && method === 'POST') {
      return reply(res, 200, await checkInvitationRegistration({ pool, req, actor, body, repository: invitationRepository, id }));
    }
    if (!id && method === "GET")
      return reply(res, 200, {
        accountId: actor.id,
        projects: await repository.list(actor),
      });
    if (!id && method === "POST")
      return reply(res, 201, await repository.create(actor, body));
    if (id && !kind && method === "GET")
      return reply(res, 200, {
        accountId: actor.id,
        project: await repository.get(actor, id),
      });
    if (id && !kind && method === "PATCH")
      return reply(res, 200, await repository.update(actor, id, body));
    if (id && !kind && method === "DELETE")
      return reply(res, 200, await repository.remove(actor, id));
    if (kind === "members" && !sub && method === "GET")
      return reply(res, 200, {
        accountId: actor.id,
        members: await repository.members(actor, id),
      });
    if (kind === "members" && !sub && method === "PATCH")
      return reply(res, 200, await repository.patchMembers(actor, id, body));
    if (kind === 'invitations' && !sub && method === 'GET')
      return reply(res, 200, { accountId: actor.id, invitations: await invitationRepository.invitations(actor, id) });
    if (kind === 'invitations' && !sub && method === 'POST')
      return reply(res, 201, await invitationRepository.sendInvite(actor, id, body));
    if (kind === 'invitations' && sub && method === 'PATCH')
      return reply(res, 200, await invitationRepository.editInvitationRole(actor, id, sub, body));
    if (kind === 'invitations' && sub && method === 'DELETE')
      return reply(res, 200, await invitationRepository.revoke(actor, id, sub));
    return reply(res, 405, { error: "Method not allowed" });
  } catch (e) {
    const status = Number.isInteger(e.status)
      ? e.status
      : e.code === "ER_DUP_ENTRY" || e.code === "ER_ROW_IS_REFERENCED_2"
        ? 409
        : e instanceof URIError
          ? 400
          : 500;
    return reply(res, status, {
      code: clientCodes.has(e.code) ? e.code : undefined,
      error: e.status
        ? e.message
        : status === 409
          ? "資料衝突，請重新整理。"
          : "專案服務暫時無法使用。",
    });
  }
}
