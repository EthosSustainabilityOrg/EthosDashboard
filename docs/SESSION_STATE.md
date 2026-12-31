# Ethos App - Session State

## Phase 3 (lib clients)
✅ Complete

## Phase 4 (API routes)
✅ Complete - all ~64 endpoints done

## Phase 5 (UI chunks)
✅ Complete

## UI chunks
? Chunk 1: Complete
? Chunk 2: Complete
? Chunk 3: Complete
? Chunk 4: Complete
? Chunk 5: Complete
✅ Chunk 6: Complete

## Completed endpoints
✅ `POST /api/auth/link-ethos-email`
✅ `GET + PATCH /api/users/me`
✅ `GET /api/users/:user_id`
✅ `PATCH /api/users/:user_id/role`
✅ `GET /api/users/directory`
✅ `GET /api/chapters`
✅ `GET + POST /api/projects`
✅ `GET /api/projects/:project_id`
✅ `PATCH /api/projects/:project_id`
✅ `POST /api/projects/:project_id/publish`
✅ `POST /api/projects/:project_id/close`
✅ `POST + PATCH + DELETE /api/projects/:project_id/shifts`
✅ `POST + PATCH + DELETE /api/projects/:project_id/roles`
✅ `GET + POST /api/applications`
✅ `PATCH /api/applications/:id/approve`
✅ `PATCH /api/applications/:id/reject`
✅ `PATCH /api/applications/:id/withdraw`
✅ `PATCH /api/applications/:id/reassign-role`
✅ `GET /api/onboarding/me`
✅ `POST /api/onboarding/connect-slack`
✅ `PATCH /api/onboarding/orientation-progress`
✅ `POST /api/onboarding/send-waiver`
✅ `POST /api/onboarding/send-parental-consent`
✅ `POST /api/onboarding/resend-parental-consent`
✅ `POST /api/webhooks/opensign`
✅ `POST /api/webhooks/slack/announcements`
✅ `POST /api/webhooks/slack/project-updates`
✅ `GET + POST /api/tasks`
✅ `PATCH + DELETE /api/tasks/:task_id`
✅ `GET + POST /api/files`
✅ `DELETE /api/files/:file_id`
✅ `GET + POST /api/badges`
✅ `POST /api/badges/:badge_id/award`
✅ `GET /api/notifications/me`
✅ `PATCH /api/notifications/:notification_id/read`
✅ `PATCH /api/notifications/me/read-all`
✅ `GET + PATCH /api/notification-preferences/me`
✅ `GET /api/announcements`
✅ `GET /api/projects/:project_id/updates`
✅ `GET /api/recents/me`
✅ `POST /api/recents`
✅ `GET + POST /api/donations`
✅ `PATCH + DELETE /api/donations/:donation_id`
✅ `GET + POST /api/fundraising-contacts`
✅ `PATCH + DELETE /api/fundraising-contacts/:contact_id`
✅ `GET /api/org-settings`
✅ `PATCH /api/org-settings/:key`
✅ `POST + GET /api/flags`
✅ `PATCH /api/flags/:flag_id/resolve`
✅ `GET /api/system-logs`
✅ `PATCH /api/system-logs/:log_id/resolve`
✅ `GET + POST /api/policy-acknowledgments/me`
✅ `PATCH /api/directory-profiles/me`
✅ `PATCH /api/projects/:project_id/budget`
✅ `GET /api/search`

## Deployment

- Live at `https://ethosdashboard.vercel.app`

## Completed since last update

- Auth callback working (middleware + PKCE client-side fix)
- Board Panel visible (DB role check instead of JWT)
- Account page with sign out
- Project detail page loads for Board users
- Edit page loads project shifts and roles from server props
- Edit page mutation calls include authorization headers
- `POST /api/projects` uses DB role lookup for authorization
- `GET /api/projects/:id` uses DB role lookup for visibility
- Sidebar: Recents removed, Projects I Lead renamed, tier dot colors added
- Pending count bug fixed on project overview
- Custom Select dropdown component
- Ethos insignia logo added to sidebar/logo components
- All 33 remaining API routes fixed to use DB `org_role_id` lookup instead of JWT claims (commit `e96f103`)
- All 63 RLS policies fixed to use DB role lookup instead of JWT claims (migration `029`, applied to production 2026-09-07)
- Volunteer flags empty state text now matches the active filter
- Role management panel shows the full roster (was showing only the viewer)

## JWT role issue — resolved

✅ Complete (2026-08-05) — All API routes now query `users.org_role_id` from the database for authorization instead of reading `claims.org_role_id` from the JWT. JWT custom claims are not reliably populated in production, so role checks must not depend on them.

33 route files were fixed in commit `e96f103` (`fix: replace JWT role claims with DB lookups across all API routes`):

- **Inline lookups** (24 files) — each handler fetches `orgRoleId` via `supabaseAdmin` right after auth and uses it in place of `claims.org_role_id`.
- **Shared `requireUser` helpers** (donations, flags, fundraising-contacts, search) — fixed once in the helper; all callers inherit the fix.
- **Shared `requireBoard` helpers** (donations/:id, flags/:id/resolve, fundraising-contacts/:id, system-logs, system-logs/:id/resolve) — fixed once in the helper.

`tsc --noEmit` passes with zero errors. No remaining `claims.org_role_id` references anywhere in the codebase.

`claims.chapter_id` was not part of this pass — see "chapter_id claim — resolved" below for why that was the wrong call and how it was closed out.

## Pattern for DB role fix

After `extractClaims(token)`, add:

```ts
const { data: roleData } = await supabaseAdmin
  .from('users')
  .select('org_role_id')
  .eq('user_id', claims.sub)
  .maybeSingle();

const orgRoleId = roleData?.org_role_id ?? 1;
```

Then replace `claims.org_role_id` with `orgRoleId` in route-handler authorization checks.

RLS policies were fixed separately — see below.

## RLS JWT claim issue — resolved

✅ Complete (2026-09-07) — All RLS policies now resolve the caller's role via a
database lookup instead of reading it off the JWT. This is the database-layer
counterpart to the API-route fix above; that fix covered route handlers only and
left the policies themselves still reading `auth.jwt() ->> 'org_role_id'`.

**Symptom:** every policy gated on a claim evaluated to NULL rather than TRUE,
so it silently denied. Board and Project Lead lost access they should have had.
The visible case was the role management panel returning only the viewer's own
row — `users_select_board` never matched, leaving `users_select_own` as the only
policy that did. These all failed closed, so this was a lockout, never a
privilege escalation.

**Fix:** migration `029_fix_rls_jwt_claims.sql` adds a `SECURITY DEFINER` helper
and rewrites **63 policies across 23 tables** to call it:

```sql
CREATE OR REPLACE FUNCTION public.current_org_role_id()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT org_role_id FROM public.users
  WHERE user_id = auth.uid();
$$;
```

`SECURITY DEFINER` is required, not merely convenient: policies on `users` and
`user_auth` need the caller's role, and an inline subquery against `users` from
inside a policy on `users` would re-enter that policy and recurse. Returns NULL
for unknown users, so comparisons still fail closed.

Also replaced the single `chapter_id` claim in `projects_insert_lead_board` with
a subquery, matching the existing pattern at `006_projects.sql:70`.

**Applied to production 2026-09-07**, in four manual batches via the Supabase SQL
editor. The single-transaction run failed silently, so the migration was split
and each batch run separately. Verified with zero rows from:

```sql
SELECT schemaname, tablename, policyname
FROM pg_policies
WHERE schemaname = 'public'
  AND (qual LIKE '%auth.jwt%' OR with_check LIKE '%auth.jwt%');
```

**Consequence:** Board-scoped reads through the anon client now work under RLS.
`app/(dashboard)/board/roles/page.tsx` had been using `supabaseAdmin` to work
around the broken policy; it is back on the anon client.

`claims.chapter_id` in API routes was left untouched — the unreliable-claims
issue only affected `org_role_id`.

**When adding new policies:** use `public.current_org_role_id() = 3`, never
`auth.jwt() ->> 'org_role_id'`.

## chapter_id claim — resolved

✅ Complete (2026-09-08) — The two fixes above both recorded that `claims.chapter_id`
was "left untouched" because the unreliable-claims issue "only affected `org_role_id`".
That reasoning was wrong, and the note was also factually stale.

**Why the reasoning was wrong:** both claims are written by the same function, in the
same code path, from a single `SELECT`, guarded only by symmetric `IF ... IS NOT NULL`
checks (`000_jwt_hook.sql`). There is no mechanism by which `org_role_id` fails to reach
the JWT while `chapter_id` succeeds. And `users.chapter_id` is `NOT NULL`
(`003_users.sql:18`), so for any user with a row either both guards pass or the row does
not exist and neither does. The claims share fate. `chapter_id` should have been treated
as unreliable from the start.

**Why the note was stale:** an audit on 2026-09-08 found **zero** `claims.chapter_id`
references in API routes. Every chapter-scoping route already resolved chapter via a DB
lookup — `projects` (GET scoping + POST chapter check), `projects/:id` (visibility),
`search`, `users/directory`, `users/:id`. There was nothing left to fix there.

**What was actually still reading a claim:** one server component,
`app/(dashboard)/open-calls/page.tsx`. It defined its own local `decodeStringClaim()`
helper — a private re-implementation of the deleted `lib/decode-role.ts`, which is why
grepping for `decodeRoleId` never surfaced it — and used it to read `chapter_id` off the
access token for the chapter filter chips. With the claim absent, `userChapterId` was
null, so "My Chapter" matched nothing and "Nearby" matched every non-HQ project
including the member's own chapter. Display-only, no data exposure: the underlying query
is already narrowed to published open calls under RLS. Fixed by adding `chapter_id` to
the users query the page already runs.

**Separate bug found in the same audit:** `app/api/search/route.ts` interpolated
`auth.chapterId` straight into its PostgREST `.or()` filter with no null guard, emitting
`chapter_id.eq.null` and a 400 for any caller without a users row — every brand-new
Google sign-in before their first application. `projects/route.ts` had guarded this case
and documented it; `search` never got the same treatment. Now builds a filter array and
only adds the chapter clause when a chapter is known. The members branch of the same
route was already guarded.

`types/auth.ts` still declares `org_role_id` and `chapter_id` on `JwtClaims` — they do
exist on the token's shape — but the doc comment claimed they were "available via
`auth.jwt()` in RLS policies", which is false since migration `029` and was an active
invitation to reach for the claim. Rewritten to say the fields must never be trusted for
authorization and to point at the DB-lookup pattern in each layer.

**Current state: zero JWT custom-claim reads anywhere** — API routes, RLS policies,
server components, client components. `extractClaims` remains in use for `sub` and
`email` off the server-verified token, which is correct and unaffected.

## Wizard duplicate children on retry — fixed

✅ Fixed (2026-09-09) — `components/lead/project-wizard/CreateProjectWizard.tsx`.

The standing priority item read "wizard shift/role child POSTs need logging and response
checks; failures can still be swallowed". That was stale: both loops in
`createProjectChildren` already check `!res.ok` and throw, and the error surfaces through
`publishError`. Nothing was being swallowed.

**The actual bug:** `saveDraft` (:249) and `publishProject` (:263) both do
`projectId ?? await createDraftProject()`, so a retry reuses the existing project — but
`createProjectChildren` always looped the full `formData.shifts` and `formData.roles`
from index 0. Any retry after a failure re-POSTed the children that had already
succeeded.

The most likely path in practice: a Lead clicks Publish, all shifts and roles are
created, then the publish call itself fails. They fix whatever it complained about and
click Publish again — and the project now has every shift and role twice.

**Fix:** two `useRef<Set<number>>` trackers record which shift/role indexes have landed
on the server. The loops skip recorded indexes and record each on success. Verified by
reasoning through four paths: clean run (all created once), retry after publish failure
(all skipped, straight to publish), mid-loop failure (only the unfinished tail retried),
and edit-then-retry (see limitation).

**Limitation, deliberate:** the trackers are cleared whenever the user edits shifts or
roles, because the indexes would no longer line up with the server rows. So editing
after a partial create still duplicates. That is exactly the behaviour that existed
before this fix, so it is not a regression — but it is not solved either. Not clearing
would be worse: the user's edit would silently never reach the server. A real fix means
PATCHing or DELETEing already-created children, which is a larger change and is now
priority 2.

## API auth consolidation — complete

✅ Complete (2026-09-12 to 2026-09-17), 17 commits, `d116917` through this one.

**What changed.** The API had thirteen route files each defining their own local
`requireUser`/`requireBoard`, with five different return signatures, plus thirty-eight
routes repeating the verify-then-look-up-role prologue inline. That is the same
condition that made the JWT-claims bug cost thirty-three separate fixes: no single
place to fix.

