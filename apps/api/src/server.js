import { onboarding } from "./onboarding.js";
import { withRequestDiagnostics, flushDiagnostics, diagnostic, observeServer, diagnosticsEnabled, recordClientEvent } from "./diagnostics/log.js";
import { notificationInbox } from './sharingNotifications.js';
import { inbox } from "./commentNotifications.js";
import { createMetadataFeed } from './metadataFeed.js';
import { attachDemoRooms } from './demoRooms.js';
import { attachMetadataGateway } from './metadataGateway.js';
import { createMetadataJournal } from './metadataJournal.js';
import { handleBoardOwnershipRequest } from "./boardModules/boardOwnership.js";
import { readJsonBody } from "./readJsonBody.js";
import { createMemberBoardAclAdapter, isLegacyGuestRoute, revokeReplacedAccountSession } from "./boardModules/memberAccessPolicy.js";
import { handleProjectRequest } from "./projectHttpApi.js";
import { handleTeamRequest } from "./teamHttpApi.js";
import { handleTeamProjectAccessRequest } from "./teamProjectAccess.js";
import { handleBoardSharingRequest } from "./boardModules/boardSharing.js";
import http from "node:http";
import { createAuthProtection, setAuthRetryHeaders } from './security/authProtection.js';
import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { URL } from "node:url";
import mysql from "mysql2/promise";
import { OAuth2Client } from "google-auth-library";
import {
  accountSessionCookie,
  accountSessionMaxAge,
  createAccountSession,
  getAccountSession,
  getCookie,
} from "./accountSessions.js";
import {
  registerAccount,
  requestPasswordReset,
  resetAccountPassword,
  updateAccountPassword,
  upsertGoogleAccount,
  verifyAccount,
} from "./registerAccount.js";
import { createMysqlPoolOptions } from "./mysqlConfig.js";
import { assertSchemaVersion, schemaVersion } from "./schemaContract.js";
import { createBoardPersistenceService } from "./boardModules/index.js";
import { handleBoardApiRequest } from "./boardModules/boardHttpApi.js";
import { sendAccountAvatar } from "./accountAvatar.js";
import { attachBoardCollaborationGateway } from "./boardModules/boardCollaboration.js";
import {
  isEmailConfigured,
  sendLoginVerificationEmail,
  sendPasswordResetEmail,
} from "./verificationEmail.js";
import { readPaymentConfig } from "./payments/ecpay.js";
import { MysqlPaymentStore } from "./payments/store.js";
import { createPaymentHandler } from "./payments/routes.js";
import { startReconciliation } from "./payments/reconciliation.js";

const port = Number(process.env.PORT ?? 8787);
const host = process.env.API_BIND_HOST ?? "127.0.0.1";
const corsOrigin = process.env.API_CORS_ORIGIN ?? "";
const googleClientId = process.env.GOOGLE_OAUTH_CLIENT_ID ?? "";
const googleClientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET ?? "";
const googleRedirectUri = process.env.GOOGLE_OAUTH_REDIRECT_URI ?? "";
const googleFrontendUrl = process.env.GOOGLE_OAUTH_FRONTEND_URL ?? "";
const passwordResetFrontendUrl = process.env.PASSWORD_RESET_FRONTEND_URL ?? "http://127.0.0.1:5173/reset-password";
const googleCookieSecure = process.env.GOOGLE_COOKIE_SECURE === "true";
const verificationCodeTtlMs = 10 * 60_000;
const verificationCodeMaxAttempts = 5;
const verificationCodeCharset = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const googleOauth = new OAuth2Client(
  googleClientId,
  googleClientSecret,
  googleRedirectUri,
);
const pool = mysql.createPool(createMysqlPoolOptions());
const paymentConfig = readPaymentConfig();
const paymentStore = new MysqlPaymentStore(pool);
const handlePayments = createPaymentHandler({
  store: paymentStore,
  config: paymentConfig,
  pool,
});
const metadataJournal=createMetadataJournal();
const boardPersistence = createBoardPersistenceService(pool, undefined, {journal:metadataJournal});
// Only verified paid orders in the configured environment grant personal access.
// Team entitlement sharing is intentionally deferred until its roles are finalized.
const templatePaymentEnvironment = paymentConfig?.environment ?? (process.env.ECPAY_ENV === 'stage' ? 'stage' : null);
boardPersistence.templateEntitlements = (connection, actor) => templatePaymentEnvironment && actor.userId && !actor.anonymousGuest && !actor.anonymousDev
  ? new MysqlPaymentStore(pool, connection).unlockedTemplates(actor.userId, templatePaymentEnvironment)
  : Promise.resolve([]);
