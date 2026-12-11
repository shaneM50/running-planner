'use strict';
// Built-in workout library. These are loaded into the database on every
// start, so edits here reach existing installs. Users add their own
// workouts through the app; those are stored separately and never touched.

module.exports = [
  {
    slug: 'rest', name: 'Rest day', category: 'rest',
    summary: 'No running. Let the training from the last few days sink in.',
    purpose: 'Adaptation happens while you recover, not while you train. Rest days lower injury risk and make the hard days count.',
    steps: ['Skip running today.', 'An easy walk or gentle mobility work is fine if you feel like moving.'],
    effort: 'None.',
    tips: ['Sleep and eat well; this is when you get fitter.', 'If you feel restless, that usually means the plan is working.']
  },
  {
    slug: 'easy-run', name: 'Easy run', category: 'easy',
    summary: 'Relaxed, conversational running. The backbone of every week.',
    purpose: 'Builds your aerobic engine, capillaries and tendon strength with little fatigue, so you can handle the harder sessions.',
    steps: ['Start slower than feels necessary for the first 5–10 minutes.', 'Settle into a pace you could hold a full conversation at.', 'Finish feeling like you could have kept going.'],
    effort: 'RPE 3–4 out of 10. You can speak in full sentences. Roughly 65–75% of max heart rate.',
    tips: ['Most runners run their easy days too fast. Slow down.', 'Walk breaks on hills are fine.']
  },
  {
    slug: 'recovery-run', name: 'Recovery run or cross-training', category: 'recovery',
    summary: 'Very gentle running, or swap it for cycling, swimming or an elliptical.',
    purpose: 'Keeps blood flowing to tired muscles after a race or hard block without adding stress.',
    steps: ['Run very easily, or do 30–45 minutes of low-impact cross-training.', 'Keep it short; stop early if anything aches.'],
    effort: 'RPE 2–3. Slower than your usual easy pace.',
    tips: ['There is no such thing as too slow on a recovery day.', 'Soreness that changes how you run is a reason to rest instead.']
  },
  {
    slug: 'strides', name: 'Easy run + strides', category: 'easy',
    summary: 'An easy run finished with 6 × 20 second relaxed accelerations.',
    purpose: 'Strides improve running form and leg speed without real fatigue. They keep you quick during high-volume weeks.',
    steps: ['Run your easy run as normal.', 'At the end, on flat ground, do 6 strides of about 20 seconds.', 'Build smoothly to around mile-race speed over the first 10 seconds, hold, then ease off.', 'Walk or jog 60–90 seconds between each.'],
    effort: 'Strides feel fast but controlled, never a sprint. RPE 7–8 for the strides only.',
    tips: ['Think tall posture, quick light feet, relaxed shoulders.', 'Grass or a track is ideal.']
  },
  {
    slug: 'hill-sprints', name: 'Easy run + hill sprints', category: 'easy',
    summary: 'An easy run with 8 × 10 second near-maximal sprints up a steep hill.',
    purpose: 'Builds power and strength in your calves, hips and feet with very low injury risk, because the hill limits impact.',
    steps: ['Run easily for at least 20 minutes to warm up.', 'Find a steep hill (6–10% grade).', 'Sprint uphill hard for 8–10 seconds.', 'Walk back down and rest fully, about 2 minutes.', 'Repeat 6–8 times, then finish the easy run.'],
    effort: 'Close to maximum effort for the sprint, but full recovery between.',
    tips: ['Start with 4 sprints if they are new to you.', 'Drive your knees and arms; stay on your forefoot.']
  },
  {
    slug: 'long-run', name: 'Long run', category: 'long',
    summary: 'Your longest run of the week, at an easy pace.',
    purpose: 'Develops endurance, fat burning and the mental habit of running for a long time. The most important run of the week for distance races.',
    steps: ['Start very easily.', 'Hold a steady, conversational effort throughout.', 'Practise drinking and, on runs over 90 minutes, fuelling.'],
    effort: 'RPE 3–5. Conversational until the last few kilometres, when it naturally feels harder.',
    tips: ['Keep it to about 2.5 hours, even if that’s short of the planned distance: for most recreational runners, longer runs add more fatigue than benefit. Tap the day’s distance to shorten it.', 'Plan a route with water access.']
  },
  {
    slug: 'long-run-steady-finish', name: 'Long run with steady finish', category: 'long',
    summary: 'An easy long run where the last 15 minutes are at a steady, moderately hard effort.',
    purpose: 'Teaches you to push when tired, a key skill late in any race.',
    steps: ['Run the bulk of the distance at easy effort.', 'For the final 15 minutes, lift to steady effort, around marathon to half-marathon pace.', 'Cool down with a few minutes of walking.'],
    effort: 'Easy (RPE 4) for most, then RPE 6–7 for the finish.',
    tips: ['Keep the early part honest and easy so the finish is quality.', 'This should feel strong, not desperate.', 'Keep it to about 2.5 hours, even if that’s short of the planned distance: for most recreational runners, longer runs add more fatigue than benefit. Tap the day’s distance to shorten it.']
  },
  {
    slug: 'long-run-short', name: 'Shorter long run', category: 'long',
    summary: 'A reduced long run during an easier week or taper.',
    purpose: 'Maintains the long-run habit while giving your body a chance to absorb recent training.',
    steps: ['Run the planned distance at an easy, conversational effort.', 'Resist the urge to add extra.'],
    effort: 'RPE 3–4.',
    tips: ['Lighter weeks are when fitness actually builds. Enjoy the break.']
  },
  {
    slug: 'long-run-mp', name: 'Long run with marathon-pace block', category: 'long',
    summary: 'A long run with 30–45 minutes at goal marathon pace in the second half.',
    purpose: 'The most race-specific marathon session: rehearses pace, fuelling and kit on tired legs.',
    steps: ['Run easily for the first half.', 'Run 30–45 minutes at goal marathon pace.', 'Finish with easy running for the rest of the distance.'],
    effort: 'Marathon pace should feel controlled, around RPE 6. You could speak in short sentences.',
    tips: ['Practise your exact race-day gels, drinks and shoes.', 'If goal pace feels hard today, your goal may need adjusting; that is useful information.', 'Keep it to about 2.5 hours, even if that’s short of the planned distance: for most recreational runners, longer runs add more fatigue than benefit. Tap the day’s distance to shorten it.']
  },
  {
    slug: 'long-run-hmp', name: 'Long run with half-marathon-pace finish', category: 'long',
    summary: 'An easy long run finishing with 20 minutes at half-marathon effort.',
    purpose: 'Builds the ability to hold race pace when fatigued.',
    steps: ['Run easily for most of the distance.', 'Run the final 20 minutes at goal half-marathon pace.', 'Walk a few minutes to finish.'],
    effort: 'Half-marathon pace: comfortably hard, RPE 7.',
    tips: ['Choose a flat finish if you can so pace is easy to judge.']
  },
  {
    slug: 'long-run-ultra', name: 'Long run on race-like terrain', category: 'long',
    summary: 'A long run on terrain similar to your ultra, with race-day fuelling.',
    purpose: 'Conditions your legs for the climbs, descents and surface of race day and tests your nutrition plan.',
    steps: ['Pick a trail or route that resembles your race.', 'Run easily, walking steep climbs as you would in the race.', 'Eat and drink on the schedule you plan to use on race day.'],
    effort: 'Easy, RPE 3–5. Measure it by time and effort, not pace.',
    tips: ['Carry the pack and kit you will race with.', 'Practise downhill running; it causes most race-day soreness.']
  },
  {
    slug: 'tempo-run', name: 'Tempo run', category: 'workout',
    summary: '20–30 minutes of continuous comfortably hard running.',
    purpose: 'Raises your lactate threshold: the pace you can hold for about an hour. This is the engine of 10K-to-marathon performance.',
    steps: ['Warm up with 10–15 minutes of easy running and a few strides.', 'Run 20–30 minutes at tempo effort.', 'Cool down with 10 minutes of easy running.'],
    effort: 'RPE 6–7. You could say a few words but not chat. Roughly the pace you could race for an hour.',
    tips: ['Even pacing beats a fast start.', 'Too fast turns this into a race; it should feel controlled.']
  },
  {
    slug: 'threshold-cruise', name: 'Cruise intervals 3 × 10 min', category: 'workout',
    summary: 'Three 10-minute blocks at threshold with short jog recoveries.',
    purpose: 'Same benefit as a tempo run, but breaking it up lets you accumulate more time at threshold.',
    steps: ['Warm up 10–15 minutes easy.', 'Run 3 × 10 minutes at threshold effort.', 'Jog 2 minutes between each.', 'Cool down 10 minutes easy.'],
    effort: 'RPE 7. Comfortably hard; around one-hour race pace.',
    tips: ['Each rep should be at the same pace. If the last one is much slower, start slower next time.']
  },
  {
    slug: 'intervals-1k', name: '1 km repeats', category: 'workout',
    summary: '5–6 × 1000 m at 5K to 10K effort with jog recoveries.',
    purpose: 'Develops VO2 max and running economy at faster speeds, making race pace feel easier.',
    steps: ['Warm up 15 minutes easy with 4 strides.', 'Run 5–6 × 1000 m at 5K–10K effort.', 'Jog 2–3 minutes between reps.', 'Cool down 10 minutes easy.'],
    effort: 'RPE 8. Hard, but you should finish every rep in good form.',
    tips: ['A track or a measured flat loop makes pacing easier.', 'Stop a rep early if your form falls apart.']
  },
  {
    slug: 'mp-2x20', name: 'Marathon pace 2 × 20 min', category: 'workout',
    summary: 'Two 20-minute blocks at goal marathon pace.',
    purpose: 'Locks in the rhythm of marathon pace so it becomes automatic on race day.',
    steps: ['Warm up 15 minutes easy.', 'Run 20 minutes at goal marathon pace.', 'Jog 3–5 minutes.', 'Run another 20 minutes at goal marathon pace.', 'Cool down 10 minutes easy.'],
    effort: 'RPE 6. It should feel almost too easy at first.',
    tips: ['Wear your race shoes for at least one of these.', 'Practise taking a gel during the second block.']
  },
  {
    slug: 'hmp-3x15', name: 'Half-marathon pace 3 × 15 min', category: 'workout',
    summary: 'Three 15-minute blocks at goal half-marathon effort.',
    purpose: 'Builds specific endurance at race pace.',
    steps: ['Warm up 15 minutes easy with strides.', 'Run 3 × 15 minutes at half-marathon effort.', 'Jog 3 minutes between blocks.', 'Cool down 10 minutes.'],
    effort: 'RPE 7. Comfortably hard and sustainable.',
    tips: ['Note your pace and heart rate; they help you set race-day targets.']
  },
  {
    slug: '10k-pace-1k', name: '10K pace 5 × 1 km', category: 'workout',
    summary: 'Five 1 km reps at goal 10K pace with 90 second jogs.',
    purpose: 'Rehearses exact goal pace with enough rest to keep quality high.',
    steps: ['Warm up 15 minutes with 4 strides.', 'Run 5 × 1000 m at goal 10K pace.', 'Jog 90 seconds between reps.', 'Cool down 10 minutes.'],
    effort: 'RPE 8. Hard and rhythmic.',
    tips: ['If you hit every rep on pace with control, your goal is realistic.']
  },
  {
    slug: '5k-400s', name: '5K pace 8 × 400 m', category: 'workout',
    summary: 'Eight 400 m reps at goal 5K pace with 200 m jogs.',
    purpose: 'Sharpens speed and teaches your body to hold 5K pace.',
    steps: ['Warm up 15 minutes with 4 strides.', 'Run 8 × 400 m at goal 5K pace.', 'Jog 200 m between reps.', 'Cool down 10 minutes.'],
    effort: 'RPE 8–9. Fast but smooth.',
    tips: ['Stay relaxed through your face and hands.', 'Consistency matters more than the fastest rep.']
  },
  {
    slug: 'ultra-steady', name: 'Steady hilly hour', category: 'workout',
    summary: 'About 60 minutes at a steady effort on rolling terrain.',
    purpose: 'Builds strength endurance and the ability to keep moving efficiently over hills.',
    steps: ['Warm up 10 minutes easy.', 'Run 45–60 minutes at a steady effort over rolling hills.', 'Cool down easy.'],
    effort: 'RPE 5–6. Steady and sustainable; hike steep climbs if that is your race plan.',
    tips: ['Work the downhills with quick, light steps.']
  },
  {
    slug: 'fartlek', name: 'Fartlek', category: 'workout',
    summary: 'Unstructured speed play: alternate fast and easy running by feel.',
    purpose: 'A low-pressure way to add intensity, great in base or when you want variety.',
    steps: ['Warm up 10 minutes easy.', 'For 20–30 minutes, alternate 1–3 minute faster surges with equal or longer easy running.', 'Use landmarks (lamp posts, trees) to start and stop surges.', 'Cool down 10 minutes.'],
    effort: 'Surges at RPE 7–8, recoveries at RPE 3–4.',
    tips: ['There is no wrong way to do this. Have fun.']
  },
  {
    slug: 'progression-run', name: 'Progression run', category: 'workout',
    summary: 'A run that starts easy and gets faster in stages.',
    purpose: 'Builds pacing discipline and finishing strength with less stress than a full tempo run.',
    steps: ['Split the run into thirds.', 'First third easy, second third steady, final third at tempo effort.', 'Cool down a few minutes.'],
    effort: 'From RPE 3 up to RPE 7.',
    tips: ['Resist speeding up early; the point is to finish strongest.']
  },
  {
    slug: 'taper-sharpener', name: 'Taper sharpener 4 × 3 min', category: 'workout',
    summary: 'A short session of four 3-minute efforts at race pace.',
    purpose: 'Keeps your legs sharp during the taper without adding fatigue.',
    steps: ['Warm up 15 minutes easy.', 'Run 4 × 3 minutes at goal race pace.', 'Jog 2 minutes between.', 'Cool down 10 minutes.'],
    effort: 'Race pace, feeling controlled and smooth.',
    tips: ['Leave the session feeling like you could do much more. That is the point.']
  },
  {
    slug: 'race-week-sharpener', name: 'Race-week tune-up', category: 'workout',
    summary: 'An easy run with 3 × 2 minutes at race pace early in race week.',
    purpose: 'Reminds your body of race pace while staying fresh.',
    steps: ['Run easily for 15 minutes.', 'Run 3 × 2 minutes at race pace with 2 minutes easy between.', 'Finish with easy running.'],
    effort: 'Race pace should feel easy after the taper.',
    tips: ['Don’t test yourself. Fitness can’t be gained this week, only lost through fatigue.']
  },
  {
    slug: 'shakeout', name: 'Pre-race shakeout', category: 'easy',
    summary: '15–20 minutes of very easy running plus a few strides, the day before a race.',
    purpose: 'Loosens your legs and settles nerves before race day.',
    steps: ['Jog very easily for 15–20 minutes.', 'Add 3–4 relaxed strides.', 'Done. Put your feet up.'],
    effort: 'RPE 2–3, strides at RPE 7.',
    tips: ['Lay out your kit and plan breakfast today, not tomorrow morning.']
  },
  {
    slug: 'race-day', name: 'Race day', category: 'race',
    summary: 'The day you’ve trained for. Execute your plan.',
    purpose: 'Put the training to use.',
    steps: ['Eat a familiar breakfast 2–3 hours before the start.', 'Warm up: 5–10 minutes easy for a marathon, 15 minutes with strides for 5K–10K.', 'Start slightly slower than goal pace for the first kilometres.', 'Settle into goal pace and stick to your fuelling plan.', 'Save your push for the final quarter.'],
    effort: 'Race effort. Pace by feel and plan, not by the people around you.',
    tips: ['Nothing new on race day: same shoes, kit and fuel as in training.', 'Afterwards, walk, eat and drink. Recovery starts at the finish line.']
  },
  {
    slug: 'cross-training', name: 'Cross-training', category: 'cross',
    summary: '30–60 minutes of cycling, swimming, rowing or elliptical.',
    purpose: 'Adds aerobic work without running impact. Ideal when niggled or in recovery weeks.',
    steps: ['Choose a low-impact activity.', 'Keep the effort easy to moderate for 30–60 minutes.'],
    effort: 'RPE 3–5.',
    tips: ['Deep-water running is the closest match to running fitness if you are injured.']
  },
  {
    slug: 'strength', name: 'Strength for runners', category: 'strength',
    summary: '30 minutes of basic strength work: squats, lunges, calf raises, core.',
    purpose: 'Stronger muscles and tendons make you more resilient and economical.',
    steps: ['Warm up 5 minutes.', 'For example, 3 rounds of: 10 squats, 10 lunges per leg, 15 single-leg calf raises per leg, 30 second plank, 10 glute bridges.', 'Rest 1 minute between rounds.'],
    effort: 'Challenging but with good form throughout.',
    tips: ['Do it whenever suits you: on your quality session day keeps easy days easy, on an easy run day suits some people better, and with 3 or fewer run days it can have a day of its own.', 'On a day you also run, do strength later in the day, at least 6 hours after the run.', 'Avoid the day before a quality session or the long run.', 'Keep it light in taper weeks.', 'Add weight gradually as it gets easier.']
  },
  {
    slug: 'strength-light', name: 'Light strength (taper)', category: 'strength',
    summary: 'A smaller, easier strength session for the first week of a marathon taper.',
    purpose: 'Keeps the habit and some muscle tension without tiring your legs before the race.',
    steps: ['Warm up 5 minutes.', 'For example, 1–2 rounds of: 10 squats, 10 glute bridges, 30 second plank, 10 push-ups. Body weight only.', 'Rest as long as you like between rounds.'],
    effort: 'Easy: stop well short of tiring. You should feel better afterwards, not sore.',
    tips: ['There’s little research on tapering strength training, so treat this as a rough guideline: limited lower-body work is fine in the first week of a marathon taper, then it should stop.', 'Don’t add anything new or go heavier during a taper.', 'On a day you also run, do it later in the day, at least 6 hours after the run.']
  },
  {
    slug: 'strength-core', name: 'Core and upper body (light)', category: 'strength',
    summary: 'A short core and upper-body session with no leg work, for taper and race weeks.',
    purpose: 'Keeps the habit going while your legs freshen up for the race.',
    steps: ['Warm up 5 minutes.', 'For example, 2 rounds of: 30 second plank, 20 second side plank each side, 10 dead bugs each side, 10 push-ups (or knee push-ups), 10 band or dumbbell rows.', 'Rest as long as you like between rounds.'],
    effort: 'Easy and reduced: stop well short of tiring.',
    tips: ['There’s little research on tapering strength training, so these are rough guidelines: no lower-body strength during a 5K, 10K or half marathon taper; core and upper body can continue throughout, in limited amounts and at reduced intensity.', 'Nothing new during a taper: don’t start a strength programme or add high-intensity work.', 'On a day you also run, do it later in the day, at least 6 hours after the run.']
  }
];
