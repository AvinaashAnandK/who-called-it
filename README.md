# Called It

**Three crowds. One result. Who called it?** A daily game for Reddit, built on Devvit Web by The Common Room (Avinaash and Jagata).

Before a big result, everyone has a prediction. Called It takes a real event that has already happened and three crowds that tried to predict it at the time: a Reddit thread, a prediction market and the newspapers. You pick which of them got it right, lock in, and only then see what each crowd actually said.

- App listing: https://developers.reddit.com/apps/who-called-it
- Play it: https://www.reddit.com/r/WhoCalledIt/comments/1yg7tor/ (in r/WhoCalledIt)

## How to play

1. Open the Called It post and tap **Play today's questions**.
2. Read what happened. Each question opens with a short story of the event and who or what won.
3. Tick every crowd whose #1 pick was right:
   - **Reddit**: the predictions people made in the topic's own subreddit.
   - **Prediction market**: the price of each outcome at a fixed moment before the result.
   - **Newspapers**: each paper's last call before the result.

   Or choose **None of them** if you think nobody saw it coming.
4. **Lock in.** The three crowd cards open one by one with their bar charts and sources, followed by a fact from after the result.
5. You score a point only if you ticked exactly the right crowds. Tap **Next question** when you're ready. There is no timer.
6. Three questions make a day. The results screen shows your ticks and crosses, which crowds you misread and why, a share card, and how the rest of the community did.

Questions come in three kinds:

| The question asks | Used for | A crowd called it if |
|---|---|---|
| Who rightly predicted the winner? | Contests with one winner: finals, title races, awards, elections | its top pick won |
| Who saw this coming? | Will something happen by a date? | it leaned the right way |
| Who got it right? | Numbers and rankings | its favourite range or answer was right |

Extras:

- **How players here voted.** After you lock in, you see the share of players in the community who ticked each crowd, and how many got it exactly right. The players are a fourth crowd.
- 🔥 **Streak.** Finish all three questions on the day they open to build a streak. It is saved to your Reddit account.
- **Archive.** Every earlier day stays playable, and the coming days show as locked. Archive days don't count towards the streak.
- **Comment my result.** After a day you can post your squares and score to the post's comments. It only happens when you press the button, and it never includes the answers.
- **Sources.** Every crowd card opens to show where its numbers come from: the Reddit thread and real comments, the market's name, date and volume, and each paper's headline.

Logged-out players can play too. Their results stay in the browser and move to their account the next time they open the game logged in.

## Daily schedule

Three new questions open every day at **00:00 UTC**, the same moment for every player. The date comes from the server, so a wrong clock on a phone doesn't change the day.

| Day | Opens (UTC) | Topics |
|---|---|---|
| Called It #1 | Tue 8 Dec 2026 | Tennis · Football · Gaming |
| Called It #2 | Wed 9 Dec 2026 | Boxing · Football · Formula 1 |
| Called It #3 | Thu 10 Dec 2026 | World news · Football · Boxing |
| Called It #4 | Fri 11 Dec 2026 | Religion · US politics · Basketball |
| Called It #5 | Sat 12 Dec 2026 | Film · City politics · American football |
| Called It #6 | Sun 13 Dec 2026 | Tennis · Football · Music |
| Called It #7 | Mon 14 Dec 2026 | Film · World news · Formula 1 |

Today's day opens by default, earlier days are in the Archive, and later days are locked. This first run has 7 days and 21 questions. After 14 December the last day stays open until more days are added.

## Where the numbers come from

Nothing in a crowd card is made up. Every bar traces to a public source, taken from before the result was known.

