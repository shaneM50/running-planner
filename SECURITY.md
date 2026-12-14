# Security

## Reporting a vulnerability

Please don't report security problems in public issues.

Use GitHub's private reporting instead: on the repository's **Security** tab, choose **Report a vulnerability**. Include what you found, how to reproduce it, and what an attacker could do with it.

This project is shared as-is, so there's no guaranteed response time, but reports are taken seriously.

## If you run your own copy

You're responsible for your own deployment. In particular:

- Keep your `DATABASE_URL` and any email API keys in your host's environment settings, never in the code.
- Set `ALLOW_SIGNUP=false` once your own account exists, if the site is just for you.
- Keep Node.js and the `pg` package up to date.

See the README's "Security" notes for how the app handles passwords, sessions and rate limits.
