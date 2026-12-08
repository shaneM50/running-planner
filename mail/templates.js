'use strict';
// Plain-text and HTML versions of each email the app sends.

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function layout(title, paragraphs, button) {
  const body = paragraphs.map((p) => `<p style="margin:0 0 16px">${esc(p)}</p>`).join('');
  const btn = button
    ? `<p style="margin:24px 0"><a href="${esc(button.href)}" style="display:inline-block;background:#17212E;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:6px">${esc(button.label)}</a></p>
       <p style="margin:0 0 16px;font-size:13px;color:#5B6878">If the button doesn’t work, copy this link into your browser:<br><span style="word-break:break-all">${esc(button.href)}</span></p>`
    : '';
  return `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#EEF1F4;font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#17212E;line-height:1.5">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:10px;padding:28px">
<h1 style="font-size:22px;margin:0 0 18px">${esc(title)}</h1>${body}${btn}
<p style="margin:24px 0 0;font-size:13px;color:#5B6878">Running training planner</p>
</div></body></html>`;
}

function passwordReset({ email, link, minutes }) {
  const intro = `Someone asked to reset the password for the account ${email}.`;
  const expiry = `The link works once and expires in ${minutes} minutes.`;
  const ignore = 'If you didn’t ask for this, you can ignore this email. Your password won’t change.';
  return {
    subject: 'Reset your password',
    text: `${intro}\n\nChoose a new password here:\n${link}\n\n${expiry}\n\n${ignore}\n`,
    html: layout('Reset your password', [intro, expiry, ignore], { href: link, label: 'Choose a new password' }),
  };
}

function verifyEmail({ email, link, hours }) {
  const intro = `Confirm that ${email} is your email address. You’ll use it to sign in, and to reset your password if you ever forget it.`;
  const expiry = `The link expires in ${hours} hours.`;
  const ignore = 'If you didn’t sign up or change your email, you can ignore this email.';
  return {
    subject: 'Confirm your email address',
    text: `${intro}\n\nConfirm it here:\n${link}\n\n${expiry} ${ignore}\n`,
    html: layout('Confirm your email address', [intro, `${expiry} ${ignore}`], { href: link, label: 'Confirm email address' }),
  };
}

function passwordChanged({ email }) {
  const intro = `The password for your account, ${email}, was just changed, and every other device was signed out.`;
  const warn = 'If this wasn’t you, reset your password straight away using “Forgot your password?” on the sign-in page.';
  return {
    subject: 'Your password was changed',
    text: `${intro}\n\n${warn}\n`,
    html: layout('Your password was changed', [intro, warn]),
  };
}

function emailChanged({ oldEmail, newEmail }) {
  const intro = `The email address for your account was changed from ${oldEmail} to ${newEmail}. From now on, sign in with the new address.`;
  const warn = 'If you didn’t make this change, contact whoever runs this site straight away.';
  return {
    subject: 'Your email address was changed',
    text: `${intro}\n\n${warn}\n`,
    html: layout('Your email address was changed', [intro, warn]),
  };
}

function accountDeleted({ email }) {
  const intro = `The account ${email} and all its data (training plan, notes and custom workouts) have been deleted.`;
  const warn = 'If you didn’t do this, contact whoever runs this site straight away.';
  return {
    subject: 'Your account was deleted',
    text: `${intro}\n\n${warn}\n`,
    html: layout('Your account was deleted', [intro, warn]),
  };
}

module.exports = { passwordReset, verifyEmail, passwordChanged, emailChanged, accountDeleted };
