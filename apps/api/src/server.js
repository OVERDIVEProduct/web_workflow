import { readJsonBody } from "./readJsonBody.js";
import { createTeamBoardAclAdapter } from "./boardModules/teamBoardAcl.js";
import { handleTeamProjectAccessRequest } from "./teamProjectAccess.js";
import { handleGuestAccess } from "./boardModules/guestAccess.js";
import { handleBoardSharingRequest } from "./boardModules/boardSharing.js";
import {
  assertAnonymousSessionSchema,
  handleAnonymousSessionRequest,
} from "./anonymousSessions.js";
import http from "node:http";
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
  updateAccountPassword,
  upsertGoogleAccount,
  verifyAccount,
} from "./registerAccount.js";
import { createMysqlPoolOptions } from "./mysqlConfig.js";
import { createBoardPersistenceService } from "./boardModules/index.js";
import { handleBoardApiRequest } from "./boardModules/boardHttpApi.js";
import { attachBoardCollaborationGateway } from "./boardModules/boardCollaboration.js";
import {
  isEmailConfigured,
  sendLoginVerificationEmail,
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
const boardPersistence = createBoardPersistenceService(pool);
// Only verified paid orders in the configured environment grant personal access.
// Team entitlement sharing is intentionally deferred until its roles are finalized.
const templatePaymentEnvironment = paymentConfig?.environment ?? (process.env.ECPAY_ENV === 'stage' ? 'stage' : null);
boardPersistence.templateEntitlements = (connection, actor) => templatePaymentEnvironment && actor.userId && !actor.anonymousGuest && !actor.anonymousDev
  ? new MysqlPaymentStore(pool, connection).unlockedTemplates(actor.userId, templatePaymentEnvironment)
  : Promise.resolve([]);
// Composite ACL preserves personal boards and adds team/project board authorization.
let boardAclAdapter = createTeamBoardAclAdapter(pool);
let anonymousDevAdapter = null;
if (process.env.OVERDRIVE_ANONYMOUS_DEV === "1") {
  if (!["127.0.0.1", "::1", "localhost"].includes(host))
    throw new Error(
      "Anonymous development API must bind to loopback behind the trusted proxy.",
    );
  const anonymousDev = await import("./boardModules/anonymousDevAcl.js");
  anonymousDevAdapter = anonymousDev.createAnonymousDevAclAdapter(pool);
  boardAclAdapter = anonymousDevAdapter;
}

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
function setCorsHeaders(req, res) {
  const requestOrigin = req.headers.origin;
  const allowOrigin =
    requestOrigin && boardOrigins.has(requestOrigin) ? requestOrigin : null;

  if (allowOrigin) {
    res.setHeader("Access-Control-Allow-Origin", allowOrigin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Credentials", "true");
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

async function migrateGoogleAccountSchema() {
  const [columns] = await pool.query(
    `SELECT COLUMN_NAME, IS_NULLABLE FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_accounts'`,
  );
  const byName = new Map(columns.map((column) => [column.COLUMN_NAME, column]));
  if (!byName.has("google_sub")) {
    await pool.query(
      "ALTER TABLE user_accounts ADD COLUMN google_sub VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL",
    );
  }
  const [indexes] = await pool.query(
    `SELECT INDEX_NAME FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_accounts' AND INDEX_NAME = 'uq_user_accounts_google_sub'`,
  );
  if (indexes.length === 0) {
    await pool.query(
      "ALTER TABLE user_accounts ADD UNIQUE KEY uq_user_accounts_google_sub (google_sub)",
    );
  }
  if (byName.get("password_hash")?.IS_NULLABLE === "NO") {
    await pool.query(
      "ALTER TABLE user_accounts MODIFY password_hash VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL",
    );
  }
  if (!byName.has("avatar_data"))
    await pool.query(
      "ALTER TABLE user_accounts ADD COLUMN avatar_data MEDIUMBLOB NULL",
    );
  if (!byName.has("avatar_mime_type")) {
    await pool.query(
      "ALTER TABLE user_accounts ADD COLUMN avatar_mime_type VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL",
    );
  }
  if (!byName.has('google_verified_at')) {
    await pool.query('ALTER TABLE user_accounts ADD COLUMN google_verified_at DATETIME NULL');
  }
  const [workflowColumns] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workflows' AND COLUMN_NAME = 'owner_account_id'`,
  );
  if (workflowColumns.length === 0) {
    await pool.query('ALTER TABLE workflows ADD COLUMN owner_account_id CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL AFTER id');
  }
  await pool.query('ALTER TABLE workflows MODIFY owner_account_id CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL');
  const [workflowIndexes] = await pool.query(
    `SELECT INDEX_NAME FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workflows' AND INDEX_NAME = 'ix_workflows_owner'`,
  );
  if (workflowIndexes.length === 0) {
    await pool.query('ALTER TABLE workflows ADD KEY ix_workflows_owner (owner_account_id)');
  }
  const [workflowForeignKeys] = await pool.query(
    `SELECT CONSTRAINT_NAME FROM information_schema.REFERENTIAL_CONSTRAINTS
     WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'workflows' AND CONSTRAINT_NAME = 'fk_workflows_owner'`,
  );
  if (workflowForeignKeys.length === 0) {
    await pool.query('ALTER TABLE workflows ADD CONSTRAINT fk_workflows_owner FOREIGN KEY (owner_account_id) REFERENCES user_accounts (id) ON DELETE CASCADE');
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS account_sessions (
      token_hash BINARY(32) NOT NULL,
      user_account_id CHAR(36) NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      expires_at DATETIME NOT NULL,
      PRIMARY KEY (token_hash),
      KEY ix_account_sessions_user_expiry (user_account_id, expires_at),
      CONSTRAINT fk_account_sessions_user
        FOREIGN KEY (user_account_id) REFERENCES user_accounts (id) ON DELETE CASCADE
    ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS account_login_verifications (
      id CHAR(36) NOT NULL,
      user_account_id CHAR(36) NOT NULL,
      email VARCHAR(254) NOT NULL,
      code_hash BINARY(32) NOT NULL,
      attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
      expires_at DATETIME NOT NULL,
      consumed_at DATETIME NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY ix_login_verifications_user_expiry (user_account_id, expires_at),
      CONSTRAINT fk_login_verifications_user
        FOREIGN KEY (user_account_id) REFERENCES user_accounts (id) ON DELETE CASCADE
    ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin
  `);
  await pool.query(`
    UPDATE user_accounts ua
    JOIN (
      SELECT user_account_id, MIN(consumed_at) AS verified_at
      FROM account_login_verifications
      WHERE consumed_at IS NOT NULL
      GROUP BY user_account_id
    ) verified ON verified.user_account_id = ua.id
    SET ua.google_verified_at = COALESCE(ua.google_verified_at, verified.verified_at)
    WHERE ua.google_verified_at IS NULL
  `);
}

function setSessionCookie(res, token, maxAge = accountSessionMaxAge) {
  res.setHeader(
    "Set-Cookie",
    `${accountSessionCookie}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${googleCookieSecure ? "; Secure" : ""}`,
  );
}

function readJson(req, limit = 2_000_000) {
  return readJsonBody(req, limit);
}

const server = http.createServer(async (req, res) => {
  setCorsHeaders(req, res);
  if (req.method === "OPTIONS") return sendJson(res, 204, {});

  let url;
  try {
    url = new URL(req.url ?? "/", "http://localhost");
  } catch {
    return sendJson(res, 400, { error: "Invalid request URL" });
  }

  try {
    if (await handlePayments(req, res, url)) return;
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
        devAvailable: Boolean(anonymousDevAdapter),
        personal: boardAclAdapter.supportsPersonalBoards === true,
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
        collaborationGateway?.rooms.closeAccountSession(session.tokenHash);
      }
      setSessionCookie(res, "", 0);
      return sendJson(res, 200, { ok: true });
    }
    if (
      await handleGuestAccess({
        req,
        res,
        pathname: url.pathname,
        pool,
        service: boardPersistence,
        adapter: boardAclAdapter,
        allowedOrigins: boardOrigins,
        collaborationRooms: collaborationGateway?.rooms,
      })
    )
      return;
    if (
      boardAclAdapter.supportsPersonalBoards === true &&
      url.pathname.startsWith("/api/boards") &&
      !["GET", "HEAD"].includes(req.method) &&
      (!req.headers.origin || !boardOrigins.has(req.headers.origin))
    )
      return sendJson(res, 403, { error: "來源未授權。" });
    if (url.pathname === "/api/auth/anonymous-session") {
      return await handleAnonymousSessionRequest(req, res, anonymousDevAdapter);
    }
    if (url.pathname === "/api/teams" || /^\/api\/projects\/[^/]+\/access-context$/.test(url.pathname)) {
      const teamSession = await getAccountSession(pool, req);
      if (await handleTeamProjectAccessRequest({ req, res, pool, session: teamSession, pathname: url.pathname })) return;
    }
    if (await handleBoardSharingRequest({ req, res, pathname: url.pathname, pool, allowedOrigins: boardOrigins })) return;
    if (
      await handleBoardApiRequest({
        req,
        res,
        pathname: url.pathname,
        pool,
        service: boardPersistence,
        collaborationRooms: collaborationGateway?.rooms,
        aclAdapter: boardAclAdapter,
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
          const accountSession = await createAccountSession(pool, account.id);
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
          collaborationGateway?.rooms.closeAccountSession(
            previousSession.tokenHash,
          );
        }
        const accountSession = await createAccountSession(pool, accounts[0].id);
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
        collaborationGateway?.rooms.closeAccountSession(
          previousSession.tokenHash,
        );
      }
      const accountSession = await createAccountSession(pool, rows[0].id);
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
        if (!rows[0]?.avatar_data)
          return sendJson(res, 404, { error: "尚未設定頭像。" });
        res.writeHead(200, {
          "Content-Type": rows[0].avatar_mime_type,
          "Content-Length": rows[0].avatar_data.length,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        });
        return res.end(rows[0].avatar_data);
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
      return sendJson(res, 200, { ok: true, database: "up" });
    }

    if (
      req.method === "POST" &&
      ["/api/register", "/api/account/verify"].includes(url.pathname)
    ) {
      let body;
      try {
        body = await readJson(req, 4096);
      } catch {
        return sendJson(res, 400, {
          error: "註冊資料格式無效或超過大小上限。",
        });
      }
      const action =
        url.pathname === "/api/register" ? registerAccount : verifyAccount;
      const result = await action(pool, body);
      if (result.status < 300 && result.body.id) {
        const previousSession = await getAccountSession(pool, req);
        if (previousSession) {
          await pool.execute(
            "DELETE FROM account_sessions WHERE token_hash = ?",
            [previousSession.tokenHash],
          );
          collaborationGateway?.rooms.closeAccountSession(
            previousSession.tokenHash,
          );
        }
        const accountSession = await createAccountSession(pool, result.body.id);
        setSessionCookie(res, accountSession.token);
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
    console.error("[api]", error);
    return sendJson(res, 500, { error: "Internal server error" });
  }
});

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

if (anonymousDevAdapter) {
  await assertAnonymousSessionSchema(pool);
  const [creatorColumns] = await pool.query(
    `SELECT IS_NULLABLE FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'boards' AND COLUMN_NAME = 'created_by_user_id'`,
  );
  if (creatorColumns[0]?.IS_NULLABLE !== "YES") {
    throw new Error(
      "Anonymous development requires mysql/development/anonymous_dev.sql; no automatic database change was made.",
    );
  }
}
await migrateGoogleAccountSchema();
if (paymentConfig) await paymentStore.checkSchema();
const stopPayments = paymentConfig
  ? startReconciliation(paymentStore, paymentConfig)
  : async () => {};
server.listen(port, host, () =>
  console.log(`API listening at http://${host}:${port}`),
);

async function shutdown() {
  await stopPayments();
  collaborationGateway.close();
  await pool.end();
  server.close(() => process.exit(0));
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