`lib/api-auth.ts` is now the one auth path:
- `authenticate(req)` verifies the Bearer token and resolves role and chapter from the
  database, defaulting role to 1 (Member).
- `authenticateBoard(req)` / `authenticateLeadOrBoard(req)` build on it.
- `authenticateWithAccount(req)` additionally returns the raw Supabase account, for the
  one route that provisions a `users` row from the Google profile.
- `apiError` / `unauthorized` / `forbidden` emit the spec envelope.

Identity now comes from `user.id` on the signature-verified `getUser` response rather
than `claims.sub`, which was a base64 decode that verifies nothing. The two agreed only
because `getUser` ran first; forty-nine routes depended on that ordering.

**Scale:** 13 local helpers to 3 thin adapters plus 1 holdout. 38 inline prologues to 1.
Roughly 800 lines of duplicated auth removed and about 30 redundant `users` queries
dropped, since `authenticate()` returns the role the routes were re-querying.

**Six distinct prologue shapes** were found, which is the real measure of the drift:
combined guard with a block, combined guard as a single-line return, split guards with a
separate `Invalid token payload` variant, verify-only with no claims decode, a
multi-line destructure with a combined guard, and an optional-auth variant.

**What was verified.** `tsc --noEmit` and `eslint` before every commit, both clean, in a
cloned checkout with real dependencies. Every working copy was diffed against `HEAD`
before being written. Authorization predicates were re-read by hand after each batch
rather than inferred from diff stats: the tasks per-record rules, the project visibility
matrix, the chapter scoping in `users/directory` and `users/[user_id]`, the ownership
guards on close/publish/shifts/roles, the consent gate in orientation-progress, and the
approve path's Board-or-owning-Lead check plus `unlockOnboardingIfApproved`.

**Not runtime-tested.** Nothing here was exercised against the live deployment or the
database. `tsc` cannot see an RLS denial, a wrong scope filter, or a 403 that should be
a 401. The changes are behaviour-preserving by construction and by inspection, not by
observation. A click-through of the Board, Lead and Member flows is still owed.

**Behaviour changes, all deliberate and small:**
- The `Invalid token payload` 401 variant is gone from the routes that had it. It sat
  after a `getUser` that had already succeeded, so a valid Supabase JWT always had `sub`
  by that point and the branch was dead. Those routes now return `Invalid token`.
- `badges` GET now performs a `users` lookup it did not before, because `authenticate()`
  always resolves role. One primary-key read on a route that reads no role. Taken
  deliberately rather than adding a fourth verify-only entry point, on the grounds that
  more ways to authenticate is the problem we were fixing.
- `projects` POST reconstructs its `User profile not found` 401 from a null `chapterId`
  rather than a `.single()` error. Equivalent, because `users.chapter_id` is NOT NULL.

**Still open:** `announcements` is the one unmigrated route, held on a product decision
(see Needs Decision). The three remaining `require*` functions in `users/me`, `search`
and `applications` are thin adapters over the shared helper that exist only to preserve
local return shapes; that is intentional, not a loose end.

## Max 3 active projects — now enforced at approval

✅ Fixed (2026-09-17) — `app/api/applications/[application_id]/approve/route.ts`.

`AGENTS.md` states the rule is "enforced in PATCH /api/applications/:id/approve". It was
not. Both limit checks lived in `POST /api/applications`, at submission time, and that
check is stale by the time it matters.

The hole: a member with 2 active projects applies to two more. Each submission passes
independently, because 2 < 3 at the moment of each check. A Lead approves both. The
member now holds 4 active projects, past a limit the spec says exists.

Approval is the moment a project becomes active, so approval is where the count has to
be checked. `approve` now counts the applicant's `Approved` applications and returns 409
`LIMIT_REACHED` at 3 or more, before parsing the body or touching any row. The message
addresses the approver ("This volunteer already has 3 active projects") since a Lead or
Board member is the caller.

**Related, not fixed:** the two HQ rules have the same staleness problem. HQ-project
members cannot join another project, and an HQ project must be a member's only active
project, but both are only checked at submission. `AGENTS.md` specifies POST as the
enforcement point for those, so tightening them at approval would be a spec change
rather than spec compliance. Worth a decision.

## Needs Decision

Items that require a product decision, not a code fix. Do not guess at these — see
"Working Independently" in `CLAUDE.md`.

### chapter_id query param: inconsistent between projects and directory
**Flagged:** 2026-09-08 (chapter_id claim audit). **Resolved 2026-10-04: Option A.**
**Not a safety bug.**

**Decision: leave `projects` as-is.** The param is a permitted filter there and a
Board-only capability on `directory`, and that difference is deliberate because the param
does different things in the two routes: on `projects` it narrows within an already
applied role scope, on `directory` it changes whose personal data you see.

**A third reason surfaced while closing this out, which the original entry missed:**
`components/onboarding/ProjectBoard.tsx:153` sends `chapter_id` **with** an Authorization
header. That is the pre-approval project browser, used by a brand-new volunteer whose
`org_role_id` is 1 and whose `chapter_id` is still null. Making `projects` Board-only
would hand every new volunteer a 403 the moment they picked a chapter from the dropdown,
and the signup funnel would die at its most important page. Option B is not merely
costly, it is breaking.

Two routes accept a `chapter_id` query param and treat it differently:

- `app/api/projects/route.ts:165` — applies the param for **any** caller. It is safe
  because it is an `.eq()` chained onto the already-applied role scope `.or()`, so it
  can only narrow what the caller could already see, never widen it. A Member can use
  it to filter, but cannot use it to reach another chapter's unpublished or non-open-call
  projects.
- `app/api/users/directory/route.ts:74` — returns 403 `FORBIDDEN` for any non-Board
  caller that passes the param at all, with the message "chapter_id filter is only
  available to Board members".

So the same param is a permitted filter in one route and a forbidden capability in the
other. Both are safe; they just disagree about what the param *means*.

**The decision:** should Members and Project Leads be able to filter projects by chapter
via this param?
- **Option A — leave projects as-is, param is a filter.** Members can narrow the open-call
  board by chapter. Harmless, arguably useful for "show me what the Denton chapter is
  running". Directory stays stricter because member lists are personal data and projects
  are not.
- **Option B — make projects match directory, Board-only.** Consistent rule across the
  API, easier to reason about, one less thing to get wrong in a future route. Costs the
  filtering ability, and would need a UI check for anywhere the client sends the param.

Option A is the status quo and needs only a comment explaining the deliberate difference.
Option B needs a code change plus a check of every caller that sends `chapter_id`.

Whichever is chosen, record the rule in `CLAUDE.md` so the next route that takes a
chapter param does not have to re-litigate it.

### Project delete: not in the API spec, and `close` is the spec'd path
**Flagged:** 2026-09-09. **Resolved 2026-10-04: both, conditionally. Spec amended.**

**Decision: a conditional delete plus a wired-up close.** `DELETE /api/projects/:project_id`
now exists and is specified at `docs/13_api_spec_part1.md:419`, so the AGENTS.md rule
against unspecified endpoints is satisfied. It hard-deletes **only** a project with zero
rows in `applications`, `tasks`, `project_updates`, `files`, `badges` and
`volunteer_flags`, and refuses an already-closed project. Everything else is closed.

The schema is what forced the condition rather than preference. Six FKs to `projects` are
`ON DELETE CASCADE` and `badges` is `ON DELETE SET NULL`, so an unconditional delete
erases the participation record of minors and orphans awarded badges. And
`volunteer_flags.project_id` (025) has no `ON DELETE` clause at all, so it defaults to
NO ACTION: a flagged project cannot be deleted whatever the route wants, and an unguarded
handler would have returned a 500 from Postgres 23503. Adding a cascade to the flags
table was rejected: those are safety records.

Both actions are now reachable from a Danger zone section in `EditProjectForm.tsx`, using
the confirm dialog that was already there for shift and role removal. A closed project
shows a "kept as a record" panel instead of the buttons. The orphaned `close` endpoint and
the unreachable "Closed" badge in `LeadProjectCard.tsx:26` are both live as of this change.

The original entry below is kept because its reasoning is still the reason the delete is
conditional rather than plain.

**Superseded status:** open. **Was blocking "Next priorities" item 1.**

