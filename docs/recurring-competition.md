# Recurring Boulder Box competition

## Setup and launch gate

Apply the migrations in this order before deploying:

1. `supabase/migration-recurring-competition.sql`
2. `supabase/migration-recurring-competition-history-consent.sql`

The second migration sets the assignment-history availability cutoff. Existing
registrations are seeded as active from that cutoff only; their earlier
category/division history is unknown and is not inferred. Staff manage
registrations and publication consent at `/pos/competition`; public standings
are at `/competition`.

**Launch prerequisite:** obtain legal review of the publication-consent process
and approve a suitable process for adults and minors, including guardian
authority and child safeguards. The application stores staff attestations; it
does not verify who gave consent or determine legal compliance. Do not treat
the feature as legally approved until that review and process are complete.

## Eligibility and assignment history

- A send is eligible only when it is linked to an existing staff-signoff
  submission, its logged time is on or after the active registration time, and
  it falls within the selected Vietnam-time competition period. Unsigned sends
  are excluded. A participant with no eligible sends is not ranked.
- Publication consent affects public visibility only; it does not affect
  competition eligibility or rank. Public standings preserve each visible
  climber's rank among all eligible competitors, but omit non-consenting
  competitors' names, nicknames, IDs, and scores. A visible rank may therefore
  be greater than one even when no higher-ranked competitor is shown.
- The full standings, including names and scores for non-consenting eligible
  competitors, are available only through the authenticated staff standings
  panel at `/pos/competition` and its staff-authorized API. Use this private
  view to identify winners; do not share it publicly.
- Category and division are taken from the assignment effective when each send
  was logged. A category change closes the prior interval and opens another;
  a participant may therefore appear in more than one group in a period.
- Ending registration closes, but does not delete, assignment history. Sends
  logged while unregistered are ineligible. Re-registration creates a new
  registration episode; prior history remains tied to its original episode.
- Periods wholly before the assignment-history cutoff are unavailable. A
  period that overlaps the cutoff is marked partial and includes only data
  from the cutoff onward; earlier sends and assignment categories are not
  reconstructed.
- Ended periods remain browsable. Their rankings are recalculated from current
  effective send records, so staff corrections and removals can change
  historical results. Results are not frozen snapshots. Under the existing
  effective-send view, correcting a send's wall, grade, or logged time so it
  differs from the original removes its effective staff signoff, making that
  send ineligible for these standings. A later correction restoring all three
  original values restores the original signoff; removed sends remain excluded.
- For participants with currently active recorded publication consent, public
  identity is a saved leaderboard nickname or the generic “Anonymous climber”
  label. Customer names are never used as a public fallback. Withdrawing
  consent hides the participant's identity and score from all public periods,
  without changing their competition rank or staff standings.

## Periods, points, ranks

Monthly, calendar-quarter, and calendar-year windows use
`Asia/Ho_Chi_Minh`. Each period is scored directly from its own eligible sends;
quarterly and annual results are not sums of monthly boards. Existing V0–V8
grade points are reused.

Equal totals share a rank. The page displays the top three rank positions, so
ties may result in more than three climbers being shown. No additional
tie-break, prize, or award rule is implied.

## Route uniqueness limitation — staff action required

The wall-reset tracker records route counts by wall and grade, not individual
route identities. Send records likewise have no route or reset identity. The
application therefore cannot identify or deduplicate routes, including when a
route has been reset or when logs are in different months of the same quarter
or year.

Staff must verify each send and ensure a given route is logged only once in
each applicable competition period. A duplicate in another month may inflate
quarterly and annual totals; the system does not detect this. Existing
wall/grade/reset count limits are not route-level duplicate detection.

## Historical Xmas Rally

Recurring registrations and rankings use separate tables, APIs, and pages.
They do not rewrite or migrate historical Xmas Rally participant data or
change its scoring behavior.
