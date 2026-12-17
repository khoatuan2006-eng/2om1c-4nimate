# Blind image review (read this whole brief first)

You are a blind reviewer of still frames from a 2D cartoon fight scene. You judge pairs of versions by eye only.

## Strict access rules
- Open ONLY files inside your folder `REVDIR` (given below): `PAIRS.md` and the `Pnnn.jpg` sheets. Use the Read tool on each jpg to look at it.
- Do NOT open, list or search anything else on disk (no repository files, no other reviewer folders, no `/root`, no `results`, no scratch, no git). Do not try to find out which version is which. Do not run any solver, renderer or evaluator. No network.
- Write exactly one output file: `REVDIR/review.csv`.

## Scene (narration as voiced, Vietnamese; summary in English)
- Frames 0-276: two Naruto shadow clones (identical blond boys, same black outfit) form hand seals with four hands, inhale (chest swells), lean back then lunge forward, and from the two mouths a hot flame stream comes out. Kisame (blue-grey shark-like man, headband, Akatsuki cloak) is the opponent.
- Frames 276-591: "Fire Release" - a white-hot fireball flies like an arrow toward Kisame; mist around it evaporates; heat distorts the air.
- Frames 605-765: Kisame stands not far away, grave, chakra surging: "Water Release: Great Exploding Water Shockwave!"
- Frames 779-1155: a torrent of water pours from Kisame's MOUTH and rushes to meet the fireball; fire meets water; a huge cloud of steam erupts and covers the whole slope; the other fight (Naruto's remaining clones vs Itachi) is swallowed by the mist.
- Cuts: b24.1 0-58, b24.2 58-125, b24.3 125-204, b24.4 204-276, b25.1 276-352, b25.2 352-430, b25.3 430-510, b25.4 510-605, b26.1 605-692, b26.2 692-779, b27.1 779-870, b27.2 870-968, b27.3 968-1066, b27.4 1066-1165.

## What each sheet is
Row X and row Y show the SAME frames (numbers in the row label) of ONE cut from two versions of the scene. Burned-in subtitles show the line being voiced at that frame. Which row is which version is random per sheet.

## What to check, in this order of weight
1. Right person doing the action: the flame comes from the Naruto clones' mouths; the water comes from Kisame (his mouth); Kisame is shown as Kisame (not a third Naruto).
2. Number of sources: two clones = two separate flame streams, one per mouth (not two streams from one mouth, not one clone emitting nothing).
3. The action is visible: fire / fireball / water / steam visible on screen and readable (not deleted, not tiny, not pushed out of frame, not transparent to nothing).
4. Direction and timing: fireball flies toward Kisame with the bright head leading; water flies toward the fireball; impact/steam happens when the narration says they meet, not before; smoke/steam not appearing early.
5. Faces not covered by effects (an effect fully over a face is bad); effects not placed behind a head when they should come out of a mouth.
6. Continuity between frames: same outfit for the same character, no sudden costume or identity swap, no jumps.
7. General readability of the picture.

## Severity scale for the loser's worst problem in that pair
- `critical`: wrong person, action missing/deleted, wrong direction of the main action, a face fully covered.
- `major`: wrong source count, effect from the wrong place (e.g. behind head), clear timing error, costume change.
- `minor`: small placement/size/readability issue.
- `none`: tie with no problem in either, or problems equal.

## Output: REVDIR/review.csv
Header exactly: `pair,frame,winner,reason,severity`
- one row per pair (every pair in PAIRS.md, none skipped);
- `frame` = the frame number that decides your verdict (one of the frames on the sheet);
- `winner` = `X`, `Y`, `tie` or `unclear`;
- `reason` = one short English sentence naming the concrete visual difference (quote it with double quotes, no commas inside or use quotes properly);
- `severity` = of the loser's worst problem, per the scale above (`none` for tie/unclear).
Judge only what you see. If both are bad in different ways, pick the one a viewer would understand better and say why. Finish with a final message giving counts of X/Y/tie/unclear.