"Add project delete flow and `DELETE /api/projects/:id`" has been sitting at the top of
Next priorities, but building it would violate `AGENTS.md` ("Do not create any API
endpoints not in the API spec"). Verified 2026-09-09:

- `docs/13_api_spec_part1.md` contains `DELETE` for **shifts** (:448) and **roles**
  (:484) only. There is no `DELETE /api/projects/:project_id` anywhere in the spec.
- No `DELETE` handler exists on `app/api/projects/[project_id]/route.ts` (only `GET`
  and `PATCH`).
- No delete UI exists. The only `confirmVariant="danger"` in `EditProjectForm.tsx` is
  the shift/role remove dialog, which correctly targets the two spec'd endpoints.

What the spec *does* provide for retiring a project is `POST /api/projects/:project_id/close`
(spec :405): sets `is_published = false` and `is_open_call = false`, auto-rejects all
pending applications, notifies those applicants, and cannot be reopened. The route is
built and complete.

**The real gap is that `close` has no UI.** Grep finds zero callers outside the route
file itself — it is an orphaned endpoint. `ProjectHeader.tsx` renders Publish and Edit
buttons and nothing else.

**The decision:** how should a Lead or Board retire a project?
- **Option A — wire up `close` (spec-compliant, no new endpoint).** Add a Close button
  to `ProjectHeader.tsx` behind a confirm dialog, Lead-own or Board-any per the spec's
  auth line. Preserves the project row and all history: applications, tasks, files,
  badges awarded for it, and notifications referencing it all stay intact and readable.
  This is what the spec intends and it needs no product decision to proceed.
- **Option B — add a real delete.** Requires a spec amendment first, then answers to:
  hard delete or soft? What happens to approved applications that count against a
  member's 3-active-project limit? To tasks, files, and project_updates with FK
  references? To badges already awarded for the project? To notifications that link to
  it? On a platform where volunteer hours may be the record a minor relies on for
  school service credit, destroying project history is not a small call.

Recommendation: Option A. It is already specified, already half-built, and reversible in
the sense that a delete could still be added later on top of it. Option B should not be
started without a spec amendment and an explicit product decision.

## 2026-10-04 — Phase 0: mobile sidebar, wizard reconcile, project delete

Three fixes that do not touch the chapter model, shipped ahead of it because the app is
live. Plus `docs/14_chapter_model_plan.md`, which is proposed and unbuilt.

### Mobile sidebar

**What changed.** `components/layout/FullSidebarLayout.tsx`. The aside was a fixed
`w-60` with no breakpoint, so a 375px phone gave 240px to the sidebar and 135px to the
content. Every dashboard page was unusable on a phone regardless of its own classes, and
the audience is 14 to 17 year olds. Below `md` it is now an off-canvas drawer with a top
bar trigger, a backdrop, Escape to close, and close-on-navigation. At `md` and up the
markup resolves back to the previous layout.

**What was verified.** Playwright, real Tailwind output compiled from this project's
`@theme`, measured at three viewports:

| Viewport | aside | main | page scrollWidth |
|---|---|---|---|
| 375 closed | x=-240, `visibility: hidden` | x=0, w=375 | 375, no h-scroll |
| 375 open | x=0, w=240 | x=0, w=375 | 375, no h-scroll |
| 768 | x=0, w=240 | x=240, w=528 | 768 |
| 1280 | x=0, w=240 | x=240, w=1040 | 1280 |

Content width on a phone goes from 135px to 327px inside the page's own padding. Closed
drawer is `visibility: hidden`, so keyboard users cannot tab into off-screen links.
Desktop geometry is unchanged. `LockedSidebarLayout` was left alone: its `w-16` rail is
fine on a phone.

**Still open.** Closing in a `useEffect` on `[pathname]` trips
`react-hooks/set-state-in-effect`, so the open state records the route it was opened on
and closure is derived. Worth knowing before anyone "simplifies" it back.

### Wizard child reconcile

**What changed.** The duplication bug is fully fixed, and the previous guard was the
cause. `CreateProjectWizard.tsx` tracked created shifts and roles by array index and
cleared the whole set in `updateFormData` whenever the user touched either list, on the
grounds that the indexes would no longer line up. Clearing traded misalignment for
duplication, which is worse: three shifts, a failed publish, one edit, publish again, and
the project held six shifts, three of them orphans with pre-edit values.

Tracking is now `localId -> serverId`. `WizardShift` and `WizardRole` already carried a
stable local `id`, so no new client key was needed. The reconcile moved to
`lib/project-children-sync.ts` as a pure function with an injected `fetcher`, which is
what makes it verifiable, and the wizard now calls it twice. Net about 120 lines out of
the component.

**What was verified.** The module was compiled and driven through six scenarios with a
stubbed fetcher, 18 assertions, all passing:

1. The original bug. Three shifts created, publish fails, user edits one, saves again:
   3 POSTs then 3 PATCHes against the right server ids, and the edited value reaches the
   server. Previously 6 POSTs.
2. Mid-flight failure. The second of three POSTs fails: the map holds exactly the one
   that landed, and the retry POSTs only the two missing and PATCHes the one that existed.
3. Removal. A child dropped from the form is DELETEd, and deletes run before any write.
4. A 409 on DELETE preserves the map entry so a retry cannot duplicate, and the message
   is actionable.
5. A create returning 200 with no id throws rather than silently forgetting the row.
6. `validate()` runs before any request for that item.

The drive script was not committed: there is no test runner in this repo and adding one
is a larger decision. The module is pure and takes an injected fetcher specifically so
the scenarios above can be re-driven in a few lines.

### Project delete and close UI

**What changed.** `DELETE /api/projects/:project_id` added to
`app/api/projects/[project_id]/route.ts`, specified at `13_api_spec_part1.md:419` first
so the AGENTS.md rule on unspecified endpoints holds. Conditional: it refuses unless the
project has zero `applications`, `tasks`, `project_updates`, `files`, `badges` and
`volunteer_flags`, and refuses an already-closed project. Scope matches `close` exactly,
Board or the Lead who created it.

A Danger zone in `EditProjectForm.tsx` exposes both Close and Delete, reusing the confirm
dialog that was already there for shift and role removal, with per-branch copy. A closed
project gets a "kept as a record" panel instead of the buttons.

**What was verified.** Typecheck and column existence. All six counted tables were
confirmed to have a `project_id` column by reading the migrations, and `supabaseAdmin`
bypasses RLS so the counts are not subject to policy. **Not verified at runtime:** no
request has been made against the live database, and the blocker branch in particular has
never executed. That is owed.

**Review fix, 2026-10-12, before first commit.** The history check originally read a
failed count as `count ?? 0`, so any count query that errored passed the check and the
delete cascaded through applications and tasks. It now fails closed: an error or a null
count throws, the outer catch returns 500, and nothing is deleted. A `23503` from the
delete itself (a flag raised between check and delete) now returns a 409 with plain copy
instead of the raw Postgres message, per the error message rules. Verified by typecheck
and the CLAUDE.md auth grep only; the fail-closed branch has not executed either. The
check-then-delete is still not atomic: an application submitted in that window would
cascade. Closing that needs a DB-side guard (trigger or RPC), which is a schema change
and was not made.

**Why conditional.** See the resolved "Project delete" entry under Needs Decision. Short
version: six cascading FKs plus a `SET NULL` on badges means a plain delete erases minors'
participation records, and `volunteer_flags` has no `ON DELETE` clause so a flagged
project could not be deleted at all without a 500.

### Chapter model plan

`docs/14_chapter_model_plan.md`, proposed and unbuilt. Written against the five HQ
documents, which are the source of truth over this repo's earlier planning docs. Those
five were only reachable through one person's Claude project until 2026-10-18; verbatim
copies now live in `docs/org/`. The short version is that the dashboard is project-centred and the
organization is chapter-centred, with chapters currently a four-column scoping filter.

Three decisions are already taken and recorded in the plan: officer positions carry real
per-position permissions, the monthly requirement is one event **and** one fundraiser, and
Faculty Advisors are deferred because `users.guardian_name` and `guardian_email` are
`NOT NULL` and the consent gate would never let an adult finish onboarding.

Two open decisions block Phase 1 and are now Next priorities item 1.

## 2026-12-16 — Notification delivery wired

Built, typechecked and linted. **Pushed to the org repo 2026-12-17. Nothing is
delivered yet**: the Resend variables were set in Vercel by 2026-12-22, but the sending
domain is not verified and Slack OAuth is not wired, so external sends still fail. The code path is complete
up to the provider call.

### What was already there

`lib/notifications.ts` (`deliverNotification`) was committed in `bf48b24` on 2026-09-12
and wired into approve only, with the commit noting "the other 17 follow once this
pattern is agreed". This file never recorded it, so the open item read as if nothing
existed. The approach is in-request delivery from the route handler, not a cron or Edge
Function. That is kept; see the Needs Decision entry below for why a cron is not built.

### What changed

- `cdcf3b0` **`lib/notifications.ts`, delivery hardened.**
  - `notify()` schedules delivery with Next's `after()` (`next/server`, stable since
    15.1, documented in `node_modules/next/dist/docs/.../after.md`). The old
    `void deliverNotification(...)` was a bare promise: on Vercel the invocation can be
    frozen once the response returns, silently dropping the send. `after()` uses
    Vercel's `waitUntil`, so the function stays alive until delivery finishes.
    `deliverNotifications()` is the awaited form for code already inside `after()`.
  - Email retries 3 times with exponential backoff (500ms, 1s), per
    `06_notifications_and_edge_cases.md:118`. One `system_logs` entry after the final
    failure rather than one per attempt ("After 3 failures Board alerted").
  - Slack falls back to email when `slack_user_id` is null, per `06:8`, even if that
    event's email toggle is off.
  - Events with no preference columns (`General`, `Onboarding Step`) now go to email
    **and** Slack, per `06:10` "every notification triggers all three channels". The
    previous code sent them email-only. `Parental Consent Reminder` stays
    guardian-email-only.
  - Email target is `ethos_email ?? personal_email`, per `04_infrastructure.md:47-48`.
    It was `active_login_email`, which is the login identity, not the spec'd address.
  - Bodies are HTML-escaped and wrapped in a minimal cream/espresso layout. Resend sends
    `html` and the bodies embed user-entered project, task and badge names, so they
    were an HTML-injection path into email. Slack text escapes `& < >` for the same
    reason.
  - Missing `RESEND_API_KEY` / `SLACK_BOT_TOKEN` still writes a `Failed` audit row but
    **no longer writes a `system_logs` row per notification**. With every site wired and
    no key, that would have flooded the Board's system log with one alert per event.
  - An in-app insert failure is now logged (integration `Supabase`) instead of ignored.
  - `NotificationEventType` is imported from `types/notifications.ts` instead of a
    duplicate union.
- `e00fc20` **`GET /api/notifications/me` lists `channel = 'InApp'` only**, for both the
  page and the unread count. Delivery writes one extra `Email`/`Slack` row per send as
  the audit trail (marked read). Without the filter each notification would appear two
  or three times in the inbox. No UI consumes this route yet, so nothing visible broke.
- `3859dd2` **Twelve route files moved from direct inserts to `notify()`**: application
  submit (volunteer + Lead), reject, reassign-role, user role change, task create, task
  status update, badge award, volunteer flag, budget allocation, requested-budget edit,
  publish (Board) and close (applicants).
  - `close` also moved its **bulk reject of pending applications** from a
    `void (async () => ...)()` into `after()`. That data change sat in the same
    fire-and-forget block and was exposed to the same frozen-invocation drop.
  - The role-change body said "role ID 2"; it now names the role.

**Deliberately not migrated:**
- `app/api/webhooks/opensign/route.ts` ("ready for review" to the Lead). That file is
  held for the event-gate fix in Next priorities item 3 and should change in that commit,
  not this one. Its notice therefore stays in-app only.
- `app/api/onboarding/resend-parental-consent/route.ts`. It already sends the guardian
  email synchronously and returns 502 on failure, which is the right behaviour for a
  button the volunteer presses. It also uses the notifications row as its 24h rate-limit
  record. It does not record `sent_to_email`; minor, left alone.

### What was verified

- `node node_modules/typescript/lib/tsc.js --noEmit`: clean before each of the three
  commits.
- `eslint` on every touched file: 0 errors. The 16 warnings are existing unused
  `catch (error)` bindings, none introduced here.
- `git diff --ignore-cr-at-eol --stat` matched `git diff --stat`: no line-ending churn.
- CLAUDE.md auth grep (`claims.org_role_id`, `claims.chapter_id`, `decodeRoleId`,
  `decodeStringClaim`, `auth.jwt()`, `atob(`) over `app`, `lib`, `components`: zero
  hits. Authorization was not touched; the Board fan-out still finds recipients by
  `users.org_role_id = 3` from the DB.
- Grep confirms the only direct `notifications` inserts left are `lib/notifications.ts`
  and the two deliberate exceptions above.
- `system_logs.integration` CHECK (`023`) confirmed to allow `Supabase`, `Resend` and
  `Slack`. `notifications.channel` / `status` CHECK (`019`) confirmed to allow every
  value written.
- Channel decision logic reasoned through by hand: prefs email off / Slack on / no Slack
  id gives email (fallback); both on with Slack id gives both; guardian reminder gives
  guardian email only; `General` gives both.

**Not verified at runtime.** No request has run against the live database or Resend.
`after()` on Vercel, the retry timing, and the email HTML in a real client are all
unobserved. With no key set, the first observable effect after deploy will be `Email`
rows with `status = 'Failed'` and no new `system_logs` noise.

### What is still open

See the Needs Decision entries directly below and the Questions for Gautham at the end.
Also:
- `Bounced` is never written. It needs a Resend webhook, which is an endpoint not in the
  API spec plus a signing secret.
- Announcements fire no notification at all (see Needs Decision).
- `06:20` says "All pre-review steps done" goes to Project Lead **and Board**; the
  OpenSign webhook notifies the Lead only. Fix alongside item 3.
- Retries happen inside the request's `after()`, so a Resend outage longer than about
  1.5 seconds loses that email: a `Failed` row and a Board alert, but no later re-send.
- `Failed` rows written while no key is configured are never re-sent once a key exists.

### Needs Decision: durable retry (cron outbox) vs in-request delivery
**Flagged:** 2026-12-16. **Resolved 2026-12-16: Option A for now.** Delivery stays
in-request with in-process retries. No cron, no migration. The outbox is a later item;
the entry below is kept as its starting point.

**Superseded status:** open. **Not blocking**; delivery works without it.

The spec's "retry up to 3 times with exponential backoff" is met in-request. A durable
queue, where a Vercel cron sweeps undelivered rows, would survive real outages, but it
cannot be built without decisions this task may not make:
- `notifications.status` allows only `Sent | Failed | Bounced`. There is no `Pending`,
  so a sweeper cannot tell "not yet tried" from "done". The `DEFAULT 'Sent'` also means
  any row inserted without a status claims it was sent. A queue needs a migration
  adding `Pending`, plus an attempt counter and a last-attempt time. That is a data
  model change (`03_data_model.md` is final) and a production migration.
- The cron is a new route (not in the API spec), needs a `CRON_SECRET` env var, and a
  `vercel.json` `crons` entry. Hobby-tier crons run at most daily.
- **Option A, recommended for now:** keep in-request delivery. Zero schema change,
  already built. Cost: emails lost during outages longer than the retry window.
- **Option B:** an outbox. Amend `03` and the API spec, migrate the status CHECK, add
  the cron route and secret. Cost: schema plus ops work, and a daily cron on Hobby makes
  retries slow anyway.