- **Reddit.** For each question we use the largest community for that topic (r/tennis, r/soccer, r/formula1, r/Boxing, r/boxoffice and so on; 14 subreddits across the 21 questions), never a partisan one. We read the prediction thread, label by hand every comment that names a pick, and count each one as 1 plus its upvotes. Comments posted after the result are left out. The card links to the thread and quotes real comments with their permalinks.
- **Prediction market.** Polymarket's public price for each outcome at one fixed moment before the result, chosen to match when the Reddit thread was posted. The card names the market, the date and the volume traded in plain text. The game does not link to the market and has nothing to do with trading: the prices are shown as a record of what one crowd believed.
- **Newspapers.** Each paper's last forecast or front-runner call before the result: 83 calls from 36 papers. Each one shows the paper, the date, the headline and a short quote, and links to the article. We opened and read 56 of them in full; the other 27 are taken from the headline and search snippet because of paywalls. Thirteen pieces sit in a paper's betting-tips section, so those are shown without a link.
- **The fact after the result** comes from a news report, linked next to it.
- **Picking questions.** Favourites usually win, so a random set would be "all three called it" every time. We pick so the answers vary: in this run 10 questions were called by all three crowds, 5 by none, 3 by a single crowd and 3 by two.

Our bar for a new question is a thread with 200 or more comments and at least 15 people naming a pick, a market with $1M or more traded, and two or more papers with a clear call. If one crowd is missing, the question is dropped rather than shown with a gap. The nine earliest questions were built before we set the Reddit bar, and some of their tallies are thinner (see Known limits).

## How it was built

Called It is a Devvit Web app (Devvit 0.15) started from Reddit's bare template: plain JavaScript and CSS in the web view, a small Node server, no framework.

| Part | What it does |
|---|---|
| `public/splash.html`, `src/client/splash.js` | The post as it sits in the feed (inline). One screen, taps only: today's number and date, your progress and streak, and one button that opens the game. It loads no question data. |
| `public/game.html`, `src/client/game.js` | The game in expanded mode: cover, question, reveal, day results, archive and how to play. The layout has a two-pane version sized for Reddit's desktop modal and a single column for phones. |
| `public/days/0.json` to `6.json` | The questions, three per day, bundled with the app and fetched when a day is opened. The web view makes no requests outside Reddit, and the fonts are bundled too. |
| `src/shared/schedule.ts` | The UTC schedule, the all-or-nothing scoring rule and the streak rules, shared by the web view and the server. |
| `src/server/server.ts` | Endpoints for the web view. Results and streaks live in Devvit Redis per Reddit user, with one counter per question for "how players here voted" and one per day for the community's results. The server scores each answer itself. "Comment my result" posts on the player's behalf through the Reddit API. Moderators get two menu items: "Called It: new game post", and "Called It: clear my results (testing)" to replay days when testing or recording a demo. |

Reddit features used: interactive posts with inline and expanded modes, Redis, the Reddit API (custom post, pinned results comment, comments on behalf of the player), moderator menu actions, navigation to source threads and articles, and the login prompt for logged-out players.

The three crowds are marked with the game's own icons, and the game uses no third-party logos.

### Run it

```bash
npm install
npm run sync      # copy the questions, styles and logo from the main project (needs ../deploy-v3, ../data and ../v3)
npm run build
npx devvit upload
npx devvit playtest r/<a subreddit you moderate with fewer than 200 members>
```

To try the web view without Reddit, `npm run build && npm run mock` serves it on http://127.0.0.1:8792/ with a fake server (`MOCK_USER=` for logged out, `MOCK_TODAY=6` plus `?today=3` to open a later day). The mock invents other players' votes so that block has something to show; nothing from the mock ships.

### Adding a day

Adding questions is a data-only change. Research and build the three questions in the main project, rebuild it, then run `npm run sync` here. The sync script writes the new `public/days/N.json`, the schedule and the answer key, and the next upload carries the new day. Its date follows from its position: day N opens N days after 8 December 2026.

## Known limits

- The run has 7 days. Each new question needs a thread, a market and newspaper calls that we check by hand.
- The events are in the past, so a player who remembers the result still has to judge what each crowd believed beforehand, which is the game. Someone who remembers the coverage well has an edge.
- Each day's questions are a static file inside the app, so a determined player could fetch a later day's file before it opens.
- Some Reddit tallies are thin: the smallest has 7 commenters naming a pick. Upvotes also favour one popular comment over many small ones.
- Papers rarely write "X will win", so a front-runner framing or a forecast model's favourite counts as a call.
- Until the app is approved by Reddit, comments posted for players other than the app's owner come from the app account, and the comment names the player.
