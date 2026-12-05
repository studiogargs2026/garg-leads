# Garg Leads

Lead management app for the Garg Studio sales team: Meta ad leads, walk-ins and scouted leads in one place,
given to salespeople (round robin or by the coordinator), with call and WhatsApp buttons, positive / negative /
unanswered statuses with sub-statuses, follow-up dates and calendar, showroom visit, selection and quotation
tracking, a timeline per lead, and a coordinator dashboard.

- **App**: plain HTML/JS in this folder (`index.html`, `app.js`, `data.js`, `style.css`), works on phones and PCs.
  Served as a static site (GitHub Pages). Staff open the link and tap "Add to Home screen".
- **Data and logins**: Supabase project `garg-leads` (ref `ahfkgrmzsxqxqxwncvvj`, Mumbai). Database rules in
  `supabase/schema.sql`. Only emails on the Team list can create a password (`supabase/functions/staff-account`).
- **Roles**: admin (everything, team list), coordinator (sees and hands out all leads), sales (own leads only).
- **Demo**: `config.js` with `window.LEADS_CONFIG = { demo: true }` runs the app on sample data in the page.
- **Meta leads**: for now, download leads as CSV from Meta and import on the Team screen, or paste WhatsApp
  messages. Direct Meta Lead Ads connection (webhook into `lead_from_meta`) is the next step.