### Needs Decision: announcement notifications
**Flagged:** 2026-12-16. **Resolved 2026-12-16: in-app only by default, plus a one-time
prompt asking whether to email.** The preference side is built (see "Notification
decisions applied" below). **Fan-out built in `6159621`** (see "Second round" below):
in-app rows for every member in bulk, Resend batch email and Slack DMs only to members
who opted in.

**Superseded status:** open.

`06:25` says every announcement notifies all members. Nothing does this today; the
Slack announcements webhook only syncs rows. Fanning one announcement out to about 500
members means about 500 in-app rows, up to 500 emails and 500 DMs from one webhook
invocation. Resend's API is rate-limited per account, so this needs batching or a
queue (see above). The announcement also already lives in Slack #announcements, so a
DM repeats it. Options: in-app only; in-app plus email digest; full fan-out behind a
queue.

## 2026-12-16 — Notification decisions applied

Gautham's decisions on the questions above, applied. **Pushed to the org repo
2026-12-17.** Migration 030 was applied 2026-12-22.

Decisions:
1. Retries stay in-request. No cron, no migration. Outbox is a later item.
2. Announcements are in-app only by default. Members are asked once whether they want
   announcement emails, and the answer is stored as a notification preference.
3. Every event gets an opt-out in the settings page. Nothing sends email or Slack
   without a setting the user can turn off. The in-app record is kept regardless.
4. Sender domain undecided. Read the sender from an env var, no hardcoded default.
5. OpenSign "ready for review" moves onto the delivery layer, with the Board added, but
   only together with the OpenSign event-gate fix. Not touched here.

### What changed

- `cb4dcb3` **Sender from `RESEND_FROM_ADDRESS` only** (`lib/resend.ts`). The
  `noreply@ethosdashboard.org` fallback is gone; `sendEmail` throws if the var is unset.
  New `isEmailConfigured()` needs both key and sender; `lib/notifications.ts` uses it, so
  a missing sender is treated like a missing key (Failed audit row, no Board alert per
  notification). `resend-parental-consent` returns its existing 502 in that case.
- `d6c3284` **Migration 030 (applied 2026-12-22), types, and the preferences API.**
  - `supabase/migrations/030_notification_preference_opt_outs.sql`: adds
    `general_email/slack` and `onboarding_step_email/slack` (default true),
    `announcement_email_prompted_at` (nullable), sets the announcement pair's defaults to
    false, and resets existing rows' announcement pair to false (see Needs Decision).
  - `types/notification-preferences.ts`: the new fields were optional until 030 ran. The
    `?` was removed 2026-12-22.
  - `PATCH /api/notification-preferences/me`: accepts the new toggles (refused with "That
    notification setting is not available yet" while their columns are missing); exempts
    Announcement from the both-off rule; stamps `announcement_email_prompted_at` on the
    first write of `announcement_email`; no longer returns the raw database error.
  - GET and PATCH now **create the row if missing**. It was only created by a
    fire-and-forget `void` upsert in approve, and Board or Lead accounts made by hand never
    pass through approval, so those users had no row and GET returned 404. Spec amended in
    `13_api_spec_part2.md` (PATCH logic), in the docs commit.
- `1852aee` **Delivery follows a toggle for every event** (`lib/notifications.ts`).
  - `General` and `Onboarding Step` map to the 030 columns. Until 030 is applied, the
    preference select fails with Postgres `42703` and those events are **in-app only**
    (fail closed). That error is not alerted, or every General event would raise a Board
    alert. Any other lookup error is alerted and also fails closed.
  - An event missing from the map is in-app only, so a new event type cannot start
    sending before it has a setting.
  - Announcement defaults off when the user has no preferences row.
  - **Slack no longer falls back to email.** Slack is not wired, so nobody has a
    `slack_user_id`, and the fallback meant turning email off never stopped email for any
    event: a direct conflict with decision 3. This departs from `06:8` (see Questions).
  - Parental Consent Reminder still goes to the guardian email only, outside the
    member's toggles. No `notify()` call site uses it today.
- `01058d5` **Notification settings on the account page**
  (`components/account/NotificationSettings.tsx`, `app/(dashboard)/account/page.tsx`).
  One row per event with Email and Slack toggles. A row renders only if both its columns
  exist, so Onboarding and Other updates appear after 030. Sends the Authorization header.
- `03ec1f7` **One-time announcement email prompt** on the home page
  (`components/account/AnnouncementEmailPrompt.tsx`). Shows while
  `announcement_email_prompted_at === null`; "Yes, email me" or "No thanks" PATCHes
  `announcement_email`, which stamps the prompted time. Strict `=== null`, so before 030
  (field absent) it never shows.
- Docs commit: this section, the two resolved Needs Decision entries above, and the
  `13_api_spec_part2.md` amendment.

OpenSign webhook: untouched, per decision 5.

### What was verified

- `node node_modules/typescript/lib/tsc.js --noEmit`: clean before each of the five code
  commits.
- `eslint` on every touched code file: clean.
- `git diff --stat` matched `git diff --ignore-cr-at-eol --stat` before each commit: no
  line-ending churn.
- CLAUDE.md auth grep over `app`, `lib`, `components`: zero hits. No authorization logic
  changed; the preferences route identifies the caller via `authenticate()` (DB-backed)
  and only ever reads or writes the caller's own row.
- Grep: `ethosdashboard.org` no longer appears in `app`, `lib` or `components`.
- Reasoned by hand through the delivery matrix: toggle on/off per channel; no row
  (defaults, announcement off); 030 unapplied for General (in-app only, no alert);
  email off + Slack on + no Slack id (in-app only, the deliberate change); guardian
  reminder (guardian email only).
- Reasoned through the PATCH route before and after 030: new-column keys refused
  before; both-off refused for every pair except Announcement; prompt stamp only when the
  column exists and is null.

**Not verified at runtime.** Nothing ran against the live database. In particular:
- That PostgREST reports a missing column in a `select` as code `42703` (expected, not
  observed). If it reports something else, General events still fail closed, but each
  would log one `system_logs` row until 030 is applied.
- The settings page and prompt have not been rendered in a browser.
- The create-on-read path has not run.

### What is still open

- ✅ Migration 030 applied 2026-12-22. Before it, General events were in-app only, and
  the Onboarding and Other updates rows and the prompt did not show.
- **Announcement fan-out not built.** The preference and prompt exist; nothing creates
  Announcement notifications yet. The Slack announcements webhook only syncs rows.
- Pre-approval applicants have no settings page (`/pending` redirect) and usually no
  preferences row, yet receive Application Received and Rejected with defaults on. Left
  as-is; see Questions.
- The `void` upsert of the preferences row in approve is still fire-and-forget. GET and
  PATCH now repair a missing row, so it no longer strands anyone.
- Durable retry, sender domain, and the OpenSign notice: deliberately later.

### Needs Decision: apply migration 030
**Flagged:** 2026-12-16. **Resolved 2026-12-16: approved**, including the reset of
existing rows (announcement settings start off until the member answers the card).
`03_data_model.md` amended in `4386c4d`. **Applied to production 2026-12-22** at 10:22 PM
CT by Gautham in the Supabase SQL editor ("Success. No rows returned"). See the
2026-12-22 section.

**Superseded instructions, third round, 2026-12-16:** Paste
`supabase/migrations/030_notification_preference_opt_outs.sql` whole. It is safe to
re-run: every `ADD COLUMN` is `IF NOT EXISTS`, and the reset skips anyone who has
answered the card. It ends with `NOTIFY pgrst, 'reload schema'` so the app sees the new
columns immediately. Afterwards: remove the `?` on the five new fields in
`types/notification-preferences.ts`, and check with
`SELECT general_email, announcement_email, announcement_email_prompted_at FROM notification_preferences LIMIT 5;`
(expect true, false, null).

**Superseded status:** open.

`030_notification_preference_opt_outs.sql` adds five fields to `notification_preferences`,
which `03_data_model.md` declares final. Applying it needs:
- An amendment to `03` for `general_email`, `general_slack`, `onboarding_step_email`,
  `onboarding_step_slack`, `announcement_email_prompted_at`, and the announcement defaults
  changing to false.
- A decision on the **reset**: it sets every existing row's announcement email and Slack
  to false. They were set by the old default, not by anyone's choice (there was no UI, and
  no announcement has ever notified anyone), but a choice made through the API directly
  would be lost. The alternative is to leave existing rows as they are, so current members
  would be opted in to announcement email until they answer the prompt.
- After applying: remove the `?` on the five fields in `types/notification-preferences.ts`.

### Needs Decision: sending domain
**Flagged:** 2026-12-16. **Domain decided 2026-12-16: `ethossustainability.org`**, set
through `RESEND_FROM_ADDRESS` (set in Vercel, Production and Preview, as of 2026-12-22).
**Still open, for whoever manages that domain's DNS:**
add the DNS records Resend gives for the domain and verify it in Resend. Until it is
verified, Resend rejects every send. **Address decided 2026-12-16:**
`Ethos Sustainability <notifications@ethossustainability.org>` as the value of `RESEND_FROM_ADDRESS`. Nothing in code names it; it
lives only in the env var.

**Superseded status:** open. **Blocks** all email.

Resend sends only from a domain verified in the account through DNS records, so this
needs a domain Ethos owns and controls DNS for. `ethosdashboard.vercel.app` cannot be
used. Once chosen: verify it in Resend, then set `RESEND_FROM_ADDRESS` (now decided:
`Ethos Sustainability <notifications@ethossustainability.org>`) and `RESEND_API_KEY` in Vercel. There is no fallback
sender in code; until the var is set every email is a `Failed` audit row.

## 2026-12-16 — Notification decisions, second round

Gautham's answers to the first round's questions, applied. **Pushed to the org
repo 2026-12-17.** Migration 030 was applied 2026-12-22 (see its Needs Decision entry).

Decisions:
1. Apply 030 and amend `03`. Existing members' announcement settings start off until
   they answer the card.
2. Email off with no Slack connected means in-app only. Keep email and Slack as a
   recommended opt-in: the in-app prompt recommends turning on both.
3. Drop "email and Slack cannot both be off".
4. Keep Application Received and Rejected emails on for applicants who are not yet
   approved. No code change: that is already what happens (no preferences row, column
   defaults on).
5. Build the announcement sending step.
6. Sending domain `ethossustainability.org`, through `RESEND_FROM_ADDRESS`. DNS
   verification in Resend is a later step for whoever manages it.

### What changed

- `cb36e51` **Both-off rule dropped.** `PATCH /api/notification-preferences/me` no longer
  validates pairs; its field list is flat. Removed from `03`, `06`, and the API spec
  (`13_api_spec_part2.md`), whose error list now names the validation errors the route
  really returns. `06` and `03` also amended for the removed Slack-to-email fallback.
  `AGENTS.md` line on the rule updated too; that file is gitignored, so that change is
  local only and not in the commit.
- `4386c4d` **`03_data_model.md` amended for 030**: the five new fields, announcement
  defaults now false, create-on-read, and the guardian-only Parental Consent Reminder.
  Migration header records the approval and how to apply it.
- `9940872` **Recommend both channels.** The one-time card now offers "Turn on email and
  Slack (recommended)", "Email only" and "No thanks"; all three write
  `announcement_email`, so the prompted stamp still lands. The settings page says
  keeping both on is recommended. Interpretation: "the in-app prompt" is the one-time
  announcement card, the only prompt there is. See Questions.
- `893cd67` **Helpers.** `sendEmailBatch` in `lib/resend.ts`: `POST /emails/batch`, up to
  100 per call, with an `Idempotency-Key` per batch. Checked against Resend's docs on
  2026-12-16: endpoint, top-level array body with the single-send fields, 100 per call,
  `Idempotency-Key` header (24h expiry), default rate limit 10 requests/second per team
  with 429 on excess. Not documented: whether a batch can partly succeed, so any non-2xx
  fails the whole batch. `slackTextToPlain` in `lib/slack.ts` turns Slack markup into
  plain text for email and the inbox.
- `6159621` **Announcement fan-out.** `notifyAnnouncement` in `lib/notifications.ts`,
  called from `app/api/webhooks/slack/announcements/route.ts` inside `after()`:
  - Members = `users.onboarding_complete = true` (approved and unlocked, plus Board and
    Lead accounts). Paged 1000 at a time.
  - One in-app row each, bulk inserted 500 at a time, always.
  - Opt-ins read with `announcement_email OR announcement_slack`, selecting
    `announcement_email_prompted_at` too. **Before 030 that column is missing, the read
    fails with 42703, and nothing goes out of the app.** This matters: without 030,
    every existing row still has the old `announcement_email = true` default.
  - Email: Resend batch of 100, 3 attempts per batch with backoff, Failed audit rows
    and one Board alert per failed batch. Unconfigured Resend gives Failed rows, no alert.
  - Slack: one DM at a time to members with `announcement_slack` on and a
    `slack_user_id`. The content is passed through as Slack mrkdwn. One summary Board
    alert if any fail.
  - The webhook now inserts with `.select()` and notifies only when a row came back, so
    a retried Slack event cannot notify twice (`slack_message_id` is UNIQUE). It notifies
    only for top-level posts: no subtype or `bot_message`, and not a thread reply.

### What was verified

- `tsc --noEmit` clean before each of the five commits; `eslint` clean on every touched
  file except one existing warning (`lib/slack.ts:118`, unused catch binding, not mine).
- `git diff --stat` matched `--ignore-cr-at-eol`: no line-ending churn.
- CLAUDE.md auth grep: zero hits (re-run below).
- `slackTextToPlain`: compiled from the source file and driven against 5 inputs (links
  with and without labels, user/channel/group mentions, `<!channel>`, entities including
  a double-escaped one), 5/5 pass. One fix came out of it: group mentions lost their
  label. The drive script was not committed (no test runner).
- Resend batch API shape checked against the docs, as listed above.
- Reasoned through the fan-out: 030 unapplied (in-app only, no alert); member with no
  preferences row (not fetched, so in-app only); email on, no address (skipped); Slack
  on, no Slack id (skipped, no fallback); Slack retry of the same event (no second
  notify); thread reply or `channel_join` (synced, not notified).

**Not verified at runtime.** Nothing ran against the database, Resend, or Slack. In
particular: the batch call itself, Resend's idempotency behaviour, the `.or()` filter
and `.range()` paging, `after()` finishing a 500-member fan-out inside Vercel's function
time limit, and the PostgREST 42703 code for a missing selected column.

### What is still open

- ✅ Migration 030 applied and the `?` removed from the five fields, 2026-12-22.
- `RESEND_FROM_ADDRESS` is set in Vercel as of 2026-12-22. **The domain is still not
  verified in Resend.** Value decided in the third round: `Ethos Sustainability <notifications@ethossustainability.org>`.
- ~~Pre-existing: the announcements sync stores thread replies and channel notices.~~
  Fixed in `26ecf3a` (third round).
- Slack DMs go one at a time. Harmless while Slack is not wired; at 500 opted-in members
  that would be slow and could run into Slack rate limits. Revisit when Slack OAuth lands.
- The Resend default limit is 10 requests/second per team. Batches go one after another,
  so one announcement stays well under it; announcement batches and single sends from
  other routes share it.

## 2026-12-16 — Notification decisions, third round

Gautham's answers to the second round. **Pushed to the org repo 2026-12-17.**

Decisions:
1. Sender: `Ethos Sustainability <notifications@ethossustainability.org>`, as the value of
   `RESEND_FROM_ADDRESS`. Recorded in docs; there is no `.env.example` in the repo, and
   one was not created.
2. Migration 030: Gautham runs it in the Supabase SQL editor himself.
3. The announcement card is the only prompt. No per-event prompt.
4. Announcements go to everyone with `onboarding_complete = true`, Board and Leads
   included, unapproved applicants excluded. Already how `6159621` works; no change.
5. The announcements sync skips thread replies and channel join notices.

### What changed

- `26ecf3a` **Sync filter** (`app/api/webhooks/slack/announcements/route.ts`). The
  top-level-post check now runs first, before any read or write, so non-announcements are
  neither stored nor notified. Allowed: no subtype, `bot_message`, and `file_share`. That
  last one was a call made here, not in the decision: an announcement posted with an
  image has subtype `file_share`, and leaving it out would drop real announcements.
  Everything else (`channel_join`, `channel_leave`, `channel_topic`, `pinned_item`,
  edits, deletes) and every thread reply, including `thread_broadcast`, is skipped.
  Rows synced before this are untouched.
- `809c604` **030 reloads the PostgREST schema cache** at the end (`NOTIFY pgrst`).
- Docs commit: the sender value in every place docs name it, the stale "domain
  undecided" comment in `lib/resend.ts`, the 030 entry, and this section.

### What was verified

- `tsc --noEmit` clean before each commit; `eslint` clean on the webhook.
- The filter, compiled from the route source, driven against nine events: plain post,
  bot post, post with image, thread parent (all stored), thread reply, reply sent to
  channel, join, topic change, edit (all skipped). 9/9.
- Migration 030 re-read in full: idempotent as described above.

**Not verified at runtime:** no Slack event has been sent to the webhook, and 030 has
not run.

### What is still open

- ✅ 030 applied and the `?` removed, 2026-12-22.
- `ethossustainability.org` verified in Resend through DNS by whoever manages it.
  (`RESEND_FROM_ADDRESS` is set in Vercel as of 2026-12-22.)
- Any join notices or thread replies already stored stay on the Announcements page until
  the cleanup below is run.

---

## 2026-12-17 — Announcements cleanup SQL (not run)

Answers relayed from Gautham's session on 2026-12-17: keep `file_share` (image or file
posts) as announcements, as built, so no code change; and write a one-off cleanup for the
replies and notices stored before `26ecf3a`, previewed first, not run.

