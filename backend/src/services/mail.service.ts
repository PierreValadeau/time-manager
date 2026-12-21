import nodemailer from 'nodemailer';
import { mailConfig } from '../lib/config';
import { RESET_TOKEN_TTL_MS, SETUP_TOKEN_TTL_MS } from '../lib/token';

// POST /users waits for the send: nodemailer's defaults (up to 10 minutes) would hang the request
const TIMEOUTS = {
  dnsTimeout: 5_000,
  connectionTimeout: 5_000,
  greetingTimeout: 5_000,
  socketTimeout: 10_000,
};

type Mail = { subject: string; intro: string; action: string; link: string; outro: string };

// The texts are constants and the link is FRONTEND_URL plus a base64url token: nothing to escape in the HTML
const textBody = ({ intro, action, link, outro }: Mail) =>
  `Bonjour,\n\n${intro}\n\n${action} :\n${link}\n\n${outro}\n\nTime Manager\n`;

const htmlBody = ({ intro, action, link, outro }: Mail) => `<!DOCTYPE html>
<html lang="fr">
  <body>
    <p>Bonjour,</p>
    <p>${intro}</p>
    <p><a href="${link}">${action}</a></p>
    <p>Si le lien ne s'ouvre pas, copiez cette adresse dans votre navigateur :<br>${link}</p>
    <p>${outro}</p>
    <p>Time Manager</p>
  </body>
</html>
`;

// The callers log what this throws. An SMTP error can quote the server's answer, which may repeat
// the recipient or the link (and its token): only the codes are kept
function safeError(err: unknown): Error {
  const { code, responseCode } = (err ?? {}) as { code?: unknown; responseCode?: unknown };
  const details = [code, responseCode].filter(value => value !== undefined).join(' ');
  return new Error(`Mail not sent (${details || 'unknown error'})`);
}

async function send(to: string, mail: Mail): Promise<void> {
  // Outside the try: a configuration error names the variable to fix and carries no secret
  const { from, ...smtp } = mailConfig();
  try {
    await nodemailer.createTransport({ ...smtp, ...TIMEOUTS }).sendMail({
      from,
      // Address object: the value is never parsed as a list of recipients
      to: { name: '', address: to },
      subject: mail.subject,
      text: textBody(mail),
      html: htmlBody(mail),
    });
  } catch (err) {
    throw safeError(err);
  }
}

export async function sendSetupLink(email: string, link: string): Promise<void> {
  await send(email, {
    subject: 'Activez votre compte Time Manager',
    intro: 'Un compte Time Manager vient d\'être créé pour vous.',
    action: 'Choisir mon mot de passe',
    link,
    outro:
      `Ce lien est valable ${SETUP_TOKEN_TTL_MS / 3_600_000} heures et ne fonctionne qu'une fois. ` +
      'S\'il a expiré, utilisez « Mot de passe oublié » sur la page de connexion.',
  });
}

export async function sendResetLink(email: string, link: string): Promise<void> {
  await send(email, {
    subject: 'Réinitialisation de votre mot de passe Time Manager',
    intro: 'Vous avez demandé à réinitialiser votre mot de passe.',
    action: 'Choisir un nouveau mot de passe',
    link,
    outro:
      `Ce lien est valable ${RESET_TOKEN_TTL_MS / 60_000} minutes et ne fonctionne qu'une fois. ` +
      'Si vous n\'êtes pas à l\'origine de cette demande, ignorez cet email : votre mot de passe reste inchangé.',
  });
}
