import net from 'node:net';
import tls from 'node:tls';

const smtpHost = process.env.SMTP_HOST ?? '';
const smtpPort = Number(process.env.SMTP_PORT ?? 587);
const smtpSecure = process.env.SMTP_SECURE === 'true';
const smtpUser = process.env.SMTP_USER ?? '';
const smtpPassword = process.env.SMTP_PASSWORD ?? '';
const smtpFrom = process.env.SMTP_FROM ?? smtpUser;

export function isEmailConfigured() {
  return Boolean(smtpHost && smtpFrom && (!smtpUser || smtpPassword));
}

function smtpResponse(socket) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const onData = chunk => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      const last = lines.at(-1) ?? '';
      if (/^\d{3} /.test(last)) {
        socket.off('data', onData);
        resolve({ code: Number(last.slice(0, 3)), text: lines.join('\n') });
      }
    };
    socket.once('error', reject);
    socket.on('data', onData);
  });
}

async function smtpCommand(socket, command, expected) {
  socket.write(`${command}\r\n`);
  const response = await smtpResponse(socket);
  if (!expected.includes(response.code)) throw new Error(`SMTP command failed (${response.code})`);
  return response;
}

async function openSmtpConnection() {
  let socket = await new Promise((resolve, reject) => {
    const connection = smtpSecure
      ? tls.connect({ host: smtpHost, port: smtpPort, servername: smtpHost }, () => resolve(connection))
      : net.createConnection({ host: smtpHost, port: smtpPort }, () => resolve(connection));
    connection.once('error', reject);
  });
  await smtpResponse(socket);
  await smtpCommand(socket, `EHLO localhost`, [250]);
  if (!smtpSecure) {
    await smtpCommand(socket, 'STARTTLS', [220]);
    socket = await new Promise((resolve, reject) => {
      const secureSocket = tls.connect({ socket, servername: smtpHost }, () => resolve(secureSocket));
      secureSocket.once('error', reject);
    });
    await smtpCommand(socket, 'EHLO localhost', [250]);
  }
  if (smtpUser) {
    await smtpCommand(socket, 'AUTH LOGIN', [334]);
    await smtpCommand(socket, Buffer.from(smtpUser).toString('base64'), [334]);
    await smtpCommand(socket, Buffer.from(smtpPassword).toString('base64'), [235]);
  }
  return socket;
}

async function sendSmtpMessage({ to, subject, body }) {
  const socket = await openSmtpConnection();
  try {
    await smtpCommand(socket, `MAIL FROM:<${smtpFrom.match(/<([^>]+)>/)?.[1] ?? smtpFrom}>`, [250]);
    await smtpCommand(socket, `RCPT TO:<${to}>`, [250, 251]);
    await smtpCommand(socket, 'DATA', [354]);
    const fromHeader = smtpFrom.replace(/[\r\n]/g, ' ');
    const message = [
      `From: ${fromHeader}`,
      `To: ${to}`,
      `Subject: ${subject}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      body.replace(/^\./gm, '..'),
      '.',
    ].join('\r\n');
    await smtpCommand(socket, message, [250]);
    await smtpCommand(socket, 'QUIT', [221, 250]);
  } finally {
    socket.destroy();
  }
}

export async function sendLoginVerificationEmail({ to, code, expiresMinutes }) {
  if (!isEmailConfigured()) throw new Error('SMTP email service is not configured');
  await sendSmtpMessage({
    to,
    subject: 'OVERDRIVE 登入驗證碼',
    body: `您好，\n\n您正在登入 OVERDRIVE，您的登入驗證碼是：${code}\n\n此驗證碼將於 ${expiresMinutes} 分鐘後失效。若這不是您本人操作，請忽略此信件。\n\nOVERDRIVE 團隊`,
  });
}

export async function sendPasswordResetEmail({ to, resetUrl, expiresMinutes }) {
  if (!isEmailConfigured()) throw new Error('SMTP email service is not configured');
  await sendSmtpMessage({
    to,
    subject: 'OVERDRIVE 重設密碼連結',
    body: `您好，\n\n請使用以下連結重設 OVERDRIVE 密碼：\n${resetUrl}\n\n此連結將於 ${expiresMinutes} 分鐘後失效，且只能使用一次。若這不是您本人操作，請忽略此信件。\n\nOVERDRIVE 團隊`,
  });
}
