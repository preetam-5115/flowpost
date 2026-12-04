import nodemailer from 'nodemailer';
import { config } from './config.js';

export async function sendPasswordReset(user, link) {
  if (!config.smtp.host) {
    console.log(`\n[FlowPost] Password reset link for ${user.username}:\n${link}\n(valid for 1 hour)\n`);
    return;
  }
  const transport = nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.port === 465,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.password } : undefined,
  });
  await transport.sendMail({
    from: config.smtp.from,
    to: user.email,
    subject: 'Reset your FlowPost password',
    text: `Hi ${user.full_name},\n\nOpen this link to choose a new password. It is valid for 1 hour.\n\n${link}\n\nIf you did not ask for this, you can ignore this email.\n`,
  });
}
