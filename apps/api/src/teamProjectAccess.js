const normalizeEmail = value => typeof value === "string" ? value.trim().toLowerCase() : "";

export async function handleTeamProjectAccessRequest({ req, res, pool, session, pathname }) {
  if (pathname !== "/api/teams" && !/^\/api\/projects\/[^/]+\/access-context$/.test(pathname)) return false;
  const send = (status, body) => { res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
  if (!session?.email) { send(401, { error: "請先登入。" }); return true; }
  if (req.method !== "GET") { send(405, { error: "目前僅提供團隊與專案權限資料查詢。" }); return true; }
  const email = normalizeEmail(session.email);
  if (pathname === "/api/teams") {
    const [teams] = await pool.execute(`SELECT t.id, t.name, t.owner_email AS ownerEmail, t.privacy, tm.role, t.created_at AS createdAt FROM teams t JOIN team_members tm ON tm.team_id = t.id WHERE tm.email = ? ORDER BY t.created_at DESC`, [email]);
    for (const team of teams) {
      const [members] = await pool.execute(`SELECT tm.email, tm.role, ua.display_name AS name, tm.created_at AS createdAt FROM team_members tm LEFT JOIN user_accounts ua ON LOWER(ua.email) = tm.email WHERE tm.team_id = ? ORDER BY tm.email`, [team.id]);
      const [projects] = await pool.execute(`SELECT id, team_id AS teamId, name, description, priority, created_at AS createdAt FROM projects WHERE team_id = ? ORDER BY created_at DESC`, [team.id]);
      team.members = members; team.projects = projects;
    }
    send(200, { teams }); return true;
  }
  const projectId = decodeURIComponent(pathname.match(/^\/api\/projects\/([^/]+)\/access-context$/)[1]);
  const [rows] = await pool.execute(`SELECT p.id AS projectId, p.team_id AS teamId, p.name AS projectName, t.owner_email AS ownerEmail, tm.role AS teamRole FROM projects p JOIN teams t ON t.id = p.team_id JOIN team_members tm ON tm.team_id = p.team_id AND tm.email = ? WHERE p.id = ? LIMIT 1`, [email, projectId]);
  if (!rows.length) { send(404, { error: "找不到專案或沒有存取權限。" }); return true; }
  const context = rows[0];
  const [members] = await pool.execute("SELECT email, role FROM team_members WHERE team_id = ? ORDER BY email", [context.teamId]);
  send(200, { ...context, isOwner: normalizeEmail(context.ownerEmail) === email, isManager: ["擁有者", "管理員", "owner", "admin"].includes(context.teamRole), members });
  return true;
}