### What changed

- `supabase/cleanup/2026-12-17_announcements_replies_and_notices.sql` (new; a new
  `supabase/cleanup/` folder, deliberately outside `migrations/` and unnumbered). Steps:
  1. SELECT preview of channel notices, matched by Slack's fixed notice text
     (`<@U…> has joined the channel`, left, topic/purpose set, renamed, pinned, archived).
  2. SELECT of every row, to pick out thread replies by eye.
  3. DELETE of the step 1 rows, same pattern, commented out.
  4. DELETE by `announcement_id` list for the replies chosen in step 2, commented out.
  Pasting the whole file runs only the two SELECTs.

### What was verified

- Read `014_announcements.sql`, `027`, `029`: no table has a foreign key to
  `announcements`, so the deletes cascade nowhere.
- Not run against any database; the regex was not tested against real rows.

### What is still open

- Thread replies cannot be found automatically: the table never stored `thread_ts` or the
  subtype. Step 2 is a manual review. Finding them exactly would need Slack's
  `conversations.history` for the channel (replies are absent from it), which is not
  wired.
- Gautham runs the file himself, then the item drops off.

---

## 2026-12-17 — OpenSign corrections and event gate

**Pushed to the org repo 2026-12-17.** This was Next priorities item 3.

### What changed

- `bd2f728` **`lib/opensign.ts` and `app/api/webhooks/opensign/route.ts`**, one commit,
  because the event gate had to land with the header and id fixes.
  - Client: `POST https://app.opensignlabs.com/api/v1.2/createdocument/{template_id}`
    with `x-api-token`. Was `api.opensignlabs.com/v1/documents/send` with
    `Authorization: Bearer`.
  - **Request body unchanged and marked TODO** in the code. The signer field names
    could not be confirmed from OpenSign's docs, so the old `{ template_id, signers: [{
    email, name }] }` shape is still sent. Needs one curl against
    `https://sandbox.opensignlabs.com/api/v1.2/createdocument/{template_id}` once an API
    token exists, and then the body and the response id field fixed to match.
  - Webhook reads `x-webhook-signature` (was `x-opensign-signature`). HMAC scheme
    unchanged.
  - Both id extractors in the webhook check `objectId` first, then the old keys.
  - **Event gate.** `payload.event` is read (trimmed, lowercased) before any lookup or
    write. `signed` and `completed` are signature events. `created`, `viewed`, a missing
    event and any unknown event return `{received: true}` and write nothing. `declined`
    sets `waiver_status` or `parental_consent_status` to `Not Started`; it never sets
    Signed, and leaves `completed_at`, the signed-at time and the doc id alone.
  - **Signed is written at most once.** OpenSign sends both `signed` and `completed`
    for one document. Each Signed update now matches only a row not already Signed and
    selects the row back; the follow-up work (auto-sending consent after the waiver,
    unlock, reviewer notice) runs only when a row came back. Without this, the pair
    would have sent the guardian two consent documents (the second overwriting
    `parental_consent_doc_id`, so signing the first would match nothing) and notified
    reviewers twice. This was not in the task list; it came out of the gate.
  - Ready-for-review notice: `notify()` instead of a direct `notifications` insert.
    Each Lead with a pending application from the volunteer gets one per project, as
    before. **The Board is now added**, per decision 5 of 2026-12-16 and `06:20`, one
    notice each naming the projects, skipped for a Board member who already got a Lead
    notice. Event type `Onboarding Step`.

### What was verified

- `node node_modules/typescript/lib/tsc.js --noEmit`: clean before the commit.
- `eslint` on both files: 0 errors. One warning, the existing unused `catch (e)` in
  `verifyOpenSignWebhook`, not touched.
- `git diff --stat` matched `--ignore-cr-at-eol`: no line-ending churn.
- CLAUDE.md auth grep over `app`, `lib`, `components`: zero hits.
- Grep: the webhook no longer inserts into `notifications`. The only direct insert left
  outside `lib/notifications.ts` is `resend-parental-consent` (deliberate, see
  2026-12-16).
- **The real route handler, transpiled from source, driven with a stubbed database and
  stubbed OpenSign/notify: 26 checks, all passing.** `created`, `viewed`, `VIEWED`, no
  event and an unknown event each return 200 and write nothing (no status change, no
  `completed_at`, no unlock, no notice). The old header and a bad signature return 400
  with no writes. `signed`, `completed` and `Completed` on the consent doc set Signed and
  `completed_at`, unlock once, and notify the Lead once and the other Board member once.
  `signed` then `completed` notifies and unlocks once. `declined` on consent sets Not
  Started and leaves `completed_at`; on the waiver it sets Not Started and sends no
  consent. Waiver `signed` + `completed` sends consent exactly once. Consent signed with
  orientation unfinished sets Signed without `completed_at` or a notice. `data.objectId`
  is found. An unknown doc id writes nothing. The script lives outside the repo (no test
  runner), as before.

**Not verified at runtime.** No request has gone to OpenSign or the live database.
In particular:
- The race between `signed` and `completed` arriving together. The stub ran them through
  `Promise.all`, but its update is effectively atomic, so that only shows the logic. The
  real guarantee is Postgres re-checking `waiver_status <> 'Signed'` after the first
  UPDATE commits (READ COMMITTED), which is standard behaviour but not observed here.
- That OpenSign's payload has `event` at the top level with these lowercase values, and
  `objectId` where the extractor looks. Confirmed from the docs on 2026-10-12, never from
  a real delivery.

### What is still open

- **The createdocument request body** (TODO above). One sandbox curl with a token.
- **The send routes' response extractors.** `app/api/onboarding/send-waiver/route.ts`
  and `send-parental-consent/route.ts` have their own copies of the response extractor,
  still without `objectId`. They were out of this task's scope and the response shape
  is unconfirmed. If createdocument returns `objectId`, both routes will return 502 "did
  not include a document ID" until it is added. Fix together with the body.
- **Leads and Board still get no email for this notice until the sending domain is
  verified in Resend.** The other blocker, migration 030 (`onboarding_step_email`), was
  applied 2026-12-22.
- `declined` on a document already Signed would also reset it to Not Started, with
  `completed_at` left set. OpenSign is not expected to send that, and resetting fails
  safe, but it is not specifically guarded.
- OpenSign templates still do not exist, so none of this flow can run end to end yet.

---

## 2026-12-17 — Privacy Policy and Terms routes (placeholder content)

**Pushed to the org repo 2026-12-17.** This was Next priorities item 4.

### What changed

- `1771230`
  - `app/(legal)/layout.tsx`: shared layout. Espresso header with the logo linking to
    `/`, cream body, `max-w-3xl` column, footer nav to both pages. Palette from `@theme`
    only. **Public by design**: no auth check in the layout, and middleware makes no
    authorization decisions, so guardians and signed-out visitors can read them.
  - `app/(legal)/privacy/page.tsx` and `app/(legal)/terms/page.tsx`: page titles only,
    rendering `components/legal/LegalPlaceholder.tsx`.
  - `LegalPlaceholder`: a dashed peach box headed "Placeholder: content pending
    review", saying the text has not been published, will be reviewed by a qualified
    person, and that nothing on the page should be relied on. **No policy text was
    written**, on purpose. The component's comment says not to replace it with drafted
    text without qualified review.
  - Links: login page (below "New to Ethos?") and the "Parental consent" step of
    `OnboardingChecklist.tsx` ("How we handle your guardian's details: Privacy Policy ·
    Terms of Service"), via a new optional `detail` field on checklist steps.
  - Wording choices made here, easy to change: the second page is titled "Terms of
    Service"; the links are plain links. No "by signing in you agree" line was added,
    because that sentence is itself a legal statement.

### What was verified

- `tsc --noEmit` clean before the commit; `eslint` clean on every touched file.
- **Rendered in headless Chrome** (local Chrome driven over the DevTools protocol, dev
  server against this checkout), measuring `scrollWidth` and listing every element whose
  right edge passes the viewport:
  - `/privacy` and `/terms` at 375px: scrollWidth 375, no overflowing elements. `/privacy`
    at 1280px: 1280, none. Screenshot checked by eye: header, title, placeholder box,
    footer links all legible.
  - `/login` at 375px: links render. (The page itself overflows; see below.)
  - The checklist was rendered at 375px through a temporary route with a fixture
    onboarding row (waiver signed, consent sent), since `/pending` needs a signed-in
    applicant. The route was deleted before the commit. The links sit under step 5 and
    fit, beside the Send reminder button.

### What is still open

- **The policy text itself.** Needs a qualified human. COPPA-adjacent: members are 14 to
  17, and the platform holds names, emails, guardian emails and signed consent documents.
- The application form's guardian section (`ApplicationForm.tsx`, where guardian
  details are actually entered) has no link to the Privacy Policy. Not asked for here;
  probably worth one.
