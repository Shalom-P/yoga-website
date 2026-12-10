-- 0052_monthly_private_session_plans.sql
--
-- 2026-12-10 pricing restructure: "N private sessions a month", paid for one
-- month or for three, replacing the 1 / 5 / 10 session packs on the pricing UI.
--
-- NOTHING about billing changes. Every option is still an ordinary one-time
-- pack in `plans` (+ `plan_prices`, + `plan_features`), bought through the same
-- Razorpay / bank-transfer rails and granting `session_credits` once. There is
-- no subscription and nothing renews. The pricing selector simply groups packs:
--
--   included_sessions_per_month = the number on the stepper (4, 8, 12 ... 28)
--   session_credits             = sessions granted by the one payment
--   months paid for             = session_credits / included_sessions_per_month
--
-- So "8 sessions a month, pay for 3 months" is the pack `private-8-quarterly`
-- with included_sessions_per_month = 8 and session_credits = 24. See
-- lib/pricing/tiers.ts. Everything stays editable in /admin/plans: change a
-- price, hide an option (is_active), add e.g. a 6-month option by creating a
-- plan with session_credits = 6 x sessions-per-month.
--
-- PRICES: 75% of myyogateacher.com's published USD prices (read 2026-12-10),
-- converted at that day's mid-market rates (USD 1 = INR 92.64, AED 3.6725,
-- GBP 0.7667, EUR 0.9191) and rounded to a whole unit (INR to the nearest 10).
--
--   sessions/mo   reference monthly   reference per 3 months
--        4              $84                  $240
--        8             $138                  $393
--       12             $199                  $567
--       16             $249                  $711
--       20             $299                  $852
--       24             $354                 $1008
--       28             $409                 $1167
--
-- !! This PRICES USD, GBP and EUR for every active plan, which is what switches
-- !! those currencies on (pricedCurrencies() in lib/razorpay/catalog.ts). Before
-- !! this, visitors outside India and the UAE were charged in INR. Razorpay
-- !! International must be enabled on the account for a USD/GBP/EUR order to
-- !! succeed. To keep those visitors on INR until it is, delete the USD/GBP/EUR
-- !! rows from the VALUES list in step 3 (or clear them later in /admin/plans).
--
-- The old packs (and any other active plan) are HIDDEN, not deleted: payments
-- and credit_ledger rows reference them, and fulfilment resolves a paid plan by
-- id regardless of is_active, so an in-flight purchase still gets its sessions.
--
-- Apply AFTER the deploy that ships the pricing selector. The new code renders
-- the old packs as plain cards until this runs, so deploy-then-apply has no
-- broken window; the old grid would show these as 14 separate cards. Idempotent,
-- safe to re-run; note that a re-run resets these 14 plans' prices and features
-- to the values below.
--
-- Apply: psql "$SUPABASE_DB_URL" -f supabase/migrations/0052_monthly_private_session_plans.sql

begin;

-- 1. Hide everything that is not part of the new structure.
update public.plans
   set is_active = false, is_featured = false
 where slug not like 'private-%'
   and is_active;

-- 2. The 14 plans. price_base_cents is the INR amount (it is only ever an INR
--    fallback). Monthly options sort 10..16, three-month options 20..26.
with tiers(per_month, months, inr_cents, sort_order, is_featured) as (
  values
    ( 4, 1,  584000, 10, false),
    ( 8, 1,  959000, 11, false),
    (12, 1, 1383000, 12, false),
    (16, 1, 1730000, 13, false),
    (20, 1, 2077000, 14, false),
    (24, 1, 2460000, 15, false),
    (28, 1, 2842000, 16, false),
    ( 4, 3, 1668000, 20, false),
    ( 8, 3, 2731000, 21, true),   -- the option the selector opens on
    (12, 3, 3940000, 22, false),
    (16, 3, 4940000, 23, false),
    (20, 3, 5920000, 24, false),
    (24, 3, 7004000, 25, false),
    (28, 3, 8108000, 26, false)
)
insert into public.plans
  (slug, name, description, price_base_cents, billing_interval, session_credits,
   included_sessions_per_month, included_session_types, is_active, is_featured, sort_order)
select
  'private-' || per_month || case months when 1 then '-monthly' else '-quarterly' end,
  case months
    when 1 then per_month || ' Private Sessions, 1 Month'
    else per_month || ' Private Sessions a Month, 3 Months'
  end,
  case months
    when 1 then per_month || ' private 1:1 sessions, a month of practice.'
    else (per_month * months) || ' private 1:1 sessions: ' || per_month || ' a month for 3 months.'
  end,
  inr_cents, 'one_time', per_month * months, per_month, '{}', true, is_featured, sort_order
from tiers
on conflict (slug) do update set
  name                        = excluded.name,
  description                 = excluded.description,
  price_base_cents            = excluded.price_base_cents,
  billing_interval            = excluded.billing_interval,
  session_credits             = excluded.session_credits,
  included_sessions_per_month = excluded.included_sessions_per_month,
  is_active                   = excluded.is_active,
  is_featured                 = excluded.is_featured,
  sort_order                  = excluded.sort_order;

