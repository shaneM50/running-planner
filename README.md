# Running training planner

A web app for planning your running training around the races you care about. Free and open source under the [MIT licence](LICENSE).

![The plan: a year of weekly volume coloured by training phase, with races marked](docs/screenshots/plan.png)

You tell it your goal races and how much you run now. Each race distance sets how far the plan builds, following established coaching guidelines and erring on the cautious side. It lays out your training from your start date to at least a year ahead, and keeps rolling forward, so you can use it for years: easy base building, harder build and peak blocks, a taper before each key race, and recovery afterwards. Each week gets a day-by-day schedule of workouts. Every workout links to a library entry explaining what it is, why you're doing it, how to run it, and how hard it should feel.

As the year goes on, you tick off sessions, log what you actually ran, keep notes, and swap workouts to fit your life. You can export the whole plan, or any single week, as a PDF to send to a coach, a training partner or yourself. Everything is saved to your account on the server, and the app works on phones, tablets and desktops, where you can add it to your home screen to open it like an app.

<p>
  <img src="docs/screenshots/phone-week.png" alt="A week on a phone: each day's workouts, with a strength session added" width="260">
  <img src="docs/screenshots/library.png" alt="The workout library" width="520">
</p>

**Quick start:** with Node.js 22.13 or later, run `npm install` and `npm start`, then open http://localhost:3000. No database or email setup is needed to try it. To put your own copy online for free, see [DEPLOYMENT.md](DEPLOYMENT.md).

> **Health note.** This app gives general training guidance, not medical advice. It can't know your health, injuries or how you're feeling on the day. Check with a doctor before starting a new training programme, especially if you have a medical condition or haven't trained for a while, and stop and get advice if you feel pain, dizziness or chest discomfort.

---

## Contents