- The login page does not fit a phone: `app/(auth)/layout.tsx` is a fixed
  `grid-cols-[2fr_3fr]` with no breakpoint, so at 375px the form column is 202px and the
  page scrolls sideways to 404px. Pre-existing; picked up in the responsive pass.

---

## 2026-12-17 — Responsive pass on the pages

**Pushed to the org repo 2026-12-23**, and on the personal fork's `main` as of 2026-12-27
(the fork is at `0e23997`). The Vercel build was not checked. This was Next priorities item 5.
`FullSidebarLayout.tsx` was not touched.

### What changed

`8f7289a`, seven files. Everything below `sm` or `md` stacks; at `md` and up the layout
is unchanged except the Training policy rows.
- `components/files/FileCard.tsx`: the card is a grid item with `min-width: auto`, so
  its `truncate` title's full width stretched the card to 530px on a 375px screen.
  `min-w-0` on the card, and the chip row wraps.
- `components/fundraising/ContactCard.tsx`: a long email could not wrap and the Edit
  and Delete buttons were pushed off-screen. Below `sm` the buttons sit under the
  details; `min-w-0` and `break-words` on the details.
- `components/work/TaskListView.tsx` (My Work) and
  `components/project-detail/ProjectTaskListView.tsx` (project Tasks tab): title,
  project chip, status and a fixed `w-24` date shared one row, leaving the title about
  15px wide with the chip drawn over it. Below `sm` the title gets its own line and the
  details wrap beneath it.
- `components/training/PolicyDocumentList.tsx`: the status pill plus "Mark as reviewed"
  took the whole row and the document title rendered at **zero width**, so a member could
  not see which policy they were acknowledging. Stacked below `lg` (not `sm`): at 768 the
  sidebar leaves about 464px and the title still truncated to 143px.
- `components/ui/ProgressSteps.tsx`: the wizard step labels ran into each other
  ("ApplicationSettings"). `max-w-full` so their `truncate` actually applies.
- `app/(auth)/layout.tsx`: the login page's `grid-cols-[2fr_3fr]` had no breakpoint, so at
  375px the form got 202px and the page scrolled sideways to 404px. Stacks below `md`,
  with a short brand band above the form. Not strictly a dashboard page, but it is the
  first page every phone user sees.

### What was verified, and how

**Method.** Real rendered pages: `next dev` from this checkout, driven by headless
Chrome over the DevTools protocol, viewport emulated. Signing in against production
would have meant impersonating a real account and screenshotting minors' data, so
instead the dev server pointed at a **local fake of Supabase auth and PostgREST**. It
builds rows from each request's `select=` list, typed from the column types, CHECK
enums and foreign keys in `supabase/migrations`, and serves a session cookie for a
chosen role. So every page ran its real server component, API routes and client code.
The fixtures are deliberately long: names like "Riverbank Restoration and Native
Pollinator Garden Initiative", a 56-character email.

For each page it measured `documentElement.scrollWidth`, every element past the right
edge, and **every container whose content is wider than its box**. The third check
matters: `<main>` in `FullSidebarLayout` is `overflow-y-auto`, which makes its
`overflow-x` compute to `auto`, so overflow inside it never widens the document. A first
pass using only the first two checks reported every page clean, and that was wrong.
Every screenshot was also looked at by eye.

**Pages and widths:**

| Pages | Role | Widths |
|---|---|---|
| All 23 dashboard pages: home, account, announcements, badges, board, board/overview, board/budget, board/flags, board/logs, board/roles, directory, directory/[user_id], files, fundraising, lead-projects, my-projects, new-project, open-calls, projects/[id], projects/[id]/edit, projects/[id]/applications, training, work, plus the project Tasks tab (clicked open) | Board | 375 before and after the fix; all screenshots viewed |
| Same 23 | Member, Project Lead | 375 after the fix (pages a role cannot reach redirect to /home, as designed) |
| files, fundraising, training, work, new-project, login, home, board/overview, project Tasks tab | Board | 768 and 1280 after the fix |
| login | none | 375, 768, 1280 |

After the fix: `scrollWidth` equals the viewport on every page at every width, nothing
past the edge, and the only wide container is the Chapter Breakdown table on
board/overview, which already sits in its own `overflow-x-auto` (760px). The remaining
flagged elements are deliberate `truncate` text and long values inside inputs.
`tsc --noEmit` and `eslint` clean on all seven files; `git diff --stat` matched
`--ignore-cr-at-eol`.

**Fixture artifacts, not defects:**
- The Project history chip on `directory/[user_id]` looked broken, but it shows
  `type_name` (Event, Campaign, Program, HQ). The fake filled it with a long project
  name. Left alone.
- React duplicate-key warnings on /work: the fake reuses row ids across lists.

### What is still open

- **Not checked on a real phone or a real account.** The fake's data has the right
  shape, but it is not production data, and Safari on iOS was not used (headless
  Chrome only). A short click-through on a phone as Member is still worth doing.
- ✅ Checked 2026-12-30. Member and Lead could not open `projects/[id]`: the fixture project is not visible to
  them, so they redirect. That page was checked as Board only, and its Member-only
  pieces (the Flag button, for example) were not rendered.
- ✅ Checked 2026-12-30. Not opened in this pass: modals and sheets (Add File, Add Donation, task detail, confirm dialogs),
  the Kanban views, the Files and Updates tabs on a project, and every `(onboarding)`
  page apart from the checklist checked in the legal task.
- Narrow but readable, left as-is: home "My tasks" rows wrap three words to a line at
  375; the "Application level" tooltip in the wizard is still hover-only (noted
  2026-10-17).
- The fake-backend harness lives outside the repo (no test runner), like earlier drive
  scripts. Committing it would make this pass repeatable; that is a decision for later.

---

## 2026-12-22 — Migration 030 applied, Resend variables set

### What changed

- **Migration 030 applied to production** by Gautham in the Supabase SQL editor at
  10:22 PM CT ("Success. No rows returned").
- **`RESEND_API_KEY` and `RESEND_FROM_ADDRESS` set in Vercel**, Production and Preview.
- `types/notification-preferences.ts`: `?` removed from the five 030 fields, and the
  "not applied" comments updated.
- This file: stale "not pushed" and "`@dnd-kit` not installed" notes corrected. The
  notification, OpenSign and legal work went to the org repo on 2026-12-17.

### What was verified

- `node node_modules/typescript/lib/tsc.js --noEmit`: clean.
- The push state, from `git log origin/main` and its reflog. The personal fork's `main`
  was at the same commit (`b250730`), from `git ls-remote`. The Vercel build itself was
  not checked.
- 030 and the Vercel variables are as reported by Gautham, not queried from here.

### What is still open

- **DNS verification of `ethossustainability.org` in Resend.** Until it is done Resend
  rejects every send. With both variables set, `isEmailConfigured()` is true in any
  deployment that has them, so each failed send is now retried and raises a Board
  `system_logs` alert. The quiet path for unconfigured email no longer applies.
- Vercel applies changed variables only to new deployments, so a deployment built before
  they were set does not have them.

---

## 2026-12-27 — Kanban drag-and-drop, My Work own tasks only

### What changed

- `0aa9efb` **`GET /api/tasks`** (`app/api/tasks/route.ts`). When the caller asks for their own
  tasks (`assigned_to` is themselves, no `project_id`), the scope is now their approved
  applications on projects that are not closed, for every role. Before, a Lead got only
  tasks on projects they created, so work assigned on another Lead's project was missing.
  Home's "My tasks" uses the same call and changes with it.
- `d0932bc` **Boards and My Work.**
  - `components/ui/TaskBoard.tsx` (new): columns, dragging and saving, shared by
    `TaskKanbanView` and `ProjectTaskKanbanView`. Saves through `PATCH /api/tasks/:task_id`.
    The card moves at once and goes back with a message if the save fails. Mouse, touch
    (press and hold, so swiping still scrolls) and keyboard (Space, arrows, Space).
  - `lib/task-permissions.ts` (new): which drags the boards offer. It mirrors the PATCH
    route, which was already correct, is unchanged, and is still what enforces the rules.
    Members move only their own tasks, never out of or into Awaiting Input. Leads on
    projects they created, and Board, move anything.
  - `app/(dashboard)/work/page.tsx`: fetches only the user's own tasks. It used to load
    every task on every project in the applications list, which for Board was org-wide.
    A failed load now shows a message instead of "Loading..." forever.
  - `ProjectTasksTab` no longer keeps its own copy of the tasks; `ProjectDetailShell` owns
    them. The copy lost status changes when switching tabs and hid new tasks until then.

### What was verified

- `tsc --noEmit` and `eslint` on every touched file: clean. CLAUDE.md auth grep: zero hits.
- **Run in a browser** (`next dev` against a local fake Supabase, no production data; the
  fake lives outside the repo):
  - The own-task list as Member, Lead and Board: only their own tasks, closed project left
    out, the Lead's task on another Lead's project included.
  - Eight PATCH cases through the real route, all as specified in `13`.
  - My Work as Member: mouse drag saves; a drag to Awaiting Input, a drag of a blocked task
    and a drop outside the board change nothing; keyboard drag reopens a completed task;
    at 375px no sideways scroll, a swipe does not pick a card up, press and hold does.
  - Project board as Lead: moves others' tasks and unblocks Awaiting Input; the move
    survives a tab switch; a refused save puts the card back and shows the message; a click
    still opens the sheet and a drag does not. As Member: only own cards are draggable.

### What is still open

- Not run against the live database. The new closed-project filter uses the same embedded
  syntax as the approve route, which has not been observed there either.
- Touch was tested with simulated events, not on a real phone.

---

## 2026-12-27 — Check command, Show closed, refetch on focus

Gautham's answers to the kanban questions, applied.

### What changed

- `cb51124` **`node scripts/check.mjs`** (also `npm run check`): `next typegen`, then the
  typecheck and ESLint on the whole repo side by side. Runs from `node_modules` directly, so
  it needs no npm. Lint warnings do not fail it; errors do.
  - Whole-repo lint was already failing on three `any`s in `types/supabase-ssr.d.ts`. The
    shim now returns the real `SupabaseClient` type, so Supabase calls in components and
    pages are type-checked instead of `any`. That exposed one bad cast, in
    `open-calls/page.tsx`, now `.returns<ApplicationRow[]>()`. No runtime change.
- `0ae3517` **Show closed and refetch.**
  - `GET /api/tasks` takes `closed=true`: the caller's own tasks on closed projects only.
    Any other use of `closed` is a 400. Spec amended in `13_api_spec_part2.md`, and `07`.
  - My Work has a "Show closed" toggle, off by default, which adds a read-only "Closed
    projects" list under either view. The remaining count leaves those tasks out.
  - `lib/use-refetch-on-focus.ts`: My Work and the project Tasks tab reload their tasks when
    the user returns. A reload that overlaps a card move is dropped, so it cannot undo the
    move. A failed reload keeps what is on screen.

### What was verified

- `node scripts/check.mjs`: passes, with 23 existing lint warnings and 0 errors.
- In a browser against the local fake Supabase: nine `GET /api/tasks` cases for the filter
  and its refusals; the toggle at 1400 and 375px; a change made elsewhere appears after
  focus on both pages; one reload when both focus events fire; tasks stay on screen when the
  reload fails; a card dragged during a slow reload stays where it was dropped.

### What is still open

- Not run against the live database.
- ✅ Closed-project task statuses are now enforced by the API; see the next section.

---

## 2026-12-27 — Closed-project tasks frozen, check recorded

Gautham's answers to the last two questions, applied.

### What changed

- `PATCH /api/tasks/:task_id` returns 409 `CONFLICT` for a status change on a closed
  project's task, for every role, after the permission check. Spec amended. Other fields
  (title, assignee and so on) are not covered and can still be edited by Board and the Lead.
- The project Tasks tab is read-only for status on a closed project (only Board can open
  one): no drags, and the task sheet shows the status as text.
- `CLAUDE.md`: run `node scripts/check.mjs` before every commit.

### What was verified

- `node scripts/check.mjs` passes.
- Through the real route against the local fake Supabase: Member, Lead and Board each get
  409 on the closed project's task; someone else's task is still 403; an open project's
  task still updates; a title edit by Board on the closed one still works.
- In a browser as Board on the closed project: no card is draggable and the sheet has no
  status dropdown.

### What is still open

- Not run against the live database.

---

## 2026-12-28 — OpenSign sandbox switch

### What changed

- `lib/opensign.ts`: `OPENSIGN_ENV=sandbox` uses `https://sandbox.opensignlabs.com/api/v1.2`.
  Unset, empty or `live` stays live. Any other value throws before a request is made.