-- 3. Per-currency prices, minor units (paise / fils / cents / pence).
insert into public.plan_prices (plan_id, currency, amount_cents)
select p.id, v.currency, v.amount_cents
from (values
  -- one month
  ('private-4-monthly',   'INR',  584000), ('private-4-monthly',   'AED',  23100),
  ('private-4-monthly',   'USD',    6300), ('private-4-monthly',   'GBP',   4800), ('private-4-monthly',   'EUR',   5800),
  ('private-8-monthly',   'INR',  959000), ('private-8-monthly',   'AED',  38000),
  ('private-8-monthly',   'USD',   10400), ('private-8-monthly',   'GBP',   7900), ('private-8-monthly',   'EUR',   9500),
  ('private-12-monthly',  'INR', 1383000), ('private-12-monthly',  'AED',  54800),
  ('private-12-monthly',  'USD',   14900), ('private-12-monthly',  'GBP',  11400), ('private-12-monthly',  'EUR',  13700),
  ('private-16-monthly',  'INR', 1730000), ('private-16-monthly',  'AED',  68600),
  ('private-16-monthly',  'USD',   18700), ('private-16-monthly',  'GBP',  14300), ('private-16-monthly',  'EUR',  17200),
  ('private-20-monthly',  'INR', 2077000), ('private-20-monthly',  'AED',  82400),
  ('private-20-monthly',  'USD',   22400), ('private-20-monthly',  'GBP',  17200), ('private-20-monthly',  'EUR',  20600),
  ('private-24-monthly',  'INR', 2460000), ('private-24-monthly',  'AED',  97500),
  ('private-24-monthly',  'USD',   26600), ('private-24-monthly',  'GBP',  20400), ('private-24-monthly',  'EUR',  24400),
  ('private-28-monthly',  'INR', 2842000), ('private-28-monthly',  'AED', 112700),
  ('private-28-monthly',  'USD',   30700), ('private-28-monthly',  'GBP',  23500), ('private-28-monthly',  'EUR',  28200),
  -- three months
  ('private-4-quarterly',  'INR', 1668000), ('private-4-quarterly',  'AED',  66100),
  ('private-4-quarterly',  'USD',   18000), ('private-4-quarterly',  'GBP',  13800), ('private-4-quarterly',  'EUR',  16500),
  ('private-8-quarterly',  'INR', 2731000), ('private-8-quarterly',  'AED', 108200),
  ('private-8-quarterly',  'USD',   29500), ('private-8-quarterly',  'GBP',  22600), ('private-8-quarterly',  'EUR',  27100),
  ('private-12-quarterly', 'INR', 3940000), ('private-12-quarterly', 'AED', 156200),
  ('private-12-quarterly', 'USD',   42500), ('private-12-quarterly', 'GBP',  32600), ('private-12-quarterly', 'EUR',  39100),
  ('private-16-quarterly', 'INR', 4940000), ('private-16-quarterly', 'AED', 195800),
  ('private-16-quarterly', 'USD',   53300), ('private-16-quarterly', 'GBP',  40900), ('private-16-quarterly', 'EUR',  49000),
  ('private-20-quarterly', 'INR', 5920000), ('private-20-quarterly', 'AED', 234700),
  ('private-20-quarterly', 'USD',   63900), ('private-20-quarterly', 'GBP',  49000), ('private-20-quarterly', 'EUR',  58700),
  ('private-24-quarterly', 'INR', 7004000), ('private-24-quarterly', 'AED', 277600),
  ('private-24-quarterly', 'USD',   75600), ('private-24-quarterly', 'GBP',  58000), ('private-24-quarterly', 'EUR',  69500),
  ('private-28-quarterly', 'INR', 8108000), ('private-28-quarterly', 'AED', 321400),
  ('private-28-quarterly', 'USD',   87500), ('private-28-quarterly', 'GBP',  67100), ('private-28-quarterly', 'EUR',  80400)
) as v(slug, currency, amount_cents)
join public.plans p on p.slug = v.slug
on conflict (plan_id, currency) do update set
  amount_cents = excluded.amount_cents,
  updated_at   = now();

-- 4. Feature list, the same five lines on every option (idempotent: clear then
--    insert). Edit per plan in /admin/plans.
delete from public.plan_features
 where plan_id in (select id from public.plans where slug like 'private-%');

insert into public.plan_features (plan_id, feature_text, is_included, sort_order)
select p.id, f.feature_text, true, f.sort_order
from public.plans p
cross join (values
  ('Live 60-minute 1:1 sessions',                 1),
  ('Book any teacher, any style',                 2),
  ('Sessions never expire',                       3),
  ('Cancel before the session, session returned', 4),
  ('One payment, nothing renews',                 5)
) as f(feature_text, sort_order)
where p.slug like 'private-%';

commit;