- [Features](#features)
- [Using the app](#using-the-app)
- [How the plan is built](#how-the-plan-is-built)
- [The stack](#the-stack)
- [Running it locally](#running-it-locally)
- [Configuration](#configuration)
- [Tests](#tests)
- [Project layout](#project-layout)
- [API reference](#api-reference)
- [Deploying](#deploying)
- [Limitations and ideas](#limitations-and-ideas)
- [Contributing](#contributing)
- [License](#license)

---

## Features

- **A year at a glance, for years.** A chart of 52 weeks at a time shows planned mileage as bars, coloured by training phase, with your races, today's week and what you actually ran. Move back through your history or forward to races years ahead, with planned and logged totals for each year.
- **Plans built around your races.** A races get a full build, peak and taper. B races get a short taper. C races are treated as training runs. Recovery weeks follow automatically.
- **Coaching-guide progression.** Each race distance sets a peak weekly volume and peak long run. Mileage rises only as fast as it needs to get there, never above the safe maximum weekly increase, with a recovery week after every three build weeks. If a race is too soon to build safely, the plan says so.
- **Several workouts per day.** Add any workout from your library to a day, such as strength or cross-training after an easy run, or a second run with its own distance.
- **A strength session every week**, added to a day alongside a run so it doesn't change your mileage, and lighter around races, following coaching guidelines for tapering.
- **Day-by-day sessions.** Each week is split into runs based on how many days you run and which day you do your long run. The first four weeks are all easy; after that there's one quality session a week at most: strides in base, intervals (5K, 10K) or tempo (half, marathon) in build, race-pace work in peak, sharpeners in the taper.
- **Workout library.** 29 built-in workouts, each with a summary, purpose, step-by-step instructions, effort guide and tips. Add your own or copy and customise a built-in one.
- **Swap any day.** Replace a planned workout with anything from the library. The week's distance is rebalanced across the other days.
- **Training log.** Tick off sessions, record actual weekly mileage, and keep notes for each week.
- **Your own adjustments.** Override any week's planned mileage. Switch between kilometres and miles at any time.
- **PDF export.** Download or share the overall plan (races, the year's chart and a week-by-week table, without workout details), or a single week with every session and full workout instructions.
- **Works on any screen.** Designed for phones, tablets and desktops, with large touch targets on touch screens.
- **Email sign-in with password recovery.** Each person signs in with their email address and has their own plan and custom workouts. Forgotten passwords are reset with an emailed link.
- **Add it to your home screen.** It opens like an app: full screen, with its own icon. It needs an internet connection, as in the browser.
- **Light and dark mode.** Follows your device setting, or choose Light or Dark on the Account page.

---

## Using the app

### 1. Create an account

Open the app and choose **Create an account**. Enter your email address and a password of at least 8 characters. Your email is what you sign in with; there are no usernames.

You're signed in straight away. We also send you an email with a link to confirm the address. Until you click it, a bar at the top of the app reminds you, with a **Send it again** button in case the email didn't arrive.

You'll stay signed in for 30 days on that device.

### 2. Tell it about your running

The first time you sign in, **Let's build your plan** asks a few questions. It stays open until you click **Build my plan**, so the plan always starts from your answers:

| Question | What it's for |
| --- | --- |
| **Units** | Kilometres or miles. |
| **How much you run a week now** | Use what you've run in the last few weeks without pain or injury. Your plan builds from here. |
| **Your longest run lately** | The long run builds from here. |
| **Run days per week** | 3 to 7. Up to 5 keeps a rest day either side of the long run. |
| **Long run day** | Workouts and rest days are arranged around it. |

Your plan starts this week; there's no start date to set. After that, you don't need to update your weekly volume or long run as you get fitter: the plan, and what you log, show where you are now.

**Your running** (on the Plan page) shows what the plan is building from, and lets you change your units, run days and long run day at any time. Changing them updates every week you haven't set by hand.

**Starting again after a break or injury?** Use this link in **Your running** to enter what you're running now. From this week on, the plan builds again from there, as gently as before, and your races are rechecked. Earlier weeks stay as they were. Each fresh start simply replaces what the plan builds from; there's nothing to undo or keep track of.

### 3. Add your races

Use **Add race** for each upcoming race. Without races, your plan holds your current volume steady; with them, it builds toward each one. For each race, set:

- **Name**
- **Date**
- **Distance:** 5K, 10K, half marathon or marathon
- **Priority:**
  - **A:** your main goal races. The plan builds towards each one's peak weekly volume and long run (see [How the plan is built](#how-the-plan-is-built)), tapers for 1 week (2 for a marathon), then recovers. Under each A race, the Races panel shows what it builds to, and warns you if the race is too soon to get there safely.
  - **B:** races you want to finish comfortably but not race all out, such as a half marathon before an A half you're racing for a time. You still need to be ready to finish, so the plan builds toward a B race's targets (the same peak volume and long run for its distance) by the week before it, then carries on toward your next A race. B races get a lighter week beforehand and a shorter recovery after, and their card in the Races panel shows what they build to or flags them if they're too soon.
  - **C:** training races. The race week is adjusted to fit the race in, but nothing else changes.

Each race card shows how far away it is ("In 17 weeks"). It also warns you if the date is before the plan starts.

### 4. Read the chart

The plan starts the week you begin and always reaches at least 2 years past today, further if you've added a race beyond that (up to 10 years ahead). It keeps rolling forward as time passes, so there's no need to start a new plan each year. The chart covers the whole plan and opens 8 weeks before today:
- **Scroll or swipe it sideways** to move back through your history or forward to races ahead. On a wide screen 52 weeks fit across; on a phone, about half a year. The scale stays pinned on the left.
- **‹ Earlier** and **Later ›** scroll a quarter (13 weeks) at a time. The dates shown between them are the 52 weeks from the left edge.
- **Today** scrolls back to now and selects this week.
- Below the legend, each calendar year shows its planned distance, and what you've logged.

The summary above the chart, and **Export plan PDF**, cover the 52 weeks from the left edge of the chart.

**Finished weeks are kept as they were.** Once a week is over, its plan (phase, distance, long run and each day's workouts) is saved as it stood. Later changes to races or settings only affect this week and the weeks ahead, and the plan carries on smoothly from what came before. A finished week's plan can't be edited, but you can still log what you ran, tick off sessions, mark it as missed and add notes.

Each bar is one week. Its height is the planned mileage and its colour is the training phase:

| Colour | Phase | What it's for |
| --- | --- | --- |
| Green | **Base** | Aerobic fitness and durability, mostly easy running |
| Blue | **Build** | Threshold and interval work while mileage climbs |
| Amber | **Peak** | The hardest, most race-specific weeks |
| Purple | **Taper** | Less mileage so you arrive at the race fresh |
| Red | **Race week** | The race plus short, easy runs |
| Grey | **Recovery** | Easy running while you recover from a race |

Paler bars are easier weeks. A red dot marks a race, with A and B races labelled. The dashed line marks today. Once you start logging, a thin dark line inside each bar shows what you actually ran.

Click or tap a bar to open that week. You can also use the keyboard: Tab to the chart, the arrow keys to move between weeks, and Enter to select.

### 5. Work through each week

The week panel shows:

- **The phase and what it's for**, plus any races that week.
- **Planned mileage.** Type a number to override the suggestion, for example during a busy week. **Use suggested** puts it back.
- **Actually ran.** Your real total for the week.
- **Seven days of sessions**, each with its distance. Rest days show no distance.
- **Notes** for anything worth remembering: niggles, sleep, weather, how a session felt.

**Change the phase of a week.** The coloured phase label under the week's title is a menu. Choose a different phase, for example **Recovery** when you're ill or travelling, or **Build** to start harder work earlier. The week's mileage and workouts change to match, and the weeks after it carry on from there. **Use planned phase** puts it back. Race weeks can't be changed this way; move or remove the race instead.

**Several workouts on a day.** Each day lists its workouts. The first is the one the plan chose (or one you swapped in). Under it, **+ Add workout** opens your workout library: search or browse, and pick one to add to that day. Runs you add get their own distance box, and their distance counts toward the week's total and its bar in the chart. Other workouts, like strength or cross-training, have no distance. Remove an added workout with its **×**. Ticking a day marks all of its workouts done, and fills in **Actually ran** with the day's total distance.

**Strength training.** Every week includes one strength session ("Strength for runners": squats, lunges, calf raises, core), listed on a day alongside a run. Click it for the full routine. Where it goes by default:
- **3 run days:** it gets a day of its own, a rest day that isn't the day before the quality session or the long run. With a Sunday long run, that's Friday.
- **4 or more run days:** it goes on the quality session day, which keeps easy days easy.
- **Weeks without a quality session** (the first four weeks, recovery weeks and after a race): an easy day that isn't the day before the long run.

On a day you also run, do strength later in the day, at least 6 hours after the run. It's never placed the day before a quality session or the long run. These are only defaults: some people prefer strength after an easy run, so move it wherever suits you. 

**Strength in a taper.** There's little research on tapering strength training for runners, so the plan follows rough guidelines:

| Week | 5K, 10K, half marathon | Marathon |
| --- | --- | --- |
| First taper week | Core and upper body (light): no lower-body work | Light strength (taper): limited lower-body work, body weight only |
| Second taper week | (no second week) | Core and upper body (light) |
| Race week | Core and upper body (light), at least 3 days before the race | Same |

B races get Core and upper body (light) in their lighter week. If a race falls too early in race week to leave 3 days, there's no strength session that week. Taper and race weeks say this in their description, and the two light sessions carry the guidance as tips. Nothing new during a taper: don't start a strength programme or add high-intensity work. Normal strength comes back after the race.

To change it for a week, remove it with **×** and, if you want it on a different day, add Strength for runners to that day with **+ Add workout**. Adding strength to any day yourself replaces the automatic one for that week.

**Make a week easier.** Base, build and peak weeks have an **Easier week** switch next to the phase. Tick it when you need a lighter week: volume drops by 30%, the long run is shorter, and every run is easy (RPE 6 or below). The automatic easier week then counts afresh from that week, so it comes four weeks later. Unticking an automatic easier week turns it into a normal week. **Use planned week** undoes your choice.

**Change the distance of a run.** Click or tap any run's distance and type a new one. Only that run changes; the other days keep their suggested distances, and the week's total (and its bar in the chart) updates to match. Changed distances are highlighted, with a ↺ button to go back to the suggestion, and **Use suggested distances** resets the whole week. If you later change the week's planned mileage, only the runs you haven't changed are adjusted. Rest days, race days and cross-training don't have a distance to change.

**Missed a week?** Log what you actually ran, or use **I missed this week** to record 0. Once that week is over, if you ran under 75% of the plan, the plan holds back instead of catching up:
- **After one short week,** the next week repeats your last full week instead of rising.
- **After two or more short weeks in a row,** it steps back to about 80% of your last full week, then builds again.
- **The long run steps back the same way,** and the missed kilometres are never added back later.
- **Then it builds back up.** With a race ahead, toward the race's targets as usual. With no race ahead, back to the level you were holding before (your starting volume, or where you settled after a race or a fresh start), at most 10% a week, and then it holds there again.

**I missed this week** counts straight away, even for this week or one ahead (say, a planned holiday), so the following week adjusts immediately; **Undo** takes it back. A number you type is only judged once the week is over, so logging a week in progress doesn't trigger anything early. The week explains what happened. **Keep the plan as it was** undoes it for that week, and **Hold this week instead** puts it back. Your races are rechecked too: if the lost time means a race can't be reached safely, its card says so. Only weeks you log or mark as missed are judged.

Tick the box next to a day when you've done it. Ticking days fills in **Actually ran** for you by adding up the ticked sessions. If you type your own total instead, ticking stops changing it.

Use the arrow buttons at the top of the panel to step between weeks.

### 6. Look up a workout

Click any session name to open its details:

- **Why:** what the workout develops.
- **How to do it:** warm-up, main set and cool-down, step by step.
- **Effort:** how hard it should feel, as a rating of perceived effort (RPE) and a talk test.
- **Tips:** common mistakes and practical advice.

### 7. Swap a workout

When you open a workout from a day in your plan, you'll see **Do a different workout this day**. Pick anything from the library, such as cross-training instead of a run or a fartlek instead of intervals.

The swap is marked in the week view, and the week's mileage is rebalanced. If you swap a run for cross-training, strength or rest, its distance moves to your other runs. If you swap a rest day for a run, the run takes a share of the week. **Go back to the planned workout** undoes a swap. Race days can't be swapped.

### 8. Use the workout library

The **Workout library** tab lists every workout, grouped by type: easy, long run, workout, race, recovery, cross-training, strength and rest. Use the search box or the type filter to find one.

- **New workout** creates your own. Give it a name, type, summary, purpose, steps (one per line), effort and tips. Your workouts are marked **yours** and only you can see them.
- **Copy and customise** on a built-in workout starts a new workout pre-filled with its details.
- **Edit** and **Delete** appear on your own workouts. Deleting a workout also removes it from any day you'd swapped it into.

Built-in workouts can't be edited in the app. To change them for everyone, edit `exercises.seed.js` and restart the server.

### 9. Export and share as PDF

There are two exports:

| Export | Where to find it | What's in it |
| --- | --- | --- |
| **Overall plan** | **Export plan PDF** under the summary at the top of the plan | The 52 weeks on screen: your races, a chart, what each phase is for, and a week-by-week table with dates, phase, planned mileage and races. Workout details are left out, so it's a clean overview to share. |
| **Single week** | **Export week PDF** in the week panel | Each day's session and distance, the weekly total and any logged mileage, then full instructions for every workout that week: why, step by step, effort and tips. Tick **Include my notes for this week** to add your notes. |

When you choose an export, the app saves any pending changes, builds the PDF and shows **Download PDF**. On phones and tablets that support it, a **Share** button also appears. It opens your device's share sheet, so you can send the PDF straight to WhatsApp, Mail, Messages or AirDrop. The popup closes by itself once the PDF is downloaded or shared.

Dates in the PDF use your browser's language, for example "Lunes, 7 dic" in Spanish.

### Using it on a phone

Everything works the same on a phone:
- Swipe the chart sideways to move through your plan. It scrolls to keep the selected week in view.
- The week panel, races and **Your running** stack in a single column.
- Workout details and exports open as a sheet from the bottom of the screen.


### 10. Manage your account

The **Account** tab shows the email you're signed in with and whether it's confirmed, and lets you:

- **Change your email address.** We send a link to the new address. Until you click it, you keep signing in with your current address, so a typo can't lock you out. Once confirmed, you sign in with the new address and the old one gets an email saying it was changed. **Cancel the change** stops a change that's waiting.
- **Install the app.** Adds it to your home screen (or desktop) so it opens like an app, full screen with its own icon:
  - **Chrome, Edge and Android:** use the **Install the app** button on the Account page, or the browser's **Install app** menu item.
  - **iPhone and iPad:** in Safari, tap **Share**, then **Add to Home Screen**. The Account page shows these steps on an iPhone.

  The installed app needs an internet connection, just like the website. Opened without one, it shows a "You're offline" screen with **Try again**. If a change can't be saved because the connection drops, it says so and saves as soon as you're back online; keep the app open until then.
- **Appearance.** Choose **Match my device** (the default), **Light** or **Dark**. The choice is remembered on each device, so you can have dark on your phone and light on your laptop, and it applies as soon as the page opens.
- **Download your data.** **Download my data** saves everything you've put in the app as a JSON file: settings, races, plan, notes, logged runs and custom workouts. Keep it as a backup.
- **Import from a file.** Choose a file you downloaded, check the summary, and click **Import**. It replaces your current plan and adds the file's custom workouts. Workouts you already have aren't duplicated, and days in the plan that used them are updated to match. It works in a new account too.
- **Delete your account.** Enter your password and confirm. This permanently removes your account, plan, notes and custom workouts, and signs you out everywhere. Export any PDFs you want to keep first. Afterwards, the same email address can sign up again from scratch.
- **Change your password.** Enter your current password and the new one twice. Your other devices are signed out, and you get an email saying the password was changed.

### Forgot your password?

1. On the sign-in screen, choose **Forgot your password?**
2. Enter the email you sign in with and choose **Send reset link**.
3. Open the email and click **Choose a new password**. The link works once and expires after an hour.
4. Enter your new password twice. You're signed in, every other device is signed out, and you get an email confirming the change.

You'll see the same "Check your email" message whether or not there's an account for that address. If nothing arrives, check your spam folder and make sure you typed the address you signed up with. Resetting your password also confirms your email address, since you've just shown you can read it. If you can't get reset emails at all (for example, you signed up with a mistyped address), the site's administrator can set a temporary password for you (see [Troubleshooting](#troubleshooting)).

Requests are limited to one reset email a minute per account. Asking for a new link cancels any earlier one.

### Saving

Every change saves automatically a moment after you make it. The status line under the summary shows **Saving…** and then **Saved**. If a save fails, the message says why, and your next change will try again.

---

## How the plan is built

The training logic lives in `public/plan.js`. It runs in the browser, so the plan updates instantly as you edit.

**Coaching rules.** The plan follows established coaching guidelines, always taking the cautious end of any range.

| Race | Peak long run | Peak weekly volume | Longest run | Taper |
| --- | --- | --- | --- | --- |
| 5K | 10 km | 25 km | 2 weeks before | 1 week + race week |
| 10K | 14 km | 30 km | 2 weeks before | 1 week + race week |
| Half marathon | 18 km | 40 km | 2 weeks before | 1 week + race week |
| Marathon | 30 km | 55 km | 3 weeks before | 2 weeks + race week |

With 3 run days, peak weekly volume is 5% lower so midweek runs don't get too long. If you already run more than a race's peak, your volume holds rather than rising (a 5K doesn't need a 60 km week). For marathons, recreational runners should keep long runs to about 2.5 hours even if that falls short of 30 km, since longer runs add more fatigue than benefit for most. The app doesn't know your pace, so it can't apply this itself: the long run workouts used in marathon training carry it as a tip, and you can shorten a long run by tapping its distance.

**Phases.** The plan works backwards from each A race: race week, the taper before it, and before that up to 3 weeks of peak and 8 of build. Each B race gets a single lighter week before it. After each race comes a reverse taper (below), and after an A race, a first week back at base.

Each race keeps its own taper, race week and recovery: a later race's build can't take them over. When A races are close together, the build in between gets shorter instead. With races about 3 months apart, each cycle looks like this:

1. 1–2 weeks of recovery and reverse taper (3 after a marathon)
2. 1–2 weeks of base, mostly easy, with one light workout in the first week back
3. 6–7 weeks of progressive build and peak
4. 2 weeks of taper into the race

B and C races sit inside a build without interrupting it. B races still set targets the build must reach in time, and there's no recovery week in the week before a B race's taper; C races set none. Any week not claimed by a race block is base, and race weeks always stay race weeks.

**After a race: the reverse taper.** Volume ramps back up over a few weeks, roughly mirroring the taper, because muscles, tendons and the immune system are still recovering after the soreness fades:

| Race | Week 1 | Week 2 | Week 3 | Then |
| --- | --- | --- | --- | --- |
| 5K | 65% | | | base |
| 10K | 60% | | | base |
| Half marathon | 50% | 78% | | base |
| Marathon | 35% | 55% | 80% | base |

Percentages are of the level you raced off. "Base" means 80% of that level, not back to peak: a peak is the top of a build, not somewhere to live all year. From there, volume climbs again toward the next race's targets. B races are run at a controlled effort, so they skip the first, lightest week, and settle at 90%. C races are training runs with no recovery.

Volume comes back before intensity: the first recovery week is all easy running, later recovery weeks allow strides, and the first week back at base has one light workout (a fartlek). That keeps hard efforts away for roughly a day per mile raced, about 2 weeks after a half and 3–4 after a marathon. The week's description in the app lists the signs to hold back for: lingering soreness, heavy legs on easy runs, a raised resting heart rate, poor sleep, or a pain that doesn't ease as you run. To give yourself more time, change the next week's phase to Recovery.

**Weekly volume.**
- Your first week is your current volume (or, after a fresh start, the running you entered then).
- Volume rises toward the next A race's peak at the smallest steady rate that gets there in time. That's usually 5–10% a week or less: a race far away rises gently, and many weeks rise only a little.
- The safe maximum weekly increase for your volume is the ceiling, never the target:

  | Current weekly volume | Maximum increase |
  | --- | --- |
  | Under 8 km | 50% |
  | 8–16 km | 35% |
  | 17–32 km | 25% |
  | 33–48 km | 20% |
  | 49–64 km | 15% |
  | 65–80 km | 10% |
  | Over 81 km | 7% |

  If a race date needs rises above 10%, the plan uses them, up to that ceiling, and the race's note says so, suggesting a later race for gentler increases.
- After missed running, the plan holds or reduces volume instead of catching up: see "Missed a week?" in [Using the app](#using-the-app).
- If the target can't be reached within those limits, the plan doesn't push harder. The race's note says what it can reach and suggests a later or shorter race. With no A race ahead, volume holds steady.
- A recovery week follows every three build weeks (every two if you run under 16 km a week), at 30% less volume, all easy. Volume then returns to about where it was.
- Before a race, recovery weeks are counted back from its taper: 3 full weeks into the taper, a recovery week, 3 full weeks, and so on. So the run-in to any A or B race is never more than 3 hard weeks. If that pattern would put a recovery week at the very start of a block (straight after the plan's first weeks or a race's recovery), it's dropped or moved a week later, so a block can open with up to 4 full weeks. With no race ahead, recovery weeks are counted forward.
- Taper weeks run at 75% of the last full week (85% then 70% for a marathon's two).
- Race week is the race distance plus a small amount of easy running.
- Recovery weeks follow the reverse taper table above.

**The long run.** It starts from your longest recent run and grows about 1 km per build week toward the race's peak long run, shrinking in recovery and taper weeks. It's kept to a sensible share of the week: up to 50% with 3 run days, down to 30% with 7, or the race's own target share if that's higher (18 of 40 km for a half).

**Daily sessions.** Run days are arranged backwards from your long run day. With up to 5 run days a week, the days before and after the long run are always rest days; with 6, the day after it is; with 7 there's no rest day. The one exception is race week, which has a short shakeout run the day before the race. The quality session falls about 3 days before the long run. There's at most one a week, none in the first four weeks or in recovery weeks.

| Run days | Days (long run on Sunday) |
| --- | --- |
| 3 | Tue, Thu, Sun |
| 4 | Tue, Thu, Fri, Sun |
| 5 | Tue, Wed, Thu, Fri, Sun |

The long run takes its own distance; the other runs share the rest of the week evenly, with the quality run slightly longer. Each day's distance is rounded to the nearest 0.5.

In peak weeks, the sessions match the distance of your next goal race. For example, marathon training gets marathon-pace blocks and long runs with marathon-pace segments, while 5K training gets 400 m repeats.

This is a general-purpose plan generator, not personalised coaching. Listen to your body, and adjust or override anything that doesn't suit you.

---

## The stack

The app is deliberately light: **one npm dependency** (`pg`, the Postgres driver, only used when `DATABASE_URL` is set), no build step, and no framework to keep up to date. Everything else, including the web server, SQLite, the email sender and the PDF writer, uses Node's built-in modules.

| Layer | Technology | Notes |
| --- | --- | --- |
| Runtime | **Node.js 22.13+** | Uses only built-in modules |
| Web server | `node:http` | A small router in `server.js`, about 30 lines |
| Database | **Postgres** (e.g. Neon) via `pg`, or **SQLite** via `node:sqlite` | Postgres when `DATABASE_URL` is set, which is what the live site uses. Otherwise a SQLite file, which is handy locally and needs nothing installed |
| Passwords | `crypto.scrypt` | Salted, memory-hard hashing with timing-safe comparison |
| Sessions | Random 256-bit tokens | Stored as SHA-256 hashes in the database; sent as `HttpOnly`, `SameSite=Lax` cookies |
| Email | Built-in mailer (`mail/`) | Resend or Brevo web APIs (work where SMTP is blocked), or any SMTP provider; prints emails to the log in development |
| Frontend | Plain HTML, CSS and JavaScript | No framework or bundler; the chart is hand-built SVG; responsive CSS for phones, tablets and desktops |
| PDFs | Built-in PDF writer (`pdf/`) | Generated on the server with the standard Helvetica fonts; no libraries |
| Fonts | Barlow and Barlow Condensed | Loaded from Google Fonts, with system font fallbacks |
| Tests | `node:test` and `node:assert` | Node's built-in test runner |
| CI | GitHub Actions | Node 22 and 24, three time zones |
| Container | Docker (optional) | `node:22-alpine` |

### How the pieces fit together

```
Browser                                  Server (Node.js)
┌────────────────────────────┐           ┌──────────────────────────────┐
│ index.html                 │  HTTPS    │ server.js                    │
│ plan.js  → builds the plan │ ───────▶  │  /api/*  JSON API            │
│ app.js   → UI, saving      │ ◀───────  │  /*      static files        │
└────────────────────────────┘   JSON    │        │                     │
                                         │        ▼                     │
                                         │ db.js → Postgres (Neon)      │
                                         │         or SQLite locally    │
                                         │   users, sessions, tokens,   │
                                         │   plans, exercises           │
                                         │        │                     │
                                         │ mail/ → SMTP → your inbox    │
                                         └──────────────────────────────┘
```

- **Finished weeks are saved as snapshots.** When the app loads, any week that has ended gets a snapshot of its plan stored with it (`frozen`: phase, distance, long run and days). The plan uses the snapshot for that week instead of recalculating it, and grows the following weeks on from it. Snapshots take about half a kilobyte a week, so ten years of history is around 240 KB.
- **Installable, but online.** `manifest.webmanifest` and the icons let browsers install the app. The service worker (`sw.js`) is deliberately minimal: it only keeps `offline.html` and one icon, so pages and data always come from the server. The server fills in the worker's version from a fingerprint of `public/`, so each deploy refreshes the offline page.
- **Weeks are stored by date.** Each week's notes, logs and edits are saved under the date of its Monday (for example `2026-12-07`), not its position in the plan, so they stay with the right week whatever the start date. Plans saved by earlier versions, which numbered their weeks, are converted automatically when they load.
- **The plan is computed in the browser.** The server stores only your inputs: settings, races, overrides, ticks, notes and swaps. These are saved as a single JSON document per user. The plan is rebuilt from them each time, so improving the logic in `plan.js` improves everyone's plan without migrating any data.
- **The workout library lives in the database.** Built-in workouts are written from `exercises.seed.js` every time the server starts, so edits to that file roll out automatically. Custom workouts are rows belonging to a user. Plans refer to workouts by a stable `slug`, so renaming a workout never breaks a plan.
- **PDFs are generated on the server.** They use the same `plan.js` as the browser, so a PDF always matches what you see in the app. The small PDF writer in `pdf/writer.js` handles pages, text, shapes and word wrapping. `pdf/exports.js` lays out the two documents.
- **Emails are sent in the background.** The server answers straight away and hands the email to your email provider afterwards, so a "forgot password" request takes the same time whether or not the account exists. The SMTP client in `mail/mailer.js` refuses to send over an unencrypted connection unless you explicitly allow it. Without `SMTP_HOST` set, emails are printed to the terminal instead, which is handy for local development.
- **One database layer, two databases.** `db.js` gives the rest of the app a small async interface (`get`, `all`, `run`, `transaction`) and writes SQL that works on both Postgres and SQLite. The test suite runs against both in CI, so they behave the same.
- **Database tables:**

  | Table | Holds |
  | --- | --- |
  | `users` | Sign-in email and whether it's confirmed, a new email waiting for confirmation, password hash and salt |
  | `sessions` | Hashed session tokens with expiry times |
  | `tokens` | Hashed one-time tokens for password reset and email confirmation links, with expiry times |
  | `plans` | One JSON document per user |
  | `exercises` | Built-in workouts (`owner_id` is NULL) and users' own |

  Deleting a user deletes their sessions, tokens, plan and workouts too.

  Databases from earlier, username-based versions are upgraded automatically when the server starts. Each account's sign-in email becomes its confirmed email if it had one, otherwise its unconfirmed email, otherwise `<username>@users.invalid`. People with a placeholder address sign in with it and change it on the Account page.

### Security measures

- Passwords are salted and hashed with scrypt, never stored in plain text.
- A wrong password and an unknown email get the same error. A hash is computed in both cases so response times don't reveal which accounts exist.
- Session tokens are stored hashed. Signing out deletes the session on the server.
- Cookies are `HttpOnly` and `SameSite=Lax`, and `Secure` when served over HTTPS.
- The API accepts only JSON bodies. Combined with `SameSite` cookies, this blocks cross-site form attacks (CSRF).
- Sign-in and sign-up are rate limited to 20 attempts per IP address per 15 minutes.
- Each account also allows at most 20 wrong passwords per 15 minutes, wherever the attempts come from, so changing address doesn't help someone guessing passwords. It works the same on any host, with no settings. Unknown emails are limited the same way, so the limit doesn't reveal which accounts exist. A correct password clears the count. Someone who knows your email could deliberately lock you out for 15 minutes, but "Forgot your password?" isn't affected, and resetting your password lifts the lock straight away. The same limit covers the password checks for changing your password and deleting your account.
- All input is validated and length-limited on the server. All user content is escaped before it's displayed.
- Pages are sent with a strict Content Security Policy, `X-Frame-Options: DENY` and `nosniff` headers.
- Static file serving is locked to the `public/` folder.

Password recovery:
- Reset and confirmation links contain a random 256-bit token. Only its SHA-256 hash is stored.
- Reset links expire after 1 hour and confirmation links after 24 hours. Each works once, and asking for a new one cancels the old one.
- Reset links go to the account's sign-in address. A new address only replaces the old one after a link sent to it is clicked, so nobody can point an account at an inbox they don't control. Each address can belong to only one account.
- If someone signs up with your address before you do, "Forgot your password?" still sends the reset link to you, so you can take the account over.
- The "forgot password" response is identical whether or not the account exists, and emails are sent in the background so timing doesn't give it away either. (Sign-up does say when an address already has an account, as most sites do, so people know to sign in instead.)
- When the email address changes, the old address is told, and reset links sent to it stop working.
- Links are built from `APP_URL`, never from the request's `Host` header. This prevents attackers from tricking the server into emailing a link to their own site ("reset link poisoning").
- Resetting or changing a password signs out every other device, cancels outstanding reset links, and emails the account holder.
- Reset emails are limited to one a minute per account, on top of the per-IP rate limit.
- Email addresses are strictly validated, which also blocks email header injection.

---

## Running it locally

### Prerequisites

You need **Node.js 22.13 or newer**. Check with:

```bash
node --version
```

If you need to install or upgrade it, use the installer from [nodejs.org](https://nodejs.org) (choose the LTS version), or a version manager:

```bash
# with nvm (macOS / Linux)
nvm install 22
nvm use 22

# with fnm
fnm install 22
fnm use 22

# with Homebrew (macOS)
brew install node@22
```

You don't need a database server for local development: without `DATABASE_URL`, the app uses a SQLite file. To use Postgres locally (for example your Neon database), run `npm install` once to get the `pg` driver and set `DATABASE_URL`.

### Get the code

```bash
git clone https://github.com/YOUR-USERNAME/running-planner.git
cd running-planner
```

Or unzip the download and `cd` into the folder.

### Start the server

```bash
npm start
```

You should see:

```
Running planner on http://localhost:3000
Database: SQLite file /path/to/running-planner/data/planner.db
```

Open **http://localhost:3000** in your browser and create an account.

The database file is created automatically in `data/` the first time you start the server. It's listed in `.gitignore`, so your data is never committed. To start over with an empty database, stop the server and delete the `data/` folder.

### Development mode

```bash
npm run dev
```

This restarts the server automatically whenever you save a file in the project. For frontend changes in `public/`, just refresh the browser.

### Using a different port or database

```bash
PORT=8080 DB_PATH=./my-data/planner.db npm start
```

On Windows PowerShell:

```powershell
$env:PORT=8080; npm start
```

### Run with Docker instead

```bash
docker build -t running-planner .
docker run -p 3000:3000 -v planner-data:/data running-planner
```

The `-v planner-data:/data` part keeps your database in a Docker volume, so it survives container restarts.

### Troubleshooting

| Problem | Fix |
| --- | --- |
| Accented letters show as "?" in a PDF | PDFs use the standard Helvetica font, which covers English and Western European languages. Other scripts (for example Greek, Cyrillic or Chinese) aren't supported yet. |
| `No such built-in module: node:sqlite` | Your Node.js is too old. Upgrade to 22.13 or newer. |
| `DATABASE_URL is set but the "pg" package isn't installed` | Run `npm install`. |
| `Couldn’t open the database: ...` | With Neon, check that `DATABASE_URL` is the full connection string, copied exactly, and that the Neon project still exists. The message after the colon says what the database server replied. |
| `EADDRINUSE: address already in use` | Something else is using port 3000. Stop it, or start with `PORT=3001 npm start`. |
| Fonts look plain | Google Fonts couldn't load, for example when you're offline. The app falls back to system fonts and works normally. |
| Signed out unexpectedly | Sessions last 30 days. Changing or resetting your password signs out other devices. Deleting the `data/` folder also removes all accounts. |
| Where's my reset email when running locally? | Without an email provider set up, emails are printed in the terminal running the server. Copy the link from there. |
| Emails aren't arriving in production | Check the server log: the `Email:` line at startup says which provider is in use, and `Email to ... failed` messages give the provider's reason. On Render's free plan, use `RESEND_API_KEY` or `BREVO_API_KEY`, not SMTP. With Resend's `onboarding@resend.dev` sender, emails only reach your own Resend account address. Make sure your sending domain is verified with your provider, or emails may land in spam or be rejected. |
| Links in emails point to localhost | Set `APP_URL` to your site's public address, e.g. `https://planner.example.com`. |
| Someone can't get reset emails (e.g. they signed up with a mistyped address) | Run `npm run set-password -- <their email>` with the same database settings as the server. With Neon, you can do this from your own computer: run `npm install`, then `DATABASE_URL="<your Neon connection string>" npm run set-password -- their@email.com`. It prints a temporary password and signs them out everywhere. They sign in with it, then fix their email and change their password on the Account page. |

---

## Configuration

Set these as environment variables:

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `3000` | Port the server listens on |
| `DATABASE_URL` | none | Postgres connection string, e.g. from Neon. When set, all data goes there. Needs `npm install`. |
| `DB_PATH` | `./data/planner.db` | Location of the SQLite database file, used when `DATABASE_URL` isn't set |
| `ALLOW_SIGNUP` | `true` | Set to `false` to stop new sign-ups, for example once you've made your own account |
| `COOKIE_SECURE` | auto | `true` always marks cookies `Secure`, `false` never does. By default, they're marked `Secure` when the request came over HTTPS, including behind a proxy that sets `X-Forwarded-Proto`. |
| `APP_URL` | `http://localhost:PORT` | Your site's public address. Used to build links in emails. **Set this in production.** |
| `MAIL_FROM` | none | Sender shown on emails, e.g. `Running planner <no-reply@yourdomain.com>`. Required when any email provider below is set. |
| `RESEND_API_KEY` | none | Send email through Resend's web API. Works on hosts that block SMTP, such as Render's free plan. |
| `BREVO_API_KEY` | none | Send email through Brevo's web API. Also works where SMTP is blocked. |
| `SMTP_HOST` | none | Send email through any SMTP server instead. Doesn't work on Render's free plan. |
| `SMTP_PORT` | `587` | `587` for STARTTLS (most providers) or `465` for TLS |
| `SMTP_SECURE` | from the port | `starttls`, `tls`, or `none`. `none` sends unencrypted and is only for local test mail servers. |
| `SMTP_USER` | none | SMTP username, if your provider needs one |
| `SMTP_PASS` | none | SMTP password or API key |

If none of `RESEND_API_KEY`, `BREVO_API_KEY` or `SMTP_HOST` is set, emails are printed to the server's log instead of sent. That's handy when developing; in production the log shows a warning. If more than one is set, the first in that order is used.

### Setting up email

There are two ways to send email:

- **A provider's web API** (`RESEND_API_KEY` or `BREVO_API_KEY`). The app sends each email as an ordinary HTTPS request, so it works on any host. **Use this on Render's free plan**, which blocks the network ports SMTP needs.
- **SMTP** (`SMTP_HOST` and friends). Works with almost any provider, on hosts that allow it (your own computer, a VPS, Render's paid plans).

**Resend** (web API, easiest to start)
1. Sign up at [resend.com](https://resend.com) and create an API key with sending access.
2. Set `RESEND_API_KEY` to the key, and `MAIL_FROM`:
   - **Without your own domain:** `Running planner <onboarding@resend.dev>`. Resend then only delivers to the email address of your Resend account, so sign up for the planner with that same address. Fine if you're the only person using the app.
   - **With a domain:** add and verify it in Resend (it shows you the DNS records to add), then use an address on it, e.g. `Running planner <no-reply@yourdomain.com>`. Emails can then go to anyone.

**Brevo** (web API)
1. Sign up at [brevo.com](https://www.brevo.com), add and verify a sender address (or your domain), and create an API key.
2. Set `BREVO_API_KEY` to the key, and `MAIL_FROM` to the verified sender address.

Sending from a free address like Gmail through a provider often lands in spam, because those addresses aren't allowed to be sent from other services. A domain of your own, verified with the provider, gives the best delivery.

**SMTP** (where it's allowed). Some common settings:

| Provider | `SMTP_HOST` | `SMTP_PORT` | `SMTP_USER` | `SMTP_PASS` |
| --- | --- | --- | --- | --- |
| Resend | `smtp.resend.com` | `587` | `resend` | Your API key |
| Postmark | `smtp.postmarkapp.com` | `587` | Your server API token | Your server API token |
| Mailgun | `smtp.mailgun.org` | `587` | Your SMTP login | Your SMTP password |
| Amazon SES | `email-smtp.<region>.amazonaws.com` | `587` | Your SMTP username | Your SMTP password |
| Gmail | `smtp.gmail.com` | `587` | Your Gmail address | An [app password](https://support.google.com/accounts/answer/185833), not your normal password |

Check your provider's documentation for current values.

When the server starts, its log says how email is being handled, for example `Email: Resend (web API)` or `Email: printed to this log (no email provider set up)`. If sending fails, the log shows `Email to ... failed:` followed by the provider's reason.

---

## Tests

```bash
npm test                # run the full suite
npm run test:coverage   # run with a coverage report
```

Tests use Node's built-in test runner. The suite has 284 tests and runs in a few seconds.

By default the tests use SQLite, so they need nothing installed. To run them against Postgres too, run `npm install` and point `TEST_DATABASE_URL` at a database you don't mind the tests using; each test server creates its own schema and drops it afterwards:

```bash
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm test
```

CI does both: the main jobs use SQLite, and a separate job runs the whole suite against a real Postgres server. Each server test starts the real server on a random port with its own temporary database, which is deleted afterwards.

**`test/plan/`** covers the training logic, in one file per topic:
- the date and number helpers, including across daylight saving changes
- repairing saved state that's missing fields or contains bad values
- phases around A, B and C races, including races early in the year and races close together
- the coaching guide: peak volume and long run by race distance, holding volume for runners already above a target, never rising more than the safe maximum for the current volume, rising only as much as needed and flagging steep builds, flagging races too soon to build for, recovery weeks every fourth week (third for newer runners), and the long run's growth, timing and share of the week
- one quality session a week at most, none in the first four weeks, and intervals or tempo by distance
- the rolling plan: always reaching a year past today, extending to races years ahead with room for recovery, never beyond 10 years, the default view, and history kept
- finished weeks: only ended weeks are saved, snapshots keep their days, race and setting changes don't rewrite them, the weeks after carry on without a jump, edits to finished weeks are ignored, logs still count, and damaged snapshots are ignored
- fresh starts after a break: building from the new running from that week, earlier weeks unchanged, races rechecked, and one per week
- weeks stored by date: converting plans saved by number, keeping data with its real week when the start date changes, and dropping junk
- missed weeks with no race ahead: rebuilding to the level held before, gently, then holding, including the long run and after a fresh start
- missed weeks: holding after one short week, stepping back after two, never adding missed kilometres back, rechecking races, only judging finished weeks, and the undo
- B races: built for in time (or flagged), no recovery week just before their taper, and the A race after them still getting its full build
- recovery weeks counted back from each race's taper: a worked example (recovery weeks 4, 8 and 12), never more than 3 hard weeks into a taper for any race date, and never a recovery week straight after a race's recovery or at the plan's start
- taper, race week and recovery volumes, in kilometres and miles
- daily sessions adding up to the week for every combination of run days and long-run day
- the right workouts for each phase and race distance
- workout swaps
- races keeping their own taper and recovery when they're close together, and each cycle running recovery, base, build, peak, taper
- the reverse taper percentages after each distance, settling at base rather than peak, and no hard workouts for about a day per mile raced
- rest days on both sides of the long run for 3–5 run days, for every long-run day, with a shakeout the day before a race
- several workouts per day: added workouts, added runs counting toward the week, and nonsense being ignored
- choosing an easier week, or turning an automatic one into a normal week
- strength in a taper: core and upper body only for 5K to half marathon, light lower-body work only in a marathon's first taper week, race week sessions at least 3 days before the race, and normal strength after it
- the weekly strength session: one every week, a day of its own with 3 run days, otherwise on the quality session day when there is one, never on or the day before the long run for any setup, and moving, skipping or switching it off
- choosing a phase for a week, including race weeks staying fixed
- changing a run's distance: only that run changing, totals updating, and rest or race days staying fixed
- that every workout the planner uses exists in the library

**`test/pdf.test.js`** covers the PDFs:
- text encoding, measuring, wrapping and truncating
- valid file structure, with the cross-reference table checked byte by byte
- the overall plan covering 52 weeks from a chosen week, including races and leaving out workout details
- the weekly PDF including every day, full workout instructions, races, swaps and logged mileage
- notes appearing only when asked for
- localised dates, with a fallback for unknown languages
- long content flowing across pages with page numbers

**`test/recovery.test.js`** covers accounts and password recovery:
- confirming the sign-up address: links working once, expiring, and resending at most once a minute
- changing the address: the old one working until the new one is confirmed, addresses belonging to only one account, cancelling a change, older links going out of date, and the old address being told
- forgot password: identical responses for unknown addresses, cooldowns, rate limits, and a reset confirming the address
- links always using `APP_URL`, never the request's `Host` header
- resetting: single-use links, older links cancelled, expiry, other devices signed out, and a weak password not using up the link
- changing the password while signed in
- tokens being stored hashed
- upgrading username-based databases from earlier versions, keeping plans, sessions and cascading deletes intact
- the admin `set-password` script

**`test/mailer.test.js`** covers sending email, against fake Resend and Brevo APIs and a fake SMTP server:
- the exact requests sent to Resend and Brevo, their error messages, timeouts, and which provider the settings pick
- building messages: headers, encoded subjects and names, plain text and HTML parts
- rejecting invalid addresses and header injection
- logging in with AUTH PLAIN and AUTH LOGIN, and reporting server errors and timeouts
- dot-stuffing, so message content can't end the message early
- upgrading with STARTTLS before sending credentials, connecting with implicit TLS, and refusing untrusted certificates or servers that don't offer encryption (these use a throwaway certificate and are skipped if `openssl` isn't installed)

**`test/frontend.test.js`** checks the browser files fit together, that `app.js` starts without errors (it runs it against a stand-in page, which catches mistakes that would otherwise show a blank page), and that a Light or Dark choice is applied before the page draws: every element `app.js` looks up exists in `index.html`, and every setting in the setup panel is one the plan understands. A mismatch here would otherwise show up as a blank page.

**`test/db.test.js`** covers the database layer on whichever database the tests are using: tables and built-in workouts being created, numeric ids and timestamps, case-insensitive unique emails, transactions rolling back, cascading deletes, reopening safely, and handling Neon connection strings.

**`test/api.test.js`** covers the server:
- sign-up rules and case-insensitive email addresses
- password hashing, matching errors for wrong passwords and unknown users
- logout, expired and tampered sessions
- request validation and size limits
- saving and loading plans
- the workout library: listing, creating, editing, deleting and validation
- users being unable to see or change each other's plans and workouts
- closing sign-ups, rate limiting and cookie settings
- security headers and blocking attempts to read files outside `public/`
- database restarts
- the per-account limit on wrong passwords: refusing even the right password once reached, not helped by changing address or letter case, leaving other accounts alone, treating unknown emails the same, cleared by a correct password or a reset, and covering password changes and account deletion
- installing the app: the manifest and its icons (checked against their real sizes), the service worker's version and caching, the offline page, the security policy, and the page's phone settings
- downloading and importing data: everything included except secrets, importing into a new account with workouts recreated and the plan pointed at them, no duplicates on re-import, and damaged files rejected
- deleting an account: password required, all of its data removed, other accounts untouched, and the email free to sign up again
- PDF downloads: sign-in required, saving first, file names, week numbers, notes, and other users' workouts never appearing in your PDF

The plan tests depend on dates, so time zone matters. To run them in a specific time zone:

```bash
TZ=America/New_York npm test
```

GitHub Actions runs the suite on every push and pull request, on Node 22 and 24 in three time zones. It also produces a coverage report. See `.github/workflows/test.yml`.

The browser code in `public/app.js` (drawing the pages and handling clicks) isn't covered by automated tests. The logic it depends on lives in `public/plan.js`, which the tests cover almost completely.

---

## Checking the code (lint)

ESLint checks the code for mistakes without running it, such as using a variable before it's set up, which once caused a blank page. The rules are in `eslint.config.js`.

```bash
npm install          # once, to get ESLint
npm run lint         # check everything
npm run lint -- --fix   # fix what can be fixed automatically
```

GitHub runs it on every push as the **Lint** check. Like a failing test, a lint problem stops the deploy, so run `npm run lint` before you push.

## Project layout

```
running-planner/
├── server.js              Sets up the server: database, sessions, rate limits, email and
│                          checks shared by the routes. Exports createApp() for the tests.
├── routes/                The API, one file per area (each gets the shared helpers from server.js)
│   ├── auth.js            Who's signed in, signing up, in and out, passwords
│   ├── account.js         Your data (download, import), deleting the account, email address
│   ├── plan.js            Loading and saving the plan
│   ├── exercises.js       The workout library
│   └── exports.js         PDF exports
├── lib/
│   ├── http.js            Request and response helpers: JSON, cookies, errors
│   └── static.js          Serves public/ with security headers, and the service worker
├── eslint.config.js       Rules for `npm run lint`
├── db.js                  Database layer: Postgres or SQLite, schema, setup, seeding
├── exercises.seed.js      Built-in workout library
├── mail/
│   ├── mailer.js          Resend and Brevo APIs, SMTP client, message building, console and test transports
│   └── templates.js       The reset, confirmation and password-changed emails
├── pdf/
│   ├── writer.js          Minimal PDF writer: pages, text, shapes, wrapping
│   ├── metrics.js         Helvetica character widths for measuring text
│   └── exports.js         Lays out the overall plan and weekly PDFs
├── package.json           Scripts (start, dev, test, lint) and Node version
├── Dockerfile             Container image for deployment
├── render.yaml            Render Blueprint: the free service and its settings
├── DEPLOYMENT.md          Guide: GitHub, Neon, Render, automatic tests and deploys
├── .node-version          Tells hosts which Node.js version to use
├── scripts/
│   └── set-password.js    Admin tool: give a user a temporary password
├── public/                Everything the browser loads
│   ├── index.html         Page structure: sign-in, plan and library views
│   ├── plan.js            Training plan logic (no DOM; shared with tests)
│   ├── sw.js              Service worker: makes the app installable and shows the offline page
│   ├── offline.html       Shown when the app is opened with no connection
│   ├── manifest.webmanifest  App name, colours and icons for installing
│   ├── icons/             App icons (home screen, Android, iPhone, favicon)
│   ├── theme.js           Applies your Light or Dark choice before the page draws
│   ├── app.js             Rendering, interactions, API calls, saving
│   └── styles.css         Styles, light and dark themes
├── test/
│   ├── plan/              Unit tests for the training logic, by topic: basics, phases,
│   │                      volume, sessions, strength, after-races, missed-weeks (+ helpers.js)
│   ├── frontend.test.js   Checks index.html and app.js match
│   ├── db.test.js         Tests for the database layer (SQLite or Postgres)
│   ├── pdf.test.js        Tests for the PDF writer and exports
│   ├── recovery.test.js   Tests for email confirmation and password recovery
│   ├── mailer.test.js     Tests for the SMTP client, using a fake mail server
│   ├── api.test.js        Integration tests for the server
│   └── helpers.js         Test server and cookie-aware HTTP client
├── .github/workflows/
│   └── test.yml           CI: tests, lint and coverage on every push
└── data/                  Created at runtime; holds planner.db (git-ignored)
```

### Common changes

- **Change a workout description:** edit `exercises.seed.js` and restart the server.
- **Add a built-in workout:** add an entry to `exercises.seed.js` with a new, unique `slug`.
- **Change how plans are built:** edit `public/plan.js`, then run `npm test`.
- **Change the wording of emails:** edit `mail/templates.js`.
- **Change the PDF layout:** edit `pdf/exports.js`, then run `npm test`.
- **Change the look:** edit `public/styles.css`. Colours are CSS variables at the top of the file, with a separate set for dark mode.

---

## API reference

All endpoints send and receive JSON. Requests with a body must use `Content-Type: application/json`. Endpoints need a signed-in session cookie unless marked "no sign-in needed". Errors come back as `{ "error": "message" }` with a matching HTTP status code.

### Accounts

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| `GET` | `/api/me` | none | `{ user, allowSignup }`, where `user` is `null` if signed out (no sign-in needed) |
| `POST` | `/api/register` | `{ email, password }` | `201 { user }` and a session cookie (no sign-in needed) |
| `POST` | `/api/login` | `{ email, password }` | `{ user }` and a session cookie (no sign-in needed) |
| `POST` | `/api/logout` | `{}` | `{ ok: true }` and the cookie is cleared (no sign-in needed) |

A `user` looks like `{ id, email, emailVerified, pendingEmail }`. `email` is the sign-in address, `emailVerified` says whether it's been confirmed, and `pendingEmail` is a new address waiting for confirmation (or `null`).

### Password and email

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| `POST` | `/api/password/forgot` | `{ email }` | Always `{ ok: true }` (no sign-in needed) |
| `POST` | `/api/password/reset/check` | `{ token }` | `{ valid }` (no sign-in needed) |
| `POST` | `/api/password/reset` | `{ token, password }` | `{ user }` and a session cookie (no sign-in needed) |
| `POST` | `/api/password/change` | `{ current, password }` | `{ ok: true }` |
| `GET` | `/api/account/export` | none | Your data as a JSON file attachment |
| `POST` | `/api/account/import` | a downloaded file | `{ plan, workoutsAdded, workoutsMatched }`; replaces the plan and adds the workouts |
| `DELETE` | `/api/account` | `{ password }` | `{ ok: true }`; deletes the account and all its data, and clears the cookie |
| `POST` | `/api/email` | `{ email }`: start changing to a new address (send the current one to cancel) | `{ user }` |
| `POST` | `/api/email/resend` | `{}` | `{ ok: true, email }`: resends the confirmation link |
| `POST` | `/api/email/verify` | `{ token }` | `{ ok: true, email }` (no sign-in needed) |

Emailed links look like `APP_URL/#reset=<token>` and `APP_URL/#verify=<token>`. The token is in the part after `#`, which browsers never send to the server or to other sites. The app removes it from the address bar as soon as the page loads.

### Health check

`GET /healthz` returns `{ ok: true }` when the server and database are working. Hosting platforms use it to check that a new deploy is healthy before sending it traffic.

### Plan

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| `GET` | `/api/plan` | none | `{ data, updatedAt }`, or `{ data: null }` if nothing is saved yet |
| `PUT` | `/api/plan` | `{ data: { settings, races, weeks } }` | `{ updatedAt }` |

### PDF exports

| Method | Path | Query | Returns |
| --- | --- | --- | --- |
| `GET` | `/api/export/plan.pdf` | `locale` (optional, e.g. `es-ES`) | The overall plan as a PDF attachment |
| `GET` | `/api/export/week/:date.pdf` | `locale`, `notes=1` to include notes | The week containing `date` (YYYY-MM-DD) as a PDF attachment |

Both return `404` with an error message if you haven't saved a plan yet.

### Workouts

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| `GET` | `/api/exercises` | none | `{ exercises, categories }`: built-ins plus your own |
| `GET` | `/api/exercises/:slug` | none | `{ exercise }` |
| `POST` | `/api/exercises` | a workout | `201 { exercise }` |
| `PUT` | `/api/exercises/:slug` | a workout | `{ exercise }` (your own workouts only) |
| `DELETE` | `/api/exercises/:slug` | none | `{ ok: true }` (your own workouts only) |

A workout looks like this:

```json
{
  "name": "Hill repeats",
  "category": "workout",
  "summary": "6 × 90 seconds uphill",
  "purpose": "Builds strength and power.",
  "steps": ["Warm up 15 min", "6 × 90 s uphill, jog down", "Cool down 10 min"],
  "effort": "RPE 8",
  "tips": ["Stay tall and drive your arms."]
}
```

`category` is one of `easy`, `long`, `workout`, `race`, `recovery`, `cross`, `strength` or `rest`.

---

## Deploying

**[DEPLOYMENT.md](DEPLOYMENT.md)** has a step-by-step guide to putting the code on GitHub, creating a free Neon database, deploying to Render's free plan, and having every push tested automatically and deployed only if the tests pass. The repo includes a `render.yaml` Blueprint that sets the service up for you.

The app runs anywhere Node.js 22.13+ runs. Where the data lives decides what kind of hosting you need:

- **With `DATABASE_URL` (Postgres, e.g. Neon):** any host works, including free plans that sleep, restart or wipe their files, because the data is kept in the database, not on the server. This is the recommended setup.
- **Without it (SQLite):** the host needs a **persistent disk**, or the database is wiped on every deploy and restart. Set `DB_PATH` to a file on that disk. Fly.io and Railway volumes, Render's paid plans with a disk, or a VPS all work. The included Dockerfile works on any of them.

Before going live, whichever host you use:

- **Serve over HTTPS.** Most hosts do this automatically.
- **Set `APP_URL`** to your public address, so links in emails point to the right place.
- **Set up email** (see [Setting up email](#setting-up-email)), then use **Forgot your password?** once to check that emails arrive.
- **Close sign-ups** with `ALLOW_SIGNUP=false` once your account exists, unless you want others to join.
- **Know how to restore your data.** Neon keeps a short history of your database that you can restore from; see DEPLOYMENT.md. With SQLite, copy the database file regularly.

---

## Limitations and ideas

Things it doesn't do yet:

- **Free plans have limits.** Render's free plan sleeps after 15 minutes without visitors, and Neon's free plan has a monthly compute allowance and 1 GB of storage. A personal training planner fits comfortably; see [DEPLOYMENT.md](DEPLOYMENT.md#free-plan-limits).
- **Last save wins.** If you edit your plan on two devices at the same time, the last save overwrites the other.
- **No pace targets.** Sessions describe effort, not specific paces.
- **PDF characters.** PDFs support English and Western European languages only. See [Troubleshooting](#troubleshooting).
- **No browser UI tests.** See [Tests](#tests). (`test/frontend.test.js` does check the app script starts without errors.)

Ideas for what to build next:

- Pace targets calculated from a recent race result
- Importing runs from Strava or Garmin to fill in **Actually ran** automatically
- Exporting your plan to a calendar (`.ics`) or a spreadsheet
- Embedding a font in PDFs to support every language
- Two-factor authentication
- Browser end-to-end tests with Playwright

## Contributing

Suggestions and fixes are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for how to set up, test and lint, and what makes a good change. Please report security problems privately, as described in [SECURITY.md](SECURITY.md).

The project is shared as-is: there's no promise of support or a release schedule.

## License

[MIT](LICENSE). You're free to use, change and share it, including commercially, as long as the licence notice stays with it. It comes with no warranty.