- `.env.example` (new, names only, allowed through `.gitignore`), `04_infrastructure.md`
  ("OpenSign sandbox", with the test call) and `12_security.md`.
- The request body was **not** changed. The TODO now records OpenSign's published schema,
  which was read out of the docs site's JS bundle: `signers[].role`, no body `template_id`,
  optional `send_email: false`, and a response of `objectId`, `signurl`, `message`.

### What was verified

- `node scripts/check.mjs` passes. CLAUDE.md auth grep: zero hits.
- The real module, transpiled and run with a stubbed `fetch`: unset, empty, `live`,
  `sandbox` and ` Sandbox ` each hit the right URL; `sandbx` throws with no request.
- The sandbox URL is from OpenSign's v1.2 docs. **No request was sent to OpenSign.**

### What is still open

- Gautham adds `OPENSIGN_ENV=sandbox` in Vercel and redeploys (`OPENSIGN_API_KEY` is
  already saved, per Gautham), then makes the one sandbox call.
- After that call: add `role` to the body, drop `template_id`, and add `objectId` to the
  extractors in `send-waiver` and `send-parental-consent`. As published, today's body would
  get a 400. OpenSign's errors are in `error`, but `sendDocument` reads `message`.
- Remove `OPENSIGN_ENV` and swap in the live token and template ids before real members sign.

---

## 2026-12-29 — OpenSign send fixes

Supersedes the request-body and extractor items left open on 2026-12-28.

### What changed

- `lib/opensign.ts`: the createdocument body is now `{ signers: [{ role, email, name }] }`,
  with role `Volunteer` for the waiver and `Guardian` for consent. The body `template_id`,
  which is not in OpenSign's schema, is gone. `sendDocument` returns the `objectId` itself,
  so the three copies of the response extractor (both send routes and the webhook) are gone.
- A failed send writes a `Document Send Failed` row to `system_logs` with the HTTP status and
  OpenSign's `error` text, and the send routes' 502 message includes that text. A missing key
  or a network failure is detailed in the log only. The webhook's consent send logs the same
  way and still fails the delivery, as before. A 200 with no document id now also fails it.
- `tests/opensign.test.mjs`, run by `scripts/check.mjs`. Node's own test runner, no packages.

### What was verified

- The schema was read from OpenSign's published v1.2 page "Create Document from Template".
- `node scripts/check.mjs` passes, including the mocked tests through both send routes and
  the webhook. CLAUDE.md auth grep: zero hits.
- **No request was sent to OpenSign**, and nothing ran against the live database.

### What is still open

- One sandbox call once the templates exist, to confirm: the role names match the templates;
  the reply has a top-level `objectId`, and webhooks carry the same id; a refusal really
  comes back as `{ "error": "..." }`; and OpenSign emails the signer (the app leaves
  `send_email` to the template).
- ✅ The waiver was never sent, and a failed consent send had no retry. Both built the same
  day; see the next section.

---

## 2026-12-29 — Automatic waiver send, Board consent resend

Gautham approved both on 2026-12-29.

### What changed

- `PATCH /api/onboarding/orientation-progress` sends the waiver when all four chapters are
  complete and the waiver is Not Started. A failed send is logged as `Waiver Send Failed` and
  does not fail the request; marking a chapter complete again retries it.
- New Board-only `POST /api/system-logs/:log_id/resend-consent`, and a "Resend consent" button
  on unresolved `Parental Consent Send Failed` logs. It needs a signed waiver and consent Not
  Started, and resolves the log once sent. Spec and chunk 5 doc updated.
- `lib/onboarding-documents.ts` holds both sends. Each claims the row (Not Started to Sent)
  before calling OpenSign, so simultaneous requests send one email, and undoes it on failure.
- `lib/opensign.ts`: separate log types for waiver and consent, and a 15-second timeout.

### What was verified

- `node scripts/check.mjs` passes, with mocked tests for both flows: double submit, retry
  after failure, each role, and each refused state. CLAUDE.md auth grep: zero hits.
- In a browser at desktop and 375px, on a temporary page with made-up logs: the button shows
  only on the consent log, and a signed-out click gets the route's 401 shown on the card.
  A signed-in Board click has only been tested through the mocked route.
- **No request was sent to OpenSign**, and nothing ran against the live database.

### What is still open

- The sandbox call in the section above. Hold the fork sync until it works: with no templates
  configured, every member who finishes orientation adds a `Waiver Send Failed` log.
- The Training page uses the same route, so a member who was set up by hand with no waiver
  gets one if they mark a chapter again with all four complete.
- If a send times out after OpenSign accepted it, a retry emails a second document. Only the
  newer one is tracked.

---

## 2026-12-30 — Responsive pass, remaining views

**Hold the fork sync at `88ae809` or earlier.** Commit `71316d5` (automatic waiver send) must
not reach the fork until the OpenSign templates exist. The two commits below sit on top of
it, so syncing `main` to get them would bring it along.

Finished what the 2026-12-17 pass left: dialogs and sheets, both kanban boards, the
onboarding pages, and `projects/[id]` as Member and Lead. Layout and CSS only.

### What changed

Project views and sheets (`c3514ea`):
- `app/globals.css`: `break-words` on `body`, so a pasted link wraps instead of pushing the
  page sideways. Before, the Updates tab was 565px wide at 375, and a task titled with a
  link made its sheet 1004px wide at both widths.
- `TaskBoard.tsx`: kanban columns can shrink. They were 584px wide in a 311px space at 375,
  and a long title spilled into the next column at 1280.
- `ProjectHeader.tsx`: tabs stay on one line at 375; the Tasks count dropped under its label.
- `TaskDetailSheet.tsx`, `ChangeRoleSheet.tsx`: room at the bottom of the sheet for the open
  status and role lists, which were cut off (74px and 30px).
- `AwardBadgeSheet.tsx`: the radio dot no longer squashes. `ProjectUpdatesTab.tsx`: the date
  keeps its width beside a long name.

Onboarding (`ca32a44`), all at phone width:
- Checklist buttons sit under their label; "Connect Slack account" had 51px. Orientation
  buttons are full width. Application step labels no longer overlap. Side padding is smaller.
- `StatusDot.tsx` no longer shrinks.

### What was verified

- `node scripts/check.mjs` passes.
- Headless Chrome against a local fake Supabase with made-up data, at 375 and 1280: 100 views
  per width, covering each view as every one of Board, Lead and Member that can open it, plus
  the pre-approval states for onboarding. Same three measurements as 2026-12-17, plus clipped
  lists and squeezed text. Before the fix it reported the defects above; after it, none.
- The changed views, and a sample of the rest, were also looked at by eye.

### What is still open

- Not checked: a real phone, Safari on iOS, touch dragging on a device, or a real account.
- Noticed, not done: the "X" close buttons in sheets are small touch targets; "Export CSV" on
  Fundraising wraps to two lines at 375.

---

## 2026-12-31 — Slack connect and the Slack gate

**Hold the fork sync until Slack is set up** (see Needs Decision below), as well as for the
OpenSign templates. Without it, nobody can finish onboarding.

### What changed

`1b3bd3e`:
- **Connect Slack works.** The checklist button goes to Slack and back to `/pending/slack`
  (new), which posts the code to the existing `POST /api/onboarding/connect-slack`. That route
  now uses Sign in with Slack (`lib/slack-oauth.ts`). It asks for `openid` only, so no name,
  email or photo is requested, and only the Slack user id is stored.
- The member's workspace must match the bot's. Without that check, an account from any Slack
  workspace would pass. No new variable: the bot token identifies our workspace.
- **The gate is back** in the OpenSign webhook, the orientation route and the checklist. In the
  webhook that is the one commented-out line and its TODO; nothing else there changed.
- **Slack can now be the last step**, because `04` and `06` let a member skip a failed sign-in.
  `completeOnboardingIfReady()` in `lib/onboarding.ts` then sets `completed_at`, unlocks an
  approved member, and notifies the Lead and Board. It writes only when orientation is done and
  waiver and consent are both signed. `GET /api/onboarding/me` also calls it, in case
  Slack and the guardian's signature land at the same moment and miss each other.
- Orientation follows Slack again, but opens if the member skips a failed sign-in, or if the
  Slack variables are not set.
- A Slack failure writes a `Slack Connect Failed` system log and sends the reminder in `06`, at
  most once a day (the limit is a choice made here).
- Spec updated in `13_api_spec_part2.md`; the known constraint in `CLAUDE.md` corrected.

### What was verified

- `node scripts/check.mjs` passes, including 15 new tests in `tests/slack.test.mjs` that run the
  real routes against stubs. CLAUDE.md auth grep: zero hits.
- In a browser, against a local fake Supabase and fake Slack: the button's Slack URL, a forged
  `state` (nothing stored), a Slack outage, the wrong workspace, and success. The checklist at
  desktop and 375px, and with the Slack variables unset at 375px.
- The Slack API contract was read from docs.slack.dev on 2026-12-31.
- **No request was sent to Slack**, and nothing ran against the live database.

### What is still open

- One real connection once the Slack app is set up. Also check it on a phone: if Slack opens in
  its own app and returns to a different browser, the member is told to try again.
- Announcement DMs still go one at a time (see the 2026-12-16 second round). Fine at current
  size; revisit before hundreds of members opt in.
- `notifyReviewers` in `lib/onboarding.ts` repeats `notifyReadyForReview` in the OpenSign
  webhook. Merge them when that file is next open; it was off limits for this task.

### Needs Decision: Slack app settings and Vercel variables
**Flagged:** 2026-12-31. **Blocks** connecting Slack, and so finishing onboarding. No values
were invented.

- In the Slack app, under OAuth & Permissions, add the redirect URL
  `https://ethosdashboard.vercel.app/pending/slack`. Add one per other address people sign in on.
- The app must be installed in the Ethos workspace, for the bot token. The bot scopes the
  existing code should need are `chat:write`, `im:write` and `channels:manage`. These were not
  checked against Slack's docs; confirm them while setting up.
- In Vercel, set `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` and `SLACK_BOT_TOKEN`, then redeploy.
  All three are needed before the button appears. `SLACK_SIGNING_SECRET` is only for the
  announcement and project-update webhooks.

### Needs Decision: Slack access before approval
**Flagged:** 2026-12-31. **Blocks** setting `org_settings.slack_invite_link`.

The docs disagree. `05:116` puts joining Slack in onboarding, before anyone has reviewed the
applicant. `04:38` says members are added on approval. The checklist follows `05`, so once the
link is set, **any applicant can join a workspace of minors before review**. Nothing shows
until it is set. The setting is also readable by every signed-in user through
`GET /api/org-settings`.
- **Option A:** set the link. Matches the onboarding order as written.
- **Option B, recommended:** move Slack after approval, so only reviewed people join. Needs a
  change to the step order, which `03` and `05` fix.

### Needs Decision: connecting Slack outside onboarding
**Flagged:** 2026-12-31. **Not blocking.**

The button exists only on the onboarding checklist. Board and Lead accounts made by hand, and
members who finished before this change, have no way to connect, so they get no Slack DMs. A
Connect Slack row on the account page would fix it; no doc describes one.

---

## 2026-12-31 — Tighten own-row update policies

**Migration 031 is written, not applied.** Gautham runs it in the Supabase SQL editor.

### What changed

- `supabase/migrations/031_tighten_own_row_updates.sql`: signed-in users can update only the
  five profile fields `PATCH /api/users/me` accepts, on their own row. `onboarding` is written
  by API routes only, and the `users_directory` view is read-only.
- `supabase/checks/031_own_row_updates.sql`: a read-only query to run before and after.
- `12_security.md` updated to match. No app code changed; none needed to.

### What was verified

- Every write in `app`, `lib` and `components` was listed by script. All 24 writes to `users`
  and `onboarding` already use the service role client, in API routes or `lib` helpers called
  from them. The browser and cookie clients never write to any table. Nothing in the app uses
  `users_directory`.
- `node scripts/check.mjs` passes.
- **Neither SQL file has been run anywhere.** There is no Postgres on this machine. The
  migration checks its own result and undoes itself if it does not match.

### What is still open

- Run the check, then 031, then the check again. It does not depend on a deploy or fork sync.
- After it: change someone's role as Board, and mark an orientation chapter complete.

---

## 2026-12-31 — Tighten application, directory and task policies

**Migration 032 is written, not applied.** Gautham runs it in the Supabase SQL editor, after 031.

### What changed

- `supabase/migrations/032_tighten_application_directory_task_policies.sql`: a new application
  starts pending with its review fields empty; the `users_directory` view needs a sign-in and
  follows the `users` policies; direct task updates are limited to `status`.
- `supabase/checks/032_application_directory_task_policies.sql`: a read-only query to run before
  and after.
