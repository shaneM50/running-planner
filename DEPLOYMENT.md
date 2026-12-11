# Deploying the running planner

This guide takes you from the code on your computer to a live website that keeps your data and updates itself, all on free plans:

```
 you push a commit ──▶ GitHub ──▶ GitHub Actions runs all the tests
                                        │
                         all pass? ─────┼───── any fail?
                             │                    │
                             ▼                    ▼
                  Render deploys it      nothing is deployed; the site
                  to your website        keeps running the last good version
                             │
                             ▼
              your data lives in Neon, so it survives
              deploys, restarts and Render putting the app to sleep
```

| Service | What it does | Cost |
| --- | --- | --- |
| **GitHub** | Stores the code and runs the tests on every push | Free |
| **Neon** | Keeps the data: accounts, plans, notes, custom workouts | Free plan |
| **Render** | Runs the app and serves the website | Free plan |
| **Resend or Brevo** (optional at first) | Sends password reset and confirmation emails | Free plans available |

It takes about 30–45 minutes the first time.

## Contents

1. [Why Neon](#why-neon)
2. [Free plan limits](#free-plan-limits)
3. [Before you start](#before-you-start)
4. [Part 1: Put the code on GitHub](#part-1-put-the-code-on-github)
5. [Part 2: Create the Neon database](#part-2-create-the-neon-database)
6. [Part 3: Deploy to Render](#part-3-deploy-to-render)
7. [Part 4: Automatic tests and deploys](#part-4-automatic-tests-and-deploys)
8. [Part 5: Set up email](#part-5-set-up-email)
9. [Backups and restoring](#backups-and-restoring)
10. [Your everyday workflow](#your-everyday-workflow)
11. [Troubleshooting](#troubleshooting)

---

## Why Neon

Render's free plan has no persistent disk: anything the app saves to its own files is wiped whenever Render deploys, restarts or wakes the app up. So the app keeps its data somewhere else: a Postgres database at Neon, which has a free plan with no time limit.

When the `DATABASE_URL` setting contains a Neon connection string, the app stores everything there. When it isn't set (for example on your own computer), it uses a local SQLite file instead, so local development needs no setup. The app creates its own tables the first time it connects, so there's nothing to set up inside Neon.

---

## Free plan limits

Both free plans are generous for a personal training planner, but it helps to know what they are. Check [render.com/docs/free](https://render.com/docs/free) and [neon.com/pricing](https://neon.com/pricing) for the current details, as they change.

**Render (free web service)**
- The app goes to sleep after 15 minutes without visitors. The next visit wakes it, which takes about a minute; Render shows a loading page meanwhile.
- You get 750 free instance hours a month, enough for one app running all the time. A sleeping app doesn't use them.
- Render may restart the app at any time. With Neon, that doesn't matter.

**Neon (free plan)**
- 1 GB of storage per project. A year of training plans for one person is a tiny fraction of that.
- A monthly allowance of database compute time. The database switches itself off after about 5 minutes without queries and switches back on when needed, so you only use compute while someone is using the app. Normal personal use stays well within the allowance.
- The first request after the database has been asleep takes a moment longer while it wakes.

**What that means in practice:** after a quiet spell, the first page load takes up to a minute while Render wakes the app, and the first sign-in might take a second or two more while Neon wakes the database. After that, it's quick. Your data is always kept.

The app's `/healthz` check, which Render calls regularly, deliberately doesn't touch the database, so it never keeps Neon awake on its own.

---

## Before you start

You need:

- **A GitHub account.** Sign up free at [github.com](https://github.com).
- **A Neon account.** Sign up free at [neon.com](https://neon.com). No payment card needed.
- **A Render account.** Sign up free at [render.com](https://render.com). Signing up with GitHub makes connecting them easiest. No payment card needed for the free plan.
- **Git** on your computer. Check with `git --version`. If it's missing, install it from [git-scm.com](https://git-scm.com/downloads).
- **Node.js 22.13 or newer**, to run the tests locally. Check with `node --version`. See the README if you need to install it.
- **A Resend or Brevo account** for password reset emails (both have free plans). You can add this at the end; see [Part 5](#part-5-set-up-email).

---

## Part 1: Put the code on GitHub

### 1. Check everything works on your computer

Unzip the project, open a terminal in the `running-planner` folder, and run:

```bash
npm install
npm test
```

`npm install` downloads the one dependency (`pg`, the Postgres driver) and creates a `package-lock.json` file that records exactly which version you got. The last lines of `npm test` should show `# fail 0`.

### 2. Create an empty repository on GitHub

1. Go to [github.com/new](https://github.com/new).
2. **Repository name:** `running-planner` (or anything you like).
3. Choose **Private** or **Public**. Either works with Render.
4. Leave **Add a README**, **.gitignore** and **license** turned off. The project already has these, and adding them here causes a conflict on your first push.
5. Click **Create repository**.

### 3. Push the code

In the terminal, in the `running-planner` folder, run these commands one at a time. Replace `YOUR-USERNAME` with your GitHub username:

```bash
git init
git add .
git commit -m "Running training planner"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/running-planner.git
git push -u origin main
```

The `.gitignore` file keeps your local database (`data/`), the downloaded packages (`node_modules/`) and any `.env` file out of the repository. The `package-lock.json` file **is** included, which is what you want: it makes GitHub and Render install exactly the same versions as you.

**If Git asks for a password:** GitHub doesn't accept your account password here. The easiest fix is the GitHub CLI:

```bash
# install it from https://cli.github.com, then:
gh auth login        # choose GitHub.com, HTTPS, and log in with a web browser
git push -u origin main
```

**Or do steps 2 and 3 in one go with the GitHub CLI:**

```bash
git init && git add . && git commit -m "Running training planner" && git branch -M main
gh repo create running-planner --private --source=. --push
```

### 4. Check the tests run on GitHub

1. Open your repository on GitHub and click the **Actions** tab.
2. You'll see a workflow called **Tests** running for your commit. It has eight jobs: the test suite on Node 22 and 24 in three time zones, the whole suite again against a real **Postgres** server (the same kind of database as Neon), and a coverage report.
3. After a couple of minutes, each job shows a green tick, and a green tick appears next to your commit on the repository's main page.

If anything shows a red cross, click it to see which test failed and why.

---

## Part 2: Create the Neon database

### 1. Create a project

1. Sign in to the [Neon Console](https://console.neon.tech).
2. Create a new project. Neon may offer this straight after sign-up.
   - **Name:** `running-planner`
   - **Postgres version:** leave the default.
   - **Region:** choose **AWS Europe Central 1 (Frankfurt)**. The app runs in Render's Frankfurt region, and keeping the two close makes every request faster. If you change Render's region in `render.yaml`, pick the nearest Neon region to match.
3. Create the project. Neon creates a database (usually called `neondb`) and a user for it.

### 2. Copy the connection string

1. On the project's dashboard, click **Connect**.
2. Make sure **Connection pooling** is turned on. The address then contains `-pooler`, which handles connections better when the app wakes up.
3. Copy the connection string. It looks like this:

   ```
   postgresql://neondb_owner:AbC123xyz@ep-cool-name-a1b2c3d4-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require
   ```

**Treat this like a password.** Anyone with it can read and change your data. Don't commit it to GitHub, paste it into chats, or put it in a file in the project. You'll only paste it into Render.

You don't need to create any tables. The app does that itself the first time it connects.

### 3. Optional: try it from your computer

To check the connection string works before deploying, run the app locally against Neon:

```bash
DATABASE_URL='postgresql://...your connection string...' npm start
```

(On Windows PowerShell: `$env:DATABASE_URL='postgresql://...'; npm start`.)

The log should say `Database: Postgres (DATABASE_URL)`. Open http://localhost:3000 and create an account; it's saved in Neon. Stop the app with Ctrl+C.

Without `DATABASE_URL`, `npm start` goes back to using a local SQLite file, so your normal local development never touches the live data.

---

## Part 3: Deploy to Render

The repository includes a `render.yaml` file (a "Blueprint") that tells Render everything about the service:

| Setting | Value |
| --- | --- |
| Plan | Free |
| Region | Frankfurt (change `region` in the file if you like, and use a nearby Neon region) |
| Build and start | `npm install`, then `npm start` |
| Health check | `/healthz`, so Render only switches to a new version once it's working |
| Auto-deploy | **After CI checks pass**: only deploy commits whose GitHub tests passed |
| Database | Your Neon database, from the `DATABASE_URL` setting |
| Node.js | Version 22 |

### 1. Create the service from the Blueprint

1. In the [Render Dashboard](https://dashboard.render.com), click **New** and choose **Blueprint**.
2. Connect your GitHub account if asked, and give Render access to the `running-planner` repository. (You can give it access to just that one repository.)
3. Select the repository. Render reads `render.yaml` and shows the service it will create.
4. Render asks for the settings marked as secret in the file:
   - **`DATABASE_URL`**: paste your Neon connection string from Part 2.
   - **`APP_URL`**: enter `https://running-planner.onrender.com`. If that name turns out to be taken, you'll fix this in step 3.
   - **`MAIL_FROM`, `RESEND_API_KEY`, `BREVO_API_KEY`**: leave these blank for now. Until they're set, emails are printed in the app's log instead of sent. [Part 5](#part-5-set-up-email) covers setting them up.
5. Click **Apply** (or **Deploy Blueprint**). Render creates the service and starts the first deploy.

### 2. Watch the first deploy

1. Click the new **running-planner** service and open **Logs**.
2. After the build, you should see:
   ```
   Running planner on http://localhost:10000
   Database: Postgres (DATABASE_URL)
   Email: printed to this log (no email provider set up)
   Warning: emails, including password reset links, are NOT being sent, only printed here. ...
   ```
   Render runs the app on its own internal port; that's expected. The email warning goes away once you've done [Part 5](#part-5-set-up-email). If the second line says `SQLite file` instead, `DATABASE_URL` isn't set; see [Troubleshooting](#troubleshooting).
3. When the status at the top says **Live**, click the address under the service name (something like `https://running-planner.onrender.com`). The sign-in page should appear.
4. Optional check: add `/healthz` to the address. It should show `{"ok":true}`.

If the deploy fails with `Couldn’t open the database`, the app couldn't connect to Neon. The rest of the message says why; the usual cause is a connection string that was cut short when pasting.

### 3. Set your site's address

Password reset and confirmation emails contain links built from `APP_URL`, so it must match your real address exactly.

1. Copy your service's address from the top of its page in Render.
2. Open **Environment**, set `APP_URL` to that address (starting with `https://`, with no slash at the end), and save.
3. Render redeploys with the new setting. Your data is untouched: it's in Neon.

If you later add your own domain (under **Settings → Custom Domains**), update `APP_URL` to match.

### 4. Create your account

Open your site, choose **Create an account**, and sign up.

While email isn't set up yet, the confirmation email is printed in the service's **Logs**. Look for `----- Email (not sent: no email provider configured) -----` and copy the link from there into your browser to confirm your address.

**Running it just for yourself?** Once your account exists, go to **Environment**, add `ALLOW_SIGNUP` with the value `false`, and save. Nobody else can create an account after that.

### 5. Check your data survives

This is the point of using Neon, so it's worth seeing for yourself:

1. Add a race or change a setting in the app.
2. In Render, open the service, click **Manual Deploy** and choose **Restart service** (or **Deploy latest commit**).
3. When it's live again, reload the site. You're still signed in and your change is still there.

---

## Part 4: Automatic tests and deploys

This is already switched on by two files in the repository:

- **`.github/workflows/test.yml`** tells GitHub Actions to run the full test suite on every push to any branch, and on every pull request. One of the jobs runs everything against a real Postgres server, so database problems are caught before they reach Neon.
- **`render.yaml`** sets Render's Auto-Deploy to **After CI Checks Pass**. When you push to `main`, Render waits for the GitHub checks on that commit to finish, and deploys only if **every** check passed. If any check fails, Render skips that commit and your site keeps running the previous version.

### Check it's set up

In Render, open the service, go to **Settings**, and find **Auto-Deploy** under **Build & Deploy**. It should say **After CI Checks Pass**. If it says **On Commit**, change it: on that setting, Render deploys straight away without waiting for the tests.

### Try it

1. Make a small, harmless change, for example a word in `README.md`.
2. Commit and push:
   ```bash
   git add .
   git commit -m "Try the deploy pipeline"
   git push
   ```
3. On GitHub, open **Actions** and watch the **Tests** run.
4. When all jobs have green ticks, open your service in Render. Under **Events**, a new deploy starts for your commit, and it goes live a minute or two later. Your data is still there afterwards.

### What happens when a test fails

1. On GitHub, the commit gets a red cross and you get an email about the failed run.
2. Render doesn't deploy that commit. Your site keeps running the last version that passed.
3. Click the red cross, then the failed job, to see which test failed and its error message.
4. Fix the problem, run `npm test` locally, commit and push again. When that commit passes, Render deploys it.

If you push again before a run finishes, the older run is cancelled and Render won't deploy that older commit. Only the newest commit that passes gets deployed.

### Skip a deploy for one commit

Add `[skip render]` anywhere in the commit message. The tests still run, but Render won't deploy that commit.

### Recommended: protect the main branch

This makes GitHub refuse changes to `main` unless the tests pass first, so broken code can't even reach the branch Render deploys from.

1. In your repository on GitHub, go to **Settings → Rules → Rulesets** and click **New ruleset → New branch ruleset**.
2. Name it `Protect main` and set **Enforcement status** to **Active**.
3. Under **Target branches**, click **Add target → Include default branch**.
4. Turn on **Require a pull request before merging**.
5. Turn on **Require status checks to pass**, click **Add checks**, and add the test jobs (for example `Node 22.x (UTC)`, `Postgres (like Neon)` and `coverage`). They appear in the list once they've run at least once.
6. Click **Create**.

From then on, you work on a separate branch and open a pull request:

```bash
git switch -c my-change
# ...edit files...
git add . && git commit -m "Describe the change"
git push -u origin my-change
```

GitHub shows a link to open a pull request. The tests run on it. When they pass, click **Merge**; the merged commit is tested again on `main`, and Render deploys it once it passes.

---

## Part 5: Set up email

Until email is set up, password reset and confirmation emails only appear in Render's logs, and the log warns you about it.

**Render's free plan blocks SMTP**, the usual way apps send email, so the app sends through an email provider's **web API** instead, which works over ordinary HTTPS. It supports two providers: Resend and Brevo. Resend is the quickest to set up.

### Option 1: Resend, without a domain (quickest; only emails you)

If you're the only person using the planner, this takes five minutes and needs no domain:

1. Sign up at [resend.com](https://resend.com), using **the same email address you sign in to the planner with**.
2. In Resend, go to **API Keys**, create a key with **Sending access**, and copy it (it starts with `re_`).
3. In Render, open your service's **Environment** and set:

   | Setting | Value |
   | --- | --- |
   | `RESEND_API_KEY` | your key |
   | `MAIL_FROM` | `Running planner <onboarding@resend.dev>` |

4. Save. Render redeploys.

The catch: with the `onboarding@resend.dev` sender, Resend only delivers to the email address of your Resend account. Emails to anyone else are refused, and the log says so. That's fine for a personal app; for others to use it, see option 2.

### Option 2: Resend with your own domain (emails anyone)

1. Do steps 1 and 2 above (any email address is fine for the Resend account).
2. In Resend, go to **Domains**, add your domain, and add the DNS records it shows at wherever your domain is registered. Wait until Resend shows the domain as verified.
3. In Render, set `RESEND_API_KEY` to your key and `MAIL_FROM` to an address on your domain, for example `Running planner <no-reply@yourdomain.com>`. The address doesn't need to be a real mailbox.
4. Save. Render redeploys.

### Option 3: Brevo

1. Sign up at [brevo.com](https://www.brevo.com). Add and verify a sender address, or better, your domain.
2. Create an API key (under **SMTP & API → API Keys**).
3. In Render, set `BREVO_API_KEY` to the key and `MAIL_FROM` to your verified sender, e.g. `Running planner <you@yourdomain.com>`.
4. Save. Render redeploys.

Sending as a free address such as Gmail through Brevo often lands in spam, because those addresses aren't meant to be sent from other services. A verified domain avoids that.

### Check it works

1. In Render's **Logs**, the startup lines should now say `Email: Resend (web API)` or `Email: Brevo (web API)`, with no email warning.
2. On the live site, sign out, choose **Forgot your password?**, and enter your email. The email should arrive within a minute; check your spam folder too.
3. If it doesn't arrive, look in the log for a line starting `Email to ... failed:`. It includes the provider's reason, such as an unverified domain or a sender it doesn't accept.

Like `DATABASE_URL`, these keys are stored in Render, not in your code, so they never end up on GitHub. When developing on your own computer, leave them unset and emails keep being printed to the terminal.

---

## Backups and restoring

**Neon never deletes your data for being idle**, but its undo history is short. Neon can restore your database to an earlier point in time, for example if something gets deleted by mistake, but on the free plan that history only covers the **last 6 hours**. So if you make a mistake, restore quickly from the Neon Console (see Neon's documentation on restoring a branch). For anything older, you need your own copy, below. If you delete the whole Neon project by accident, Neon can recover it for 7 days.

**For a copy you keep yourself**, install the Postgres command-line tools on your computer (they include `pg_dump`) and run:

```bash
pg_dump 'postgresql://...your connection string...' > planner-backup-$(date +%F).sql
```

Keep the file somewhere safe; it contains everyone's data, including email addresses. Doing this every so often means you never depend on a single service.

**Download my data**, on the app's Account page, saves your plan, notes, logged runs and custom workouts as a file, with no tools needed. You can import it back into the same account, or a new one, from the same page. It's a quick backup to take every so often.

**PDF exports** are a simple extra safety net for your own training: export the overall plan and any weeks you care about.

---

## Your everyday workflow

```bash
# 1. make your changes, then check them locally (uses a local SQLite file)
npm test
npm run dev          # optional: try it at http://localhost:3000

# 2. save and send them
git add .
git commit -m "Describe what you changed"
git push
```

GitHub tests the commit on SQLite and on Postgres, and if everything passes, Render deploys it. Your data in Neon carries on untouched. You'll get an email from GitHub if something fails.

---

## Troubleshooting

| Problem | What to check |
| --- | --- |
| `git push` asks for a password and rejects it | GitHub needs a token, not your password. Run `gh auth login` (GitHub CLI), then push again. |
| `git push` is rejected with "fetch first" or "non-fast-forward" | The GitHub repository already had files, usually because a README was added when creating it. Run `git pull --rebase origin main`, then `git push`. |
| Render didn't deploy after a push | On GitHub, check the commit's checks: Render only deploys when all of them pass. Also check that you pushed to `main`, and that Render's GitHub connection still includes the repository (in GitHub under **Settings → Applications → Render**). |
| Render says it found no checks | GitHub Actions didn't run. Make sure `.github/workflows/test.yml` is in the repository, and that Actions is enabled under the repository's **Settings → Actions**. |
| Deploy fails with `Couldn’t open the database` | The app couldn't connect to Neon. Re-copy the connection string from Neon's **Connect** dialog and paste it into `DATABASE_URL` in full, with no spaces or line breaks. Check the Neon project still exists. |
| The log says `Database: SQLite file ...` on Render | `DATABASE_URL` isn't set, so the app fell back to a file that Render wipes. Set it under **Environment** and save. A warning in the log points this out too. |
| `password authentication failed` | The password in the connection string is wrong or was reset in Neon. Copy a fresh connection string from Neon. |
| Build fails with a `node:sqlite` error | Render is using an old Node.js. Make sure `NODE_VERSION` is set to `22` in **Environment**. |
| The first page load is slow | Render's free plan sleeps after 15 minutes without visitors and takes about a minute to wake. Neon's database also sleeps when idle and adds a second or two. After that it's quick. |
| The app shows "Something went wrong" after working fine for weeks | Check the Render log for database errors, and Neon's **Usage** or **Billing** page. If the free compute allowance for the month has run out, the database stays off until the next month starts. Your data isn't deleted. |
| Deploy fails with `Email settings problem: MAIL_FROM is required` | You set an API key but not `MAIL_FROM`. Add it under **Environment**, e.g. `Running planner <onboarding@resend.dev>`. |
| Emails aren't arriving | Check the startup line `Email: ...` in the log to see which provider is in use, and look for `Email to ... failed:` with the provider's reason. Don't use SMTP settings on the free plan; Render blocks them. With Resend's `onboarding@resend.dev` sender, only your own Resend account address receives emails. |
| Links in emails point to the wrong site | Set `APP_URL` to your site's exact address, starting with `https://`. |
| Someone can't get a reset email | On your computer, run `npm install`, then `DATABASE_URL='<your Neon connection string>' npm run set-password -- their@email.com`. It prints a temporary password for them and signs them out everywhere. |