// Composite ACL preserves personal boards and adds team/project board authorization.
const boardAclAdapter = createMemberBoardAclAdapter(pool);
const anonymousDevAdapter = null;
if (process.env.OVERDRIVE_ANONYMOUS_DEV === '1') throw Error('S14 removed database-backed anonymous development sessions.');

const boardOrigins = new Set(
  [
    ...corsOrigin.split(",").map((value) => value.trim()),
    googleFrontendUrl,
    ...(process.env.OVERDRIVE_BOARD_ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((value) => value.trim()),
    ...(process.env.NODE_ENV !== "production"
      ? ["http://localhost:5173", "http://127.0.0.1:5173"]
      : []),
  ].filter(Boolean),
);
const protectAuth = createAuthProtection();
function setCorsHeaders(req, res) {
  const requestOrigin = req.headers.origin;
  const allowOrigin =
    requestOrigin && boardOrigins.has(requestOrigin) ? requestOrigin : null;

  if (allowOrigin) {
    res.setHeader("Access-Control-Allow-Origin", allowOrigin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Expose-Headers", "Retry-After");
  }
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Idempotency-Key",
  );
  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  );
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

function cookieOptions(maxAge) {
  return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${googleCookieSecure ? "; Secure" : ""}`;
}

function googleConfigured() {
  return Boolean(
    googleClientId &&
    googleClientSecret &&
    googleRedirectUri &&
    googleFrontendUrl,
  );
}

function sessionSignature(payload) {
  return createHmac("sha256", googleClientSecret)
    .update(payload)
    .digest("base64url");
}

function generateVerificationCode() {
  const bytes = randomBytes(8);
  return Array.from(
    bytes,
    (byte) => verificationCodeCharset[byte % verificationCodeCharset.length],
  ).join("");
}

function hashVerificationCode(code) {
  return createHash("sha256").update(code).digest();
}

function signedHandoff(payload) {
  return `${payload}.${sessionSignature(payload)}`;
}

function readVerificationHandoff(req) {
  const raw = getCookie(req, "google_verification_handoff");
  const [payload, signature, extra] = raw.split(".");
  if (!payload || !signature || extra || !googleClientSecret) return null;
  const expectedSignature = sessionSignature(payload);
  if (
    signature.length !== expectedSignature.length ||
    !timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature))
  )
    return null;
  try {
    const handoff = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    );
    return handoff.id &&
      Number.isFinite(handoff.exp) &&
      handoff.exp >= Date.now()
      ? handoff
      : null;
  } catch {
    return null;
  }
}


function setSessionCookie(res, token, maxAge = accountSessionMaxAge) {
  const lifetime = maxAge === null ? '' : `; Max-Age=${maxAge}`;
  res.setHeader(
    "Set-Cookie",
    `${accountSessionCookie}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax${lifetime}${googleCookieSecure ? "; Secure" : ""}`,
  );
}

function readJson(req, limit = 2_000_000) {
  return readJsonBody(req, limit);
}

function closeMetadataAndBoardSession(hash) {
  collaborationGateway?.rooms.closeAccountSession(hash);
  metadataGateway?.closeAccountSession(hash);
}

async function replaceAccountSession(req, accountId) {
  const next = await createAccountSession(pool, accountId);
  await revokeReplacedAccountSession(pool, req, {closeAccountSession: closeMetadataAndBoardSession});
  return next;
}

const diagnosticRates = new Map();
const server = http.createServer(withRequestDiagnostics(async (req, res) => {
  setCorsHeaders(req, res);
  if (req.method === "OPTIONS") return sendJson(res, 204, {});

  let url;
  try {
    url = new URL(req.url ?? "/", "http://localhost");
  } catch {
    return sendJson(res, 400, { error: "Invalid request URL" });
  }

  try {
    if (url.pathname === "/diagnostics/client" && req.method === "POST") {
      if (!diagnosticsEnabled) return sendJson(res, 404, {});
      if (!boardOrigins.has(req.headers.origin)) return sendJson(res, 403, {});
      const session = await getAccountSession(pool, req);
      if (!session) return sendJson(res, 401, {});
      const minute = Math.floor(Date.now()/60000);
      for (const [key,value] of diagnosticRates) if(value.minute !== minute) diagnosticRates.delete(key);
      const rate = diagnosticRates.get(session.id) ?? {minute,count:0};
      if (rate.count >= 60 || (!diagnosticRates.has(session.id) && diagnosticRates.size >= 1000)) return sendJson(res,429,{});
      rate.count++; diagnosticRates.set(session.id,rate);
      const body = await readJsonBody(req, 2048);
      return sendJson(res, recordClientEvent(body) ? 200 : 400, {});
    }
    if (await demoRooms.handleHttp(req, res, url)) return;
    if (await handlePayments(req, res, url)) return;
    if (url.pathname === "/api/notifications") {
      const post = req.method === "POST";
      if (!post && req.method !== "GET") return sendJson(res,405,{});
      if (post && !boardOrigins.has(req.headers.origin)) return sendJson(res,403,{});
      const session = await getAccountSession(pool,req);
      const params=url.searchParams;
      if (!session || session.id !== params.get('account')) return sendJson(res,401,{});
      const read=post?params.get('read'):null, filter=params.get('filter')||'all';
      const board=params.get('board'), before=params.get('before'), commentBefore=params.get('commentBefore');
      if (!['all','unread','comments','permissions','invitations','requests'].includes(filter)
        || (post && read!=='all' && !/^[cn][1-9][0-9]{0,19}$/.test(read))
        || [before,commentBefore].some(id=>id&&!/^[1-9][0-9]{0,19}$/.test(id)) || board?.length>128) return sendJson(res,400,{});
      const result=await boardPersistence.repository.transaction(db=>notificationInbox(db,session,
        {read,filter,board,before,commentBefore,countOnly:!post&&params.has('count')}));
      return sendJson(res,result?200:404,result??{});
    }
    if (url.pathname === "/api/comment-notifications") {
      const post = req.method === "POST";
      if (!post && req.method !== "GET") return sendJson(res, 405, {});
      if (post && !boardOrigins.has(req.headers.origin)) return sendJson(res, 403, {});
      const session = await getAccountSession(pool, req);
      if (!session || session.id !== url.searchParams.get("account")) return sendJson(res, 401, {});
      const read = post ? url.searchParams.get("read") : null;
      const before = url.searchParams.get("before");
      const board = url.searchParams.get("board");
      const id = /^[1-9][0-9]{0,19}$/;
      if ((post && read !== "all" && !id.test(read)) || (before && !id.test(before)) || board?.length > 128)
        return sendJson(res, 400, {});
      const countOnly = !post && url.searchParams.has("count");
      const data = await boardPersistence.repository.transaction(db => inbox(db, session, { read, before, board, countOnly }));
      return sendJson(res, data ? 200 : 404, data ?? {});
    }
    if (url.pathname === "/api/auth/board-session" && req.method === "GET") {
      const session = await (boardAclAdapter.getSession ?? getAccountSession)(
        pool,
        req,
      );
      return sendJson(res, 200, {
        kind: session?.anonymousDev
          ? "dev"
          : session?.anonymousGuest
            ? "guest"
            : session
              ? "member"
              : "local",
        canCreateServer: Boolean(session && !session.anonymousGuest),
        devAvailable: Boolean(anonymousDevAdapter?.isTrustedRequest(req)),
        personal: boardAclAdapter.supportsPersonalBoards === true,
        projectCreateAvailable: boardAclAdapter.supportsProjectBoards === true,
        principalId: session?.id ?? session?.anonymousSessionId ?? null,
        displayName: session?.display_name ?? null,
        ...(session?.anonymousGuest || session?.anonymousDev
          ? {
              identity: {
                id: session.anonymousSessionId,
                displayName: session.display_name,
                color: session.color,
              },
            }
          : {}),
      });
    }
    if (
      ["/api/auth/logout", "/api/account/logout"].includes(url.pathname) &&
      req.method === "POST"
    ) {
      if (!req.headers.origin || !boardOrigins.has(req.headers.origin))
        return sendJson(res, 403, { error: "來源未授權。" });
      const session = await getAccountSession(pool, req);
      if (session) {
        await pool.execute(
          "DELETE FROM account_sessions WHERE token_hash = ?",
          [session.tokenHash],
        );
        closeMetadataAndBoardSession(session.tokenHash);
      }
      setSessionCookie(res, "", 0);
      return sendJson(res, 200, { ok: true });
    }
    if (isLegacyGuestRoute(url.pathname))
      return sendJson(res, 410, { error: "匿名白板邀請已停用，請改用「分享」邀請會員。" });
    if (
      boardAclAdapter.supportsPersonalBoards === true &&
      url.pathname.startsWith("/api/boards") &&
      !["GET", "HEAD"].includes(req.method) &&
      (!req.headers.origin || !boardOrigins.has(req.headers.origin))
    )
      return sendJson(res, 403, { error: "來源未授權。" });
    if (url.pathname === "/api/auth/anonymous-session") {
      return sendJson(res, 410, { error: '舊匿名工作階段已退場，請使用範例白板。' });
    }
    if (await handleProjectRequest({ req, res, pool, pathname: url.pathname, allowedOrigins: boardOrigins, journal:metadataJournal })) return;
    if (await handleTeamRequest({ req, res, pool, pathname: url.pathname, allowedOrigins: boardOrigins, journal:metadataJournal })) return;
    if (/^\/api\/projects\/[^/]+\/access-context$/.test(url.pathname)) {
      const teamSession = await getAccountSession(pool, req);
      if (await handleTeamProjectAccessRequest({ req, res, pool, session: teamSession, pathname: url.pathname })) return;
    }
    if (await handleBoardOwnershipRequest({ req, res, pathname: url.pathname, pool, repository: boardPersistence.repository, acl: boardAclAdapter, allowedOrigins: boardOrigins, rooms: collaborationGateway?.rooms, journal:metadataJournal })) return;
    if (await handleBoardSharingRequest({ req, res, pathname: url.pathname, pool, allowedOrigins: boardOrigins, rooms: collaborationGateway?.rooms, journal:metadataJournal })) return;
    if (
      await handleBoardApiRequest({
        req,
        res,
        pathname: url.pathname,
        pool,
        service: boardPersistence,
        collaborationRooms: collaborationGateway?.rooms,
        aclAdapter: boardAclAdapter,
        requireMember: !anonymousDevAdapter,
        ...(boardAclAdapter.getSession
          ? { getSession: boardAclAdapter.getSession }
          : {}),
      })
    )
      return;

    if (req.method === "GET" && url.pathname === "/auth/google") {
      if (!googleConfigured())
        return sendJson(res, 503, {
          error: "Google 登入尚未設定，請先完成 OAuth 設定。",
        });
      const state = randomBytes(32).toString("base64url");
      res.setHeader(
        "Set-Cookie",
        `google_oauth_state=${encodeURIComponent(state)}; ${cookieOptions(600)}`,
      );
      const authorizationUrl = new URL(
        "https://accounts.google.com/o/oauth2/v2/auth",
      );
      authorizationUrl.search = new URLSearchParams({
        client_id: googleClientId,
        redirect_uri: googleRedirectUri,
        response_type: "code",
        scope: "openid email profile",
        state,
        prompt: "select_account",
      }).toString();
      res.writeHead(302, {
        Location: authorizationUrl.toString(),
        "Cache-Control": "no-store",
      });
      return res.end();
    }

    if (req.method === "GET" && url.pathname === "/auth/google/callback") {
      if (!googleConfigured())
        return sendJson(res, 503, { error: "Google 登入尚未設定。" });
      const expectedState = getCookie(req, "google_oauth_state");
      const returnedState = url.searchParams.get("state") ?? "";
      res.setHeader("Set-Cookie", `google_oauth_state=; ${cookieOptions(0)}`);
      const statesMatch =
        expectedState.length === returnedState.length &&
        expectedState.length > 0 &&
        timingSafeEqual(Buffer.from(expectedState), Buffer.from(returnedState));
      const loginUrl = new URL("/login", googleFrontendUrl);
      if (
        !statesMatch ||
        url.searchParams.has("error") ||
        !url.searchParams.get("code")
      ) {
        loginUrl.searchParams.set("google_error", "cancelled");
        res.writeHead(302, {
          Location: loginUrl.toString(),
          "Cache-Control": "no-store",
        });
        return res.end();
      }

      try {
        const { tokens } = await googleOauth.getToken(
          url.searchParams.get("code"),
        );
        if (!tokens.id_token)
          throw new Error("Google did not return an ID token");
        const ticket = await googleOauth.verifyIdToken({
          idToken: tokens.id_token,
          audience: googleClientId,
        });
        const identity = ticket.getPayload();
        if (
          !identity ||
          identity.email_verified !== true ||
          !identity.sub ||
          !identity.email
        ) {
          throw new Error("Google account must have a verified email address");
        }
        const account = await upsertGoogleAccount(pool, {
          googleSub: identity.sub,
          email: identity.email,
          displayName: identity.name ?? "",
        });
        if (account.googleVerifiedAt) {
          const accountSession = await replaceAccountSession(req, account.id);
          res.setHeader('Set-Cookie', [
            `google_oauth_state=; ${cookieOptions(0)}`,
            `google_verification_handoff=; ${cookieOptions(0)}`,
            `${accountSessionCookie}=${encodeURIComponent(accountSession.token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${accountSessionMaxAge}${googleCookieSecure ? '; Secure' : ''}`,
          ]);
          loginUrl.searchParams.set('google', 'complete');
        } else {
          if (!isEmailConfigured()) throw new Error('SMTP email service is not configured');
          const verificationId = randomUUID();
          const verificationCode = generateVerificationCode();
          const verificationExpiresAt = new Date(Date.now() + verificationCodeTtlMs);
          await pool.execute(
            `INSERT INTO account_login_verifications
               (id, user_account_id, email, code_hash, expires_at)
             VALUES (?, ?, ?, ?, ?)`,
            [verificationId, account.id, account.email, hashVerificationCode(verificationCode), verificationExpiresAt],
          );
          try {
            await sendLoginVerificationEmail({ to: account.email, code: verificationCode, expiresMinutes: 10 });
          } catch (emailError) {
            await pool.execute('DELETE FROM account_login_verifications WHERE id = ?', [verificationId]);
            throw emailError;
          }
          const handoffPayload = Buffer.from(JSON.stringify({ id: verificationId, exp: Date.now() + 5 * 60_000 })).toString('base64url');
          res.setHeader('Set-Cookie', [
            `google_oauth_state=; ${cookieOptions(0)}`,
            `google_verification_handoff=${encodeURIComponent(signedHandoff(handoffPayload))}; ${cookieOptions(300)}`,
          ]);
          loginUrl.searchParams.set('google', 'verify');
        }
      } catch (error) {
        console.error("[google-oauth]", error);
        loginUrl.searchParams.set("google_error", "failed");
      }
      res.writeHead(302, {
        Location: loginUrl.toString(),
        "Cache-Control": "no-store",
      });
      return res.end();
    }

    if (
      req.method === "GET" &&
      url.pathname === "/api/auth/google/verification"
    ) {
      const handoff = readVerificationHandoff(req);
      if (!handoff)
        return sendJson(res, 401, {
          error: "驗證流程已逾期，請重新使用 Google 登入。",
        });
      const [rows] = await pool.execute(
        `SELECT email, expires_at FROM account_login_verifications
         WHERE id = ? AND consumed_at IS NULL AND expires_at > NOW()`,
        [handoff.id],
      );
      if (!rows.length)
        return sendJson(res, 401, {
          error: "驗證碼已失效，請重新使用 Google 登入。",
        });
      return sendJson(res, 200, {
        email: rows[0].email,
        expiresAt: rows[0].expires_at,
      });
    }

    if (
      req.method === "POST" &&
      url.pathname === "/api/auth/google/verification"
    ) {
      if (!req.headers.origin || !boardOrigins.has(req.headers.origin))
        return sendJson(res, 403, { error: "來源未授權。" });
      const handoff = readVerificationHandoff(req);
      if (!handoff)
        return sendJson(res, 401, {
          error: "驗證流程已逾期，請重新使用 Google 登入。",
        });
      let body;
      try {
        body = await readJson(req, 4096);
      } catch {
        return sendJson(res, 400, { error: "驗證碼格式無效。" });
      }
      const code =
        typeof body?.code === "string" ? body.code.trim().toUpperCase() : "";
      if (!new RegExp(`^[${verificationCodeCharset}]{8}$`).test(code)) {
        return sendJson(res, 400, { error: "請輸入 8 碼英數驗證碼。" });
      }
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const [rows] = await connection.execute(
          `SELECT id, user_account_id, code_hash, attempts, expires_at
           FROM account_login_verifications
           WHERE id = ? AND consumed_at IS NULL FOR UPDATE`,
          [handoff.id],
        );
        const verification = rows[0];
        if (
          !verification ||
          new Date(verification.expires_at).getTime() <= Date.now()
        ) {
          await connection.rollback();
          return sendJson(res, 401, {
            error: "驗證碼已失效，請重新使用 Google 登入。",
          });
        }
        const expectedHash = Buffer.from(verification.code_hash);
        const codeMatches =
          expectedHash.length === 32 &&
          timingSafeEqual(expectedHash, hashVerificationCode(code));
        if (!codeMatches) {
          const attempts = verification.attempts + 1;
          await connection.execute(
            `UPDATE account_login_verifications
             SET attempts = ?, consumed_at = IF(? >= ?, CURRENT_TIMESTAMP, consumed_at)
             WHERE id = ?`,
            [attempts, attempts, verificationCodeMaxAttempts, handoff.id],
          );
          await connection.commit();
          return sendJson(res, 401, {
            error:
              attempts >= verificationCodeMaxAttempts
                ? "驗證碼錯誤次數過多，請重新使用 Google 登入。"
                : "驗證碼不正確，請再試一次。",
          });
        }
        await connection.execute('UPDATE account_login_verifications SET consumed_at = CURRENT_TIMESTAMP WHERE id = ?', [handoff.id]);
        await connection.execute('UPDATE user_accounts SET google_verified_at = CURRENT_TIMESTAMP WHERE id = ?', [verification.user_account_id]);
        const [accounts] = await connection.execute('SELECT id, email, display_name FROM user_accounts WHERE id = ?', [verification.user_account_id]);
        if (!accounts.length) {
          await connection.rollback();
          return sendJson(res, 401, {
            error: "找不到 Google 帳號，請重新登入。",
          });
        }
        await connection.commit();
        const previousSession = await getAccountSession(pool, req);
        if (previousSession) {
          await pool.execute(
            "DELETE FROM account_sessions WHERE token_hash = ?",
            [previousSession.tokenHash],
          );
          closeMetadataAndBoardSession(
            previousSession.tokenHash,
          );
        }
        const accountSession = await replaceAccountSession(req, accounts[0].id);
        res.setHeader("Set-Cookie", [
          `google_verification_handoff=; ${cookieOptions(0)}`,
          `${accountSessionCookie}=${encodeURIComponent(accountSession.token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${accountSessionMaxAge}${googleCookieSecure ? "; Secure" : ""}`,
        ]);
        return sendJson(res, 200, {
          id: accounts[0].id,
          email: accounts[0].email,
          displayName: accounts[0].display_name,
        });
      } finally {
        connection.release();
      }
    }

    if (req.method === "GET" && url.pathname === "/api/auth/google/session") {
      const rawSession = getCookie(req, "google_login_handoff");
      res.setHeader("Set-Cookie", `google_login_handoff=; ${cookieOptions(0)}`);
      const [payload, signature, extra] = rawSession.split(".");
      if (!payload || !signature || extra || !googleClientSecret)
        return sendJson(res, 401, {
          error: "Google 登入狀態已失效，請重新登入。",
        });
      const expectedSignature = sessionSignature(payload);
      const signatureMatches =
        signature.length === expectedSignature.length &&
        timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature));
      if (!signatureMatches)
        return sendJson(res, 401, {
          error: "Google 登入狀態無效，請重新登入。",
        });
      let session;
      try {
        session = JSON.parse(
          Buffer.from(payload, "base64url").toString("utf8"),
        );
      } catch {
        return sendJson(res, 401, {
          error: "Google 登入狀態無效，請重新登入。",
        });
      }
      if (
        !session.id ||
        !Number.isFinite(session.exp) ||
        session.exp < Date.now()
      ) {
        return sendJson(res, 401, {
          error: "Google 登入狀態已逾期，請重新登入。",
        });
      }
      const [rows] = await pool.execute(
        "SELECT id, email, display_name FROM user_accounts WHERE id = ?",
        [session.id],
      );
      if (!rows.length)
        return sendJson(res, 401, {
          error: "找不到 Google 帳號，請重新登入。",
        });
      const previousSession = await getAccountSession(pool, req);
      if (previousSession) {
        await pool.execute(
          "DELETE FROM account_sessions WHERE token_hash = ?",
          [previousSession.tokenHash],
        );
        closeMetadataAndBoardSession(
          previousSession.tokenHash,
        );
      }
      const accountSession = await replaceAccountSession(req, rows[0].id);
      res.setHeader("Set-Cookie", [
        `google_login_handoff=; ${cookieOptions(0)}`,
        `${accountSessionCookie}=${encodeURIComponent(accountSession.token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${accountSessionMaxAge}${googleCookieSecure ? "; Secure" : ""}`,
      ]);
      return sendJson(res, 200, {
        id: rows[0].id,
        email: rows[0].email,
        displayName: rows[0].display_name,
      });
    }

    if (url.pathname === "/api/account/onboarding" && ["GET", "PUT"].includes(req.method)) {
      if (req.method === "PUT" && !boardOrigins.has(req.headers.origin)) return sendJson(res, 403, {});
      res.setHeader("Cache-Control", "no-store");
      const session = await getAccountSession(pool, req);
      if (!session || session.id !== url.searchParams.get("account")) return sendJson(res, 401, {});
      const action = req.method === "GET" ? "read" : (await readJson(req))?.action;
      const result = await onboarding(pool, session.id, action);
      return sendJson(res, result ? 200 : 400, result ?? {});
    }

    if (req.method === 'GET' && url.pathname === '/api/account/session') {
      const session = await getAccountSession(pool, req);
      if (!session) return sendJson(res, 401, { error: '尚未登入。' });
      return sendJson(res, 200, {
        id: session.id,
        email: session.email,
        displayName: session.display_name,
        hasPassword: Boolean(session.password_hash),
        hasAvatar: Boolean(session.has_avatar),
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/account/password-reset/request') {
      if (!isEmailConfigured()) return sendJson(res, 503, { error: '目前尚未設定寄信服務，請聯絡管理員。' });
      let body;
      try { body = await readJson(req, 2048); } catch { return sendJson(res, 400, { error: 'Email 格式無效。' }); }
      const result = await requestPasswordReset(pool, body);
      if (result.delivery) {
        try {
          await sendPasswordResetEmail({
            to: result.delivery.email,
            resetUrl: `${passwordResetFrontendUrl}?token=${encodeURIComponent(result.delivery.token)}`,
            expiresMinutes: 15,
          });
        } catch (error) {
          await pool.execute('DELETE FROM account_password_resets WHERE user_account_id = ?', [result.delivery.accountId]);
          console.error('Password reset email failed:', error);
          return sendJson(res, 503, { error: '目前無法寄送重設信件，請稍後再試。' });
        }
      }
      return sendJson(res, result.status, result.body);
    }

    if (req.method === 'POST' && url.pathname === '/api/account/password-reset/complete') {
      let body;
      try { body = await readJson(req, 4096); } catch { return sendJson(res, 400, { error: '重設資料格式無效。' }); }
      const result = await resetAccountPassword(pool, body);
      return sendJson(res, result.status, result.body);
    }

    if (url.pathname === '/api/account/profile' || url.pathname === '/api/account/password' || url.pathname === '/api/account/avatar') {
      const session = await getAccountSession(pool, req);
      if (!session)
        return sendJson(res, 401, { error: "請先登入以管理帳號資訊。" });

      if (url.pathname === "/api/account/profile" && req.method === "GET") {
        return sendJson(res, 200, {
          id: session.id,
          email: session.email,
          displayName: session.display_name,
          hasPassword: Boolean(session.password_hash),
          hasAvatar: Boolean(session.has_avatar),
        });
      }

      if (url.pathname === "/api/account/profile" && req.method === "PUT") {
        let body;
        try {
          body = await readJson(req, 4096);
        } catch {
          return sendJson(res, 400, { error: "個人資料格式無效。" });
        }
        const displayName =
          typeof body?.displayName === "string" ? body.displayName.trim() : "";
        if (!displayName || Array.from(displayName).length > 40) {
          return sendJson(res, 400, { error: "暱稱須為 1 至 40 個字元。" });
        }
        await pool.execute(
          "UPDATE user_accounts SET display_name = ? WHERE id = ?",
          [displayName, session.id],
        );
        return sendJson(res, 200, {
          id: session.id,
          email: session.email,
          displayName,
        });
      }

      if (url.pathname === "/api/account/password" && req.method === "PUT") {
        let body;
        try {
          body = await readJson(req, 4096);
        } catch {
          return sendJson(res, 400, { error: "密碼資料格式無效。" });
        }
        const result = await updateAccountPassword(pool, session.id, body);
        if (result.status === 200) {
          await pool.execute(
            "DELETE FROM account_sessions WHERE user_account_id = ? AND token_hash <> ?",
            [session.id, session.tokenHash],
          );
        }
        return sendJson(res, result.status, result.body);
      }

      if (url.pathname === "/api/account/avatar" && req.method === "GET") {
        const [rows] = await pool.execute(
          "SELECT avatar_data, avatar_mime_type FROM user_accounts WHERE id = ?",
          [session.id],
        );
        if (!sendAccountAvatar(res, rows[0]))
          return sendJson(res, 404, { error: "尚未設定頭像。" });
        return;
      }

      if (url.pathname === "/api/account/avatar" && req.method === "PUT") {
        let body;
        try {
          body = await readJson(req, 3_000_000);
        } catch {
          return sendJson(res, 400, { error: "圖片資料無效或超過大小限制。" });
        }
        const match =
          typeof body?.dataUrl === "string"
            ? /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(
                body.dataUrl,
              )
            : null;
        if (!match)
          return sendJson(res, 400, {
            error: "頭像請使用 PNG、JPG 或 WebP 圖片。",
          });
        const image = Buffer.from(match[2], "base64");
        if (!image.length || image.length > 2 * 1024 * 1024) {
          return sendJson(res, 413, { error: "頭像大小需小於或等於 2 MB。" });
        }
        const mimeType = match[1];
        const validSignature =
          mimeType === "image/png"
            ? image
                .subarray(0, 8)
                .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
            : mimeType === "image/jpeg"
              ? image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff
              : image.length >= 12 &&
                image.toString("ascii", 0, 4) === "RIFF" &&
                image.toString("ascii", 8, 12) === "WEBP";
        if (!validSignature)
          return sendJson(res, 400, { error: "圖片內容與檔案格式不符。" });
        await pool.execute(
          "UPDATE user_accounts SET avatar_data = ?, avatar_mime_type = ? WHERE id = ?",
          [image, mimeType, session.id],
        );
        return sendJson(res, 200, { ok: true });
      }

      return sendJson(res, 405, { error: "不支援的帳號操作。" });
    }

    if (req.method === "GET" && url.pathname === "/healthz") {
      await pool.query("SELECT 1");
      return sendJson(res, 200, { ok: true, database: "up", schemaVersion });
    }

    if (
      req.method === "POST" &&
      ["/api/register", "/api/account/verify"].includes(url.pathname)
    ) {
      const action =
        url.pathname === "/api/register" ? registerAccount : verifyAccount;
      const { body, result } = await protectAuth(req,
        url.pathname === '/api/register' ? 'register' : 'login',
        () => readJson(req, 4096), input => action(pool, input));
      setAuthRetryHeaders(res, result);
      if (result.status < 300 && result.body.id) {
        const previousSession = await getAccountSession(pool, req);
        if (previousSession) {
          await pool.execute(
            "DELETE FROM account_sessions WHERE token_hash = ?",
            [previousSession.tokenHash],
          );
          closeMetadataAndBoardSession(
            previousSession.tokenHash,
          );
        }
        const accountSession = await replaceAccountSession(req, result.body.id);
        const rememberMe = url.pathname === "/api/register" || body?.rememberMe === true;
        setSessionCookie(res, accountSession.token, rememberMe ? accountSessionMaxAge : null);
      }
      return sendJson(res, result.status, result.body);
    }

    const memberMatch = url.pathname.match(/^\/api\/members\/([^/]+)$/);
    if (memberMatch) {
      const id = decodeURIComponent(memberMatch[1]);
      if (req.method === "GET") {
        const [rows] = await pool.execute(
          "SELECT id, display_name, created_at, updated_at FROM members WHERE id = ?",
          [id],
        );
        if (rows.length === 0)
          return sendJson(res, 404, { error: "Member not found" });
        const row = rows[0];
        return sendJson(res, 200, {
          id: row.id,
          displayName: row.display_name,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        });
      }
      if (req.method === "PUT") {
        const body = await readJson(req);
        const displayName =
          typeof body.displayName === "string" ? body.displayName.trim() : "";
        if (!displayName || displayName.length > 40) {
          return sendJson(res, 400, {
            error: "displayName is required and must be 1-40 characters",
          });
        }
        await pool.execute(
          `INSERT INTO members (id, display_name)
           VALUES (?, ?)
           ON DUPLICATE KEY UPDATE display_name = VALUES(display_name), updated_at = CURRENT_TIMESTAMP`,
          [id, displayName],
        );
        return sendJson(res, 200, { ok: true, id, displayName });
      }
      return sendJson(res, 405, { error: "Method not allowed" });
    }

    const match = url.pathname.match(/^\/api\/workflows\/([^/]+)$/);
    if (!match) return sendJson(res, 404, { error: "Not found" });
    // Team/Project/Board ACL has no server-side contract yet. Keep the legacy
    // graph_json route closed so it cannot bypass authorization or race the
    // BoardPersistenceService module writer.
    if (req.method === "GET" || req.method === "PUT") {
      return sendJson(res, 503, {
        error:
          "Workflow persistence is unavailable until Board ACL integration is configured.",
      });
    }

    return sendJson(res, 405, { error: "Method not allowed" });
  } catch (error) {
    if (error.code === "REQUEST_TOO_LARGE")
      return sendJson(res, 413, { error: "Request body is too large" });
    if (error.status === 400 && error.message === "Invalid JSON")
      return sendJson(res, 400, { error: "Invalid JSON" });
    diagnostic("api.error", {code:error.code}, "error");
    console.error("[api]", error);
    return sendJson(res, 500, { error: "Internal server error" });
  }
}));

const demoRooms = attachDemoRooms(server, {allowedOrigins:[...boardOrigins]});

try {
  await assertSchemaVersion(pool, { anonymousDev: Boolean(anonymousDevAdapter) });
} catch (error) {
  diagnostic("database.startup_error", {code:error.code}, "error");
  await pool.end();
  throw error;
}

const collaborationGateway = attachBoardCollaborationGateway(server, {
  pool,
  service: boardPersistence,
  aclAdapter: boardAclAdapter,
  anonymousDev: Boolean(anonymousDevAdapter),
  getSession: boardAclAdapter.getSession,
  allowedOrigins: anonymousDevAdapter
    ? anonymousDevAdapter.allowedOrigins
    : [...boardOrigins],
});

if (paymentConfig) await paymentStore.checkSchema();
const stopPayments = paymentConfig
  ? startReconciliation(paymentStore, paymentConfig)
  : async () => {};
// Separate formal metadata channel on the existing /collab proxy; not a Yjs room.
const metadataGateway=anonymousDevAdapter?null:attachMetadataGateway(server,{pool,allowedOrigins:boardOrigins});
const metadataFeed=metadataGateway?createMetadataFeed(pool,{
  onState:value=>metadataGateway.setReady(value),
  onBatch:async events=>{
    const recipients=new Set(events.flatMap(event=>event.recipients));
    await collaborationGateway.rooms.recheckMetadataRecipients(recipients);
    await metadataGateway.publish(events);
  },
  onError:()=>console.error('[metadata] event feed unavailable; retrying'),
}):null;
metadataFeed?.start();
observeServer(server);
server.listen(port, host, () =>
  console.log(`API listening at http://${host}:${port}`),
);

async function shutdown() {
  await stopPayments();
  await metadataFeed?.stop();
  metadataGateway?.close();
  collaborationGateway.close();
  demoRooms.close();
  await pool.end();
  server.close(async () => { await flushDiagnostics(); process.exit(0); });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