- `00_index.md`, `03_data_model.md` and `12_security.md` updated to match. No app code changed;
  none needed to.

### What was verified

- Every database call in `app`, `lib` and `components` was listed by script. All writes to
  `applications` and `tasks` use the service role client, in API routes. Pages only read them, and
  those select policies are unchanged. Nothing uses `users_directory`; the directory page goes
  through `GET /api/users/directory`.
- **Run on a scratch local Postgres 16** (WSL, with stand-ins for Supabase's roles and `auth`
  functions): migrations 000 to 031, then 032. The check showed CHANGE before and all OK after.
  25 cases run as each role gave the expected result before and after, including the writes the
  API routes make. 032 undid itself in both forced mismatches, and is safe to re-run. 031 and its
  check also still pass after it.
- `node scripts/check.mjs` passes.
- **Nothing was run against the live database.** The app itself was not run against 032.

### What is still open

- Run the 032 check, then 032, then the check again, after 031 is done. It does not depend on a
  deploy or fork sync.
- After it: submit an application, move a task as a member, edit a task as a Lead, and open the
  directory.

---

## 2026-12-31 — Remove direct writes to applications and tasks

**Migration 033 is written, not applied.** Gautham runs it in the Supabase SQL editor, after 031
and 032. He approved this on 2026-12-31.

### What changed

- `supabase/migrations/033_remove_direct_application_task_writes.sql`: signed-in users only read
  `applications` and `tasks`. The seven write policies are dropped and the write grants revoked.
  The select policies are not touched.
- `supabase/checks/033_direct_application_task_writes.sql`: a read-only query to run before and
  after.
- `00_index.md`, `03_data_model.md` and `12_security.md` updated to match. No app code changed;
  none needed to.

### What was verified

- Every database write in the repo was listed again by script: 87, all with the service role client.
  The 9 on these two tables are all in API routes. The browser and cookie clients only read.
- **Run on a scratch local Postgres 16** (WSL, with stand-ins for Supabase's roles and `auth`
  functions): migrations 000 to 032, then 033. The check showed 6 CHANGE rows before and all OK
  after. 28 cases run as each role gave the expected result before and after, including every kind
  of write the API routes make. 033 undid itself in all six forced mismatches, and is safe to
  re-run. The scratch database was deleted.
- `node scripts/check.mjs` passes.
- **Nothing was run against the live database.** The app itself was not run against 033.

### What is still open

- Run the 033 check, then 033, then the check again, once 032 is done and its check is all OK. It
  does not depend on a deploy or fork sync.
- After 033, the 032 check shows CHANGE on three rows: the insert policy on `applications`, and the
  update policies and updatable column on `tasks`. That is expected. The 031 check stays all OK.
- If 032 is ever run again after 033, run 033 again too. Direct writes stay blocked in between, but
  032 puts back some of what 033 removed.
- After it: submit and approve an application, move a task as a member, and create, edit and delete
  a task as a Lead.

---

## Known remaining issues

- ✅ Project delete implemented 2026-10-04, conditional, and specified at `13_api_spec_part1.md:419` — see "Needs Decision"
- ✅ `close` is wired 2026-10-04 via the Danger zone in `EditProjectForm.tsx` — no longer an orphaned endpoint
- ✅ Wizard child duplication fully fixed 2026-10-04. The index-based tracking is gone; see "Wizard child reconcile" below
- ✅ Past shifts rejected, 2026-10-29 (decision on issue #7). The wizard step, wizard save, and EditProjectForm add/save refuse a start time before the browser's current local time; `POST` and `PATCH` shift routes refuse one that is past in every timezone (>12h behind as UTC). Helpers in `lib/shift-time.ts`. This removes the main path to the old wizard edge case (add a past shift, save, remove it). It can still happen if a shift starts while the wizard is open; the save-time recheck then tells the Lead to change or remove it. Verified: typecheck, lint (no new warnings), and 8 scripted cases against `lib/shift-time.ts`. Not verified in a browser
- ✅ Closed projects no longer count as active, 2026-10-29 (decision on issue #2). Both active-application queries, `POST /api/applications` and `PATCH /api/applications/:id/approve`, now filter `projects.closed_at IS NULL` through the existing `!inner` join. Affects the 3-project cap and the HQ rule. Verified by typecheck only; the embedded-filter syntax has not been run against the live database
- **Timezone bug, pre-existing, not fixed (issue to open).** Shift times are stored as timezone-less wall-clock strings (`TIMESTAMP`, sent raw from `datetime-local`), but the shift PATCH and DELETE routes compare them to UTC `now`. For a Lead behind UTC, a shift starting within their UTC offset (up to 7–8h in the US) is treated as already passed and cannot be edited or removed. A real fix stores `TIMESTAMPTZ` and needs a data migration with a decision about what timezone existing rows were entered in
- Notification delivery wired 2026-12-16 (`cdcf3b0`, `e00fc20`, `3859dd2`, pushed 2026-12-17). `RESEND_API_KEY` and `RESEND_FROM_ADDRESS` are set in Vercel as of 2026-12-22, but no email is delivered until the domain is verified in Resend, and no Slack DM until the Slack app is set up and members connect (built 2026-12-31). Exceptions: the OpenSign webhook and resend-parental-consent (see the 2026-12-16 section). Not runtime-tested
- Notification opt-outs, announcement card and announcement fan-out 2026-12-16 (`cb4dcb3` to `6159621`, pushed 2026-12-17). Migration 030 applied 2026-12-22. Not runtime-tested
- ✅ Announcements sync skips thread replies and channel notices, 2026-12-16 (`26ecf3a`). Rows synced before that are untouched
- ✅ OpenSign header, endpoint, auth, `objectId` and event gate fixed 2026-12-17 (`bd2f728`). The request body, signer roles and error text were fixed 2026-12-29 from OpenSign's published schema; not yet confirmed by a real call
- ✅ Kanban drag-and-drop on both boards, and My Work limited to the user's own tasks, 2026-12-27 (`0aa9efb`, `d0932bc`). See the 2026-12-27 section
- `types/supabase-ssr.d.ts` shim still present (real package installed on Vercel, shim only affects local dev)
- The API auth consolidation is unverified at runtime — typecheck and inspection only. A Board/Lead/Member click-through of the live deployment is owed
- ✅ HQ project rules now also enforced at approval, 2026-10-17. `PATCH /api/applications/:id/approve` refuses (409 `CONFLICT`) if the volunteer already holds an active HQ project, or if the target is HQ and they hold any active project. `isHqProjectType` moved to `lib/project-types.ts`, shared with `POST /api/applications`. A missing project type on the target counts as HQ, so the check fails closed. Verified by typecheck and the auth grep only; no approval has been run against the live DB for any of the three branches. Not atomic, same as the 3-project check: two Leads approving at the same instant could both pass
- ~60 files show as modified with CRLF-only line-ending churn and zero content change (`git diff --ignore-cr-at-eol` is empty repo-wide); `core.autocrlf` is unset on the Windows machine. Not committed. Worth a `.gitattributes` decision rather than letting it ride

## Next priorities

**Do not sync the fork past `88ae809` until the OpenSign templates exist.** `71316d5` sends the
waiver automatically, and without templates every send fails. See the 2026-12-29 section.
Since 2026-12-31 the Slack app must be set up first too; see that section.

1. Chapter model decisions. **Decided 2026-10-12:** Board approves every role request (open decision 2). **Decided 2026-10-18:** open decision 4. Every chapter may fundraise for its own budget, report-only and shown on the dashboard; HQ money needs Board approval via a fund request; events always need HQ approval. So `Standalone` is a label with no behavioural branch. Adds an undesigned per-chapter budget ledger to Phase 3. **Decided 2026-10-29:** all remaining open decisions (1, 3, 5, 6, 7): activities get their own table; the 3-project cap stays on projects only; terms expire automatically; Chapter Head is its own seat above President (may be the same person), and acts when the President seat is empty, then the VP; no dues for any member; the President verifies membership. The plan's officer model was reworked to match (Chapter Head seat replaces the `is_chapter_lead` flag; `ended_at` added). **Decided 2026-11-03:** officer terms end on the first June 30 after approval, org-wide, "for now". No chapter-model decisions remain open. Phase 1 can start
   - OpenSign fix started 2026-10-12, no code changed. Confirmed against docs.opensignlabs.com: base URL `https://app.opensignlabs.com/api/v1.2`, `x-api-token` header, `POST /createdocument/:template_id`, webhook header `x-webhook-signature` (HMAC-SHA256 hex), events `created`/`viewed`/`signed`/`completed`/`declined`, payload carries `objectId`. **Not confirmed:** the createdocument request body (signer/role fields) and its response field names; the public docs page leaves both blank. Get them from the Debug UI or a sandbox call before writing the client
2. Resend setup: verify `ethossustainability.org` in Resend through DNS (see Needs Decision). `RESEND_API_KEY` and `RESEND_FROM_ADDRESS` are set in Vercel (Production and Preview) as of 2026-12-22; there is no fallback sender. The client in `lib/resend.ts` is already correct against the real API, and as of 2026-12-16 every notification path except the two noted exceptions is routed through `lib/notifications.ts`, so this is setup only. After the domain is verified, check for `Email` rows with `status = 'Sent'` in `notifications`
3. ✅ OpenSign code corrections and event gate, 2026-12-17 (`bd2f728`). Still owed: one curl against `https://sandbox.opensignlabs.com/api/v1.2/createdocument/{template_id}` once an OpenSign API token exists, to confirm the published schema the code follows since 2026-12-29. See the 2026-12-29 OpenSign section
4. ✅ Privacy Policy and Terms routes, 2026-12-17 (`1771230`), placeholder content only. **The text still needs a qualified human**; see the 2026-12-17 legal section
5. ✅ Responsive pass, 2026-12-17 (`8f7289a`). Every dashboard page rendered at 375 as Board, Member and Lead, and the changed pages at 768 and 1280, against a local fake backend. Modals, kanban boards, onboarding and the project page as Member and Lead followed 2026-12-30 (`c3514ea`, `ca32a44`). Still owed: a click-through on a real phone. See the two responsive sections
6. Runtime verification as Member and Lead. Everything so far is Board-only plus typecheck, and all three recurring bug classes in this repo are invisible to the compiler
7. Test full onboarding flow end to end

## Manual setup still needed

- Apply migration 031, with `supabase/checks/031_own_row_updates.sql` before and after
- Then apply migration 032, with `supabase/checks/032_application_directory_task_policies.sql` before and after
- Then apply migration 033, with `supabase/checks/033_direct_application_task_writes.sql` before and after
- Slack app redirect URL and Vercel variables: see the 2026-12-31 Needs Decision entry
- Set `org_settings.slack_invite_link` in Supabase, once "Slack access before approval" is decided
- Set `org_settings.slack_announcements_channel_id` in Supabase
- Create OpenSign document templates: the waiver with one role named `Volunteer`, the consent with one named `Guardian`
- OpenSign sandbox testing: set `OPENSIGN_ENV` to `sandbox` in Vercel and redeploy. Remove it before going live
- Set `OPENSIGN_WAIVER_TEMPLATE_ID` env var in Vercel
- Set `OPENSIGN_CONSENT_TEMPLATE_ID` env var in Vercel
- When manually creating Board/Lead users in Supabase, always set `onboarding_complete = true`
- Resend: verify `ethossustainability.org` in Resend through DNS. ✅ `RESEND_API_KEY` and `RESEND_FROM_ADDRESS` set in Vercel (Production and Preview), 2026-12-22; the decided sender is `Ethos Sustainability <notifications@ethossustainability.org>`. There is no fallback sender in code since `cb4dcb3`
- ✅ Migration 030 applied 2026-12-22, and the `?` removed from its five fields in `types/notification-preferences.ts`
- Optional: run `supabase/cleanup/2026-12-17_announcements_replies_and_notices.sql` in the SQL editor to remove notices and replies stored before `26ecf3a`. Pasting it whole runs only the previews; uncomment the DELETEs after checking them

## Questions for Gautham

All notification questions are answered (see the "Notification decisions" sections and
the 2026-12-17 cleanup section).

The two from the 2026-12-27 kanban work are answered and built: closed-project tasks stay
off My Work and Home behind a "Show closed" toggle, and there is no live syncing for now
(the boards refetch when the tab regains focus).

Open, from the 2026-12-31 Slack work (details in that section):
1. Should applicants join Slack before or after they are approved?
2. Who sets up the Slack app and the three Vercel variables?
3. Should the account page get a Connect Slack button for people already past onboarding?

The question from the 2026-12-31 policy work is answered and built: direct writes to `applications`
and `tasks` are removed altogether, in migration 033.
