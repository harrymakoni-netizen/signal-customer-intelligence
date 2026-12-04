# Run 2: roles and screens

Branch `claude/practical-cori-z6h2we`. Tests at the end of the run: vitest 289 passed (7 skipped),
pytest 251 passed, `npx tsc --noEmit` clean, `npm run build` passes. Browser check of all four roles
at desktop (1440 px) and phone width (390 px): no horizontal scroll and no SIGNAL logo on any screen.

## Done

- **Four roles with demo users** (`npm run user:demo`): Relationship Manager (`rm.demo`), Branch Manager
  (`supervisor.demo`), Marketing Head (`viewer.demo`), IT Administrator (`it.demo`). Internal codes are
  unchanged (rm, supervisor, viewer, admin); every screen shows the plain role name.
- **The role decides the home screen and the menu** (`src/components/signal/Shell.tsx`):
  - Relationship Manager: My customers, Worklist and plan, Customer rhythm.
  - Branch Manager: Branch overview, Worklist, Management, Customer rhythm, Audit log.
  - Marketing Head: Overview, Management, Data quality.
  - IT Administrator: Upload data, Data health, Data unlocks, Settings, Users.
  A screen outside the role's menu, for example one restored from the address bar, sends the user back to
  their home screen.
- **Scope rules** (server, `src/server/scope.ts`): a Relationship Manager sees their own portfolio. When
  the data has no relationship-manager column (the historical bank extract has none), they see their branch
  instead. A Branch Manager sees their branch. The Marketing Head sees aggregates only, and the IT
  Administrator sees no customer at all. Alert counts now cover only the person's own customers (new test).
- **Home screens** (`src/components/signal/RoleScreens.tsx`):
  - RM: counts by alert stage, today's new alerts, and a ranked list showing who, what to do, why, the
    alert, revenue per year and tier. The list can be filtered by tier and stage, and shows as cards on
    a phone.
  - Branch Manager: the branch's alerts, revenue at risk and revenue lost, offers waiting for approval
    (approve or decline with a reason; a manager cannot approve their own offer), and the most urgent
    customers.
  - Marketing Head: the sourced fee-income line, the churn trend by month (with currency lines), the
    four revenue figures, revenue by group (segment, currency, branch, province) and behavioural
    segments.
  - IT Administrator: the upload wizard, data health (intake and drift), the Settings screen for
    dormancy thresholds by account type, the ZiG rate and the editable tariff table
    (`src/components/signal/ITScreens.tsx`), and the Users screen with a portfolio editor (branch and
    relationship-manager name per person).
- **Customer profile**: one scrolling page in the order the plan sets.
  1. Header.
  2. Risk now, with plain reasons and "unusual for them".
  3. Money: estimated revenue, revenue at risk, actual fees beside them, and tier.
  4. Time to churn, as a similar-customer rate rather than a prediction for this person.
  5. Activity and service issues.
  6. Next best actions: offers on hold are shown with the reason, and the decision panel lets an RM
     propose and a BM approve.
  7. Contact area.
- **Search** by name, account or branch, within the person's scope (API `?q=`; delivered in the
  server part of this run).
- **Plain language**: the five actions have plain names (for example "Check in: gone quiet" and "Offer a
  product (needs approval)"). Every figure on the new screens has an (i) tooltip, and revenue always
  carries "Estimated fee revenue; excludes interest, balances and float."
- **Branding**: the sidebar shows the historical bank wordmark, or the historical bank symbol when collapsed or on a
  phone. The sign-in and first-run screens show the full-colour the historical bank logo. No SIGNAL logo is shown
  anywhere; the product is still called SIGNAL in text.
- **Mobile**: on a phone the sidebar becomes a scrolling menu under the header, and the ranked list
  becomes cards. All four homes and the profile fit 390 px.

## Acceptance

- Each role sees only what its job needs: menus as listed above, and the server refuses everything else.
- IT cannot open a profile by URL: `customer` and `worklist` return 403 for the IT Administrator
  (checked in the browser and in `src/test/api.test.ts` / `scope.test.ts`).
- The profile works at phone width (checked, no overflow).

## Partly done

- The contact area holds a contact-note pointer only; WhatsApp drafts, quick replies and the thread
  come in Run 4.
- Settings changes apply at the next build: uploaded datasets on their next upload or rebuild, and the
  bundled datasets at the next `python -m engine build`. The screen says so.
- The older screens (Worklist and plan, Customer rhythm, Management) keep their existing wording apart
  from the action names, which change everywhere through `actionLabel`. A full wording pass on them
  comes with the Run 4 polish.

## Check by eye

- Sign in as each demo user on a phone and on a laptop. Open a customer from the RM and BM homes.
- As `it.demo`, change a tariff and the ZiG rate in Settings, then confirm the saved message appears.
- As `it.demo`, set a branch for `supervisor.demo` in Users, then sign in as the Branch Manager and
  confirm the branch name appears in the header line.
