# Contributing

Thanks for your interest. This project is shared as-is: suggestions and fixes are welcome, but there's no promise of a reply or a release schedule.

## Getting set up

You need Node.js 22.13 or later. No database is needed for development: without `DATABASE_URL`, the app uses a local SQLite file.

```bash
npm install
npm run dev        # http://localhost:3000, restarts when you change a file
```

Password reset and confirmation links are printed in the terminal instead of being emailed, unless you configure an email provider (see the README's Configuration section).

## Before you open a pull request

```bash
npm test           # all tests must pass
npm run lint       # must come back clean
```

GitHub runs both on every pull request, across Node 22 and 24, three time zones, and a real Postgres database.

## What makes a good change

- **Keep the coaching cautious.** The plan deliberately takes the cautious end of every range: smallest safe increases, recovery weeks, holding back after missed weeks. Changes that make plans more aggressive need a strong reason.
- **Add tests with behaviour changes.** Training logic tests live in `test/plan/`, one file per topic. Server and API tests are in `test/api.test.js`.
- **Keep dependencies minimal.** The app has one runtime dependency (`pg`, for Postgres). Prefer small, self-contained code over adding packages.
- **No build step.** The browser loads plain JavaScript files from `public/`. Please keep it that way.
- **Plain English in the interface.** Short sentences, no jargon, and say what the user can do next.

## Reporting bugs and ideas

Use the issue templates. For security problems, don't open a public issue: see [SECURITY.md](SECURITY.md).
